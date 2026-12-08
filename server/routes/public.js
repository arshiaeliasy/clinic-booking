/** API عمومی سایت بیماران */
import { getSetting, getDB, publicSettings, isoNow } from '../db.js';
import { HttpError, ok, fail } from '../lib/http.js';
import { evaluateDay, evaluateRange, publicDay, dayLabel, jalaliOf } from '../lib/slots.js';
import { createAppointment } from '../lib/booking.js';
import { validateBookingInput, normalizeName, cleanText } from '../lib/validate.js';
import { getAppointmentByCode, setAppointmentStatus, serializeAppointment } from '../lib/appointments.js';
import { checkBookingLimit, checkTrackLimit, checkReviewLimit } from '../lib/ratelimit.js';
import { getPatientBySession, serializePatient, normalizePhone, PATIENT_COOKIE } from '../lib/patients.js';
import { notifyNewAppointment } from '../lib/notify.js';
import { sendSms, buildMessage } from '../lib/sms.js';
import { servicePageLinks } from '../lib/pages.js';
import { appointmentTokens } from '../lib/tokens.js';
import { googleCalendarUrl } from '../lib/ics.js';
import { rescheduleAppointment } from '../lib/reschedule.js';
import { offerFreedSlot } from '../lib/reminders.js';
import { logAudit } from '../lib/audit.js';
import { publishedGallery } from '../lib/family.js';
import { publicImageServe } from '../lib/serve-file.js';
import {
  createReview,
  listPublicReviews,
  validateReviewInput,
  reviewsSettings,
} from '../lib/reviews.js';
import { tehranNow } from '../lib/time.js';
import { parseISODate, parseTimeToMinutes, toPersianDigits, addDaysISO } from '../lib/jalali.js';

function enforceLimit(result, message) {
  if (!result.allowed) {
    throw new HttpError(429, message, { retryAfterSec: result.retryAfterSec });
  }
}

function hoursLabel(schedule) {
  const fmt = (m) => toPersianDigits(String(Math.floor(m / 60)).padStart(2, '0')) + ':' + toPersianDigits(String(m % 60).padStart(2, '0'));
  return `${fmt(schedule.startMinute)} تا ${fmt(schedule.endMinute)}`;
}

/**
 * تطبیق شمارهٔ موبایل: حداقل ۴ رقم.
 * برای جلوگیری از افشای وجود یک کد پیگیری، خطای «کد نامعتبر» و «موبایل ناهمخوان»
 * یکسان برگردانده می‌شود.
 */
function mobileMatches(stored, input) {
  const digits = String(input || '').replace(/\D/g, '');
  if (!digits || digits.length < 4) return false;
  const value = String(stored || '').replace(/\D/g, '');
  if (!value) return false;
  return value.endsWith(digits) || value.startsWith(digits);
}

const NOT_FOUND_MESSAGE = 'نوبتی با این کد پیگیری و شمارهٔ موبایل پیدا نشد.';

export function registerPublicRoutes(router) {
  router.get('/api/health', () => ({ status: 'ok', time: new Date().toISOString() }));

  router.get('/api/clinic', async () => {
    const s = publicSettings();
    const now = tehranNow();
    const schedule = { ...s.schedule, hoursLabel: hoursLabel(s.schedule) };
    return {
      clinic: s.clinic,
      schedule,
      booking: s.booking,
      visitTypes: s.visitTypes,
      services: s.services,
      servicePages: await servicePageLinks(),
      reviews: s.reviews,
      reminders: { enabled: s.reminders?.enabled === true, confirmLinks: s.reminders?.confirmLinks !== false },
      kurdish: { enabled: s.kurdish?.enabled === true },
      faq: s.seo?.faq || [],
      seo: { siteUrl: s.seo?.siteUrl || '' },
      now: {
        iso: now.iso,
        minuteOfDay: now.minuteOfDay,
        jalali: jalaliOf(now.iso),
        label: dayLabel(now.iso),
      },
      tomorrow: addDaysISO(now.iso, 1),
    };
  });

  /** ?date=YYYY-MM-DD  یا  ?from=&to= (حداکثر ۶۲ روز) */
  router.get('/api/availability', (req, res, ctx) => {
    const now = tehranNow();
    const { date, from, to } = ctx.query;

    if (date) {
      if (!parseISODate(date)) throw new HttpError(400, 'قالب تاریخ باید YYYY-MM-DD باشد.');
      const day = evaluateDay(date, now);
      return { day: publicDay(day), now: { iso: now.iso, minuteOfDay: now.minuteOfDay } };
    }

    const start = parseISODate(from || now.iso) ? from || now.iso : now.iso;
    const end = parseISODate(to) ? to : addDaysISO(start, 30);
    if (end < start) throw new HttpError(400, 'بازهٔ تاریخ نامعتبر است.');

    const days = evaluateRange(start, end, now);
    if (days.length > 62) throw new HttpError(400, 'بازهٔ درخواستی بیش از حد بزرگ است.');
    return { days: days.map(publicDay), now: { iso: now.iso, minuteOfDay: now.minuteOfDay } };
  });

  /** رزرو آنلاین نوبت */
  router.post('/api/appointments', async (req, res, ctx) => {
    enforceLimit(
      checkBookingLimit(ctx.ip),
      'تعداد درخواست‌های شما زیاد بوده است. لطفاً کمی بعد دوباره تلاش کنید.'
    );

    const body = await ctx.body();

    // تلهٔ ربات: این فیلد در فرم واقعی پنهان است و کاربر آن را پر نمی‌کند
    if (body.website || body.url || body.company) {
      throw new HttpError(422, 'درخواست نامعتبر است.');
    }

    const settings = publicSettings();
    const booking = settings.booking || {};

    // اگر بیمار وارد حساب خود شده باشد، مشخصات از حساب او کامل می‌شود
    const account = getPatientBySession(ctx.cookies[PATIENT_COOKIE]);
    if (account) {
      if (!body.firstName) body.firstName = account.first_name;
      if (!body.lastName) body.lastName = account.last_name;
      if (!body.mobile) body.mobile = account.mobile;
      if ((body.age === undefined || body.age === null || body.age === '') && account.age) body.age = account.age;
      if (body.forSelf === false) {
        if (!body.bookerName) body.bookerName = serializePatient(account)?.fullName || '';
        if (!body.bookerMobile) body.bookerMobile = account.mobile;
      }
    }

    const result = validateBookingInput(body, {
      settings,
      requireNationalCode: booking.requireNationalCode === true,
      requireAge: booking.requireAge !== false,
      requireComplaint: booking.requireComplaint !== false,
    });

    if (!result.ok) {
      throw new HttpError(422, 'اطلاعات وارد شده کامل یا صحیح نیست.', result.errors);
    }

    const startMinute =
      body.startMinute !== undefined && body.startMinute !== null && body.startMinute !== ''
        ? Number(body.startMinute)
        : parseTimeToMinutes(body.time);

    if (!Number.isInteger(startMinute)) {
      throw new HttpError(422, 'ساعت نوبت را انتخاب کنید.', { startMinute: 'ساعت نوبت را انتخاب کنید.' });
    }

    const appointment = createAppointment(result.value, {
      date: body.date,
      startMinute,
      source: 'online',
      now: ctx.now,
      patientSession: account ? serializePatient(account) : null,
    });

    // پیامک اطلاع‌رسانی (به مطب و به بیمار) — عدم موفقیت ارسال، رزرو را باطل نمی‌کند
    notifyNewAppointment(appointment).catch((err) => console.error('[پیامک]', err?.message || err));

    // لینک‌های آمادهٔ نوبت: تقویم، فرم پیش از ویزیت، تأیید و لغو
    const tokens = appointmentTokens(appointment.trackingCode);
    const clinic = getSetting('clinic');
    const icsData = {
      trackingCode: appointment.trackingCode,
      date: appointment.date,
      startMinute,
      durationMin: appointment.durationMin || 20,
      patientName: appointment.patient.fullName,
      visitTypeLabel: appointment.visitTypeLabel,
      clinic,
    };

    return {
      appointment: {
        id: appointment.id,
        trackingCode: appointment.trackingCode,
        date: appointment.date,
        jalaliLabel: appointment.jalaliLabel,
        time: appointment.time,
        endTime: appointment.endTime,
        visitTypeLabel: appointment.visitTypeLabel,
        status: appointment.status,
        statusLabel: appointment.statusLabel,
        patientName: appointment.patient.fullName,
        mobile: appointment.patient.mobile,
        age: appointment.patient.age,
        complaint: appointment.complaint,
      },
      links: {
        calendarIcs: `/api/appointments/${appointment.trackingCode}/calendar.ics?t=${tokens.calendar}`,
        googleCalendar: googleCalendarUrl(icsData),
        intake: `/api/appointments/${appointment.trackingCode}/intake?t=${tokens.intake}`,
        confirm: `/api/appointments/${appointment.trackingCode}/confirm?t=${tokens.confirm}`,
        cancel: `/api/appointments/${appointment.trackingCode}/cancel?t=${tokens.cancel}`,
      },
      prepNote: getSetting('booking').prepNote || '',
      message: 'نوبت شما با موفقیت ثبت شد.',
    };
  });

  /* ─── گالری تصاویر مطب (فقط تصاویر با رضایت بیمار) ──────────────────── */

  router.get('/api/gallery', () => ({ gallery: publishedGallery(24) }));

  router.get('/api/gallery/:id', (req, res, ctx) => {
    const row = getDB()
      .prepare(
        `SELECT * FROM attachments
          WHERE id = ? AND kind = 'gallery' AND published = 1 AND consent = 1 AND mime LIKE 'image/%'`
      )
      .get(Number(ctx.params.id) || 0);
    if (!row) throw new HttpError(404, 'تصویر پیدا نشد.');
    return publicImageServe(res, row);
  });

  /* ─── نظرات و امتیاز بیماران ─────────────────────────────────────────── */

  /** فهرست نظرات تأییدشده + میانگین امتیاز */
  router.get('/api/reviews', (req, res, ctx) => {
    const settings = reviewsSettings();
    const data = listPublicReviews({
      limit: ctx.query.limit || 12,
      offset: ctx.query.offset || 0,
    });
    return {
      ...data,
      enabled: settings.enabled !== false,
    };
  });

  /** ثبت نظر جدید (پس از تأیید مدیر منتشر می‌شود) */
  router.post('/api/reviews', async (req, res, ctx) => {
    const settings = reviewsSettings();
    if (settings.enabled === false) {
      throw new HttpError(409, 'ثبت نظر در حال حاضر غیرفعال است.');
    }

    enforceLimit(checkReviewLimit(ctx.ip), 'تعداد نظرات ارسالی شما زیاد بوده است. کمی بعد تلاش کنید.');

    const body = await ctx.body();

    // تلهٔ ربات‌ها (همان روش فرم رزرو)
    if (body.website || body.url || body.company) {
      throw new HttpError(422, 'درخواست نامعتبر است.');
    }

    const result = validateReviewInput(body, settings);
    if (!result.ok) {
      throw new HttpError(422, 'اطلاعات نظر کامل یا صحیح نیست.', result.errors);
    }

    const review = createReview(result.value, settings);
    const approved = review.status === 'approved';

    return {
      review: {
        id: review.id,
        rating: review.rating,
        status: review.status,
        createdLabel: review.createdLabel,
      },
      pending: !approved,
      message: approved
        ? 'نظر شما ثبت و منتشر شد. سپاس از همراهی شما!'
        : settings.thankYou || 'نظر شما ثبت شد و پس از بررسی منتشر می‌شود.',
    };
  });

  /** پیگیری نوبت با کد پیگیری + شماره موبایل */
  router.get('/api/appointments/:code', (req, res, ctx) => {
    enforceLimit(checkTrackLimit(ctx.ip), 'تعداد درخواست‌های پیگیری زیاد بوده است. کمی بعد تلاش کنید.');

    const appt = getAppointmentByCode(ctx.params.code);
    const mobile = ctx.query.mobile || '';

    // پاسخ یکسان برای «کد ناموجود» و «موبایل ناهمخوان» تا وجود کد لو نرود
    const matches =
      mobileMatches(appt?.patient?.mobile, mobile) || mobileMatches(appt?.bookerMobile, mobile);
    if (!appt || !matches) {
      throw new HttpError(404, NOT_FOUND_MESSAGE);
    }

    return {
      appointment: {
        trackingCode: appt.trackingCode,
        date: appt.date,
        jalaliLabel: appt.jalaliLabel,
        weekdayLabel: appt.weekdayLabel,
        time: appt.time,
        endTime: appt.endTime,
        durationMin: appt.durationMin,
        visitTypeLabel: appt.visitTypeLabel,
        status: appt.status,
        statusLabel: appt.statusLabel,
        patientName: appt.patient.fullName,
        note: appt.note,
      },
      clinic: getSetting('clinic'),
    };
  });

  /** لغو نوبت توسط بیمار (تا قبل از شروع روز نوبت) */
  router.post('/api/appointments/:code/cancel', async (req, res, ctx) => {
    enforceLimit(checkTrackLimit(ctx.ip), 'تعداد درخواست‌ها زیاد بوده است. کمی بعد تلاش کنید.');

    const appt = getAppointmentByCode(ctx.params.code);
    const body = await ctx.body();
    const provided = body.mobile;
    const matches =
      mobileMatches(appt?.patient?.mobile, provided) || mobileMatches(appt?.bookerMobile, provided);
    if (!appt || !matches) {
      throw new HttpError(404, NOT_FOUND_MESSAGE);
    }
    if (appt.status === 'cancelled') throw new HttpError(409, 'این نوبت قبلاً لغو شده است.');
    if (appt.status === 'done') throw new HttpError(409, 'این نوبت انجام شده و قابل لغو نیست.');
    if (appt.date < ctx.now.iso) throw new HttpError(409, 'نوبت گذشته قابل لغو نیست.');

    const updated = setAppointmentStatus(appt.id, 'cancelled');
    // به بیمار پیامک تأیید لغو و پیشنهاد ساعت آزادشده به لیست انتظار
    const clinic = getSetting('clinic');
    sendSms({
      to: appt.patient.mobile,
      text: buildMessage('cancelled', {
        doctor: clinic.doctorName,
        name: appt.patient.fullName,
        jalali: appt.jalaliLabel,
        time: appt.time,
        tracking: appt.trackingCode,
      }),
      purpose: 'cancelled',
      appointmentId: appt.id,
    }).catch(() => {});
    offerFreedSlot({ date: appt.date, startMinute: appt.startMinute, visitType: appt.visitType }).catch(() => {});
    logAudit({
      actor: appt.patient.fullName,
      role: 'patient',
      action: 'appointment.status',
      entity: 'appointment',
      entityId: appt.id,
      detail: 'لغو نوبت توسط بیمار',
      ip: ctx.ip,
    });

    return { appointment: updated, message: 'نوبت شما لغو شد.' };
  });

  /** جابه‌جایی نوبت توسط بیمار (با کد پیگیری + موبایل) */
  router.post('/api/appointments/:code/reschedule', async (req, res, ctx) => {
    enforceLimit(checkTrackLimit(ctx.ip), 'تعداد درخواست‌ها زیاد بوده است. کمی بعد تلاش کنید.');
    const body = await ctx.body();
    const appointment = rescheduleAppointment(ctx.params.code, {
      mobile: body.mobile,
      date: body.date,
      startMinute: body.startMinute !== undefined ? Number(body.startMinute) : parseTimeToMinutes(body.time),
      now: ctx.now,
    });
    return { appointment, message: 'نوبت شما جابه‌جا شد.' };
  });

  /* ─── لیست انتظار ────────────────────────────────────────────────────── */

  /** ثبت در لیست انتظار وقتی نوبت روز پر است */
  router.post('/api/waitlist', async (req, res, ctx) => {
    enforceLimit(checkBookingLimit(ctx.ip), 'تعداد درخواست‌های شما زیاد بوده است. کمی بعد تلاش کنید.');
    const body = await ctx.body();

    if (body.website || body.url || body.company) throw new HttpError(422, 'درخواست نامعتبر است.');

    const name = normalizeName(body.name).slice(0, 60);
    const mobile = normalizePhone(body.mobile);
    if (!name || name.length < 2) throw new HttpError(422, 'نام خود را وارد کنید.', { name: 'نام را وارد کنید.' });
    if (!/^09\d{9}$/.test(mobile)) {
      throw new HttpError(422, 'شمارهٔ موبایل معتبر نیست.', { mobile: 'شمارهٔ موبایل معتبر نیست.' });
    }
    const date = parseISODate(body.date) ? body.date : null;
    const visitTypes = getSetting('visitTypes') || [];
    const visitType = visitTypes.some((t) => t.key === body.visitType) ? body.visitType : '';

    const existing = getDB()
      .prepare("SELECT id FROM waitlist WHERE mobile = ? AND status = 'waiting'")
      .get(mobile);
    if (existing) {
      return { waitlist: { id: existing.id }, message: 'شما قبلاً در لیست انتظار هستید؛ با آزاد شدن نوبت به شما پیامک می‌شود.' };
    }

    const inserted = getDB()
      .prepare(
        `INSERT INTO waitlist (patient_name, mobile, prefer_date, visit_type, note, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'waiting', ?)`
      )
      .run(name, mobile, date, visitType, cleanText(body.note, 200), isoNow());

    return {
      waitlist: { id: Number(inserted.lastInsertRowid) },
      message: 'در لیست انتظار ثبت شدید؛ به‌محض آزاد شدن نوبت مناسب، پیامک دریافت می‌کنید. 🙌',
    };
  });
}