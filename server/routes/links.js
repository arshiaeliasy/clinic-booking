/**
 * مسیرهای لینک‌محور (بدون ورود): تأیید حضور، لغو، فرم پیش از ویزیت،
 * گرفتن نوبت از لیست انتظار و فایل تقویم ‎.ics.
 *
 * امنیت: همهٔ این مسیرها با «توکن امضاشده» کار می‌کنند (HMAC با کلید مخفی نصب)
 * و لینک‌ها حدس‌زدنی نیستند. لغو نوبت فقط با POST انجام می‌شود تا خزنده‌های
 * پیام‌رسان‌ها که لینک‌ها را پیش‌واکشی می‌کنند، نوبت کسی را لغو نکنند.
 */
import { getDB, getSetting, isoNow } from '../db.js';
import { HttpError } from '../lib/http.js';
import { setAppointmentStatus } from '../lib/appointments.js';
import { checkSlotFree, evaluateDay, dayLabel } from '../lib/slots.js';
import { createAppointment } from '../lib/booking.js';
import { verifyToken, appointmentToken, appointmentTokens, checkAppointmentToken } from '../lib/tokens.js';
import { buildIcs } from '../lib/ics.js';
import { buildMessage, sendSms } from '../lib/sms.js';
import { offerFreedSlot } from '../lib/reminders.js';
import { logAudit } from '../lib/audit.js';
import { cleanText, normalizeDigits, normalizeName } from '../lib/validate.js';
import { readFormBody } from '../lib/http.js';
import { formatMinutes, toPersianDigits } from '../lib/jalali.js';
import { tehranNow } from '../lib/time.js';
import { mobileIdentityMatches } from '../lib/patients.js';
import {
  confirmAskPage,
  confirmResultPage,
  cancelAskPage,
  actionResultPage,
  waitlistAskPage,
  waitlistResultPage,
  intakeFormPage,
} from '../lib/link-pages.js';

function sendHtml(res, html, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  res.end(html);
  return undefined;
}

function sendText(res, body, type, filename) {
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    ...(filename ? { 'Content-Disposition': `attachment; filename="${filename}"` } : {}),
  });
  res.end(body);
  return undefined;
}

/** ردیف خام نوبت + بیمار */
function rawAppointment(code) {
  return getDB()
    .prepare(
      `SELECT a.*, p.first_name, p.last_name, p.mobile, p.age, p.national_code
         FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.tracking_code = ?`
    )
    .get(String(code || '').toUpperCase());
}

function updateColumns(id, patch) {
  const allowed = ['confirmed_at', 'intake_json', 'recall_on'];
  const entries = Object.entries(patch).filter(([k]) => allowed.includes(k));
  if (!entries.length) return;
  const sets = entries.map(([k]) => `${k} = ?`).join(', ');
  getDB()
    .prepare(`UPDATE appointments SET ${sets}, updated_at = ? WHERE id = ?`)
    .run(...entries.map(([, v]) => v), isoNow(), Number(id));
}

const apptView = (row) => ({
  patient: `${row.first_name || ''} ${row.last_name || ''}`.trim() || 'بیمار',
  jalali: dayLabel(row.appointment_date),
  time: toPersianDigits(formatMinutes(row.start_minute)),
  trackingCode: row.tracking_code,
  status: row.status,
  mobile: row.mobile,
});

export function registerLinkRoutes(router) {
  /* ─── تأیید حضور ─────────────────────────────────────────────────────── */
  router.get('/api/appointments/:code/confirm', (req, res, ctx) => {
    const row = rawAppointment(ctx.params.code);
    const token = ctx.query.t || '';
    // توکن باید هم امضا و هم مربوط به همین نوبت باشد
    if (!row || !checkAppointmentToken(ctx.params.code, 'confirm', token)) {
      return sendHtml(
        res,
        confirmResultPage({
          ok: false,
          message: 'این لینک معتبر نیست یا منقضی شده است. برای پیگیری به بخش «نوبت‌های من» بروید.',
        }),
        400
      );
    }
    if (row.status === 'cancelled' || row.status === 'done' || row.status === 'no_show') {
      return sendHtml(
        res,
        actionResultPage({
          emoji: '',
          heading: row.status === 'cancelled' ? 'این نوبت لغو شده است' : 'این نوبت دیگر قابل تأیید نیست',
          tone: 'warn',
          message: 'این نوبت فعال نیست. برای نوبت جدید در سایت رزرو کنید یا با مطب تماس بگیرید.',
          links: [{ label: 'رزرو نوبت جدید', href: '/#booking', primary: true }],
        })
      );
    }
    if (row.confirmed_at || row.status === 'confirmed') {
      return sendHtml(res, confirmResultPage({ ok: true, appointment: apptView(row) }));
    }

    // GET ممکن است توسط پیام‌رسان یا مرورگر پیش‌واکشی شود؛ هیچ نوشتنی انجام نمی‌دهد.
    return sendHtml(res, confirmAskPage({ appointment: apptView(row), token, code: row.tracking_code }));
  });

  router.post('/api/appointments/:code/confirm-form', async (req, res, ctx) => {
    const row = rawAppointment(ctx.params.code);
    const form = await readFormBody(req);
    if (!row || !checkAppointmentToken(ctx.params.code, 'confirm', form.t || '')) {
      return sendHtml(
        res,
        confirmResultPage({
          ok: false,
          message: 'این لینک معتبر نیست یا منقضی شده است. برای پیگیری به بخش «نوبت‌های من» بروید.',
        }),
        400
      );
    }
    if (row.status === 'cancelled' || row.status === 'done' || row.status === 'no_show') {
      return sendHtml(
        res,
        actionResultPage({
          emoji: '',
          heading: 'این نوبت دیگر قابل تأیید نیست',
          tone: 'warn',
          message: 'وضعیت این نوبت تغییر کرده است. برای هماهنگی با مطب تماس بگیرید.',
          links: [{ label: 'صفحهٔ اصلی', href: '/', primary: true }],
        }),
        409
      );
    }

    const already = Boolean(row.confirmed_at);
    updateColumns(row.id, { confirmed_at: row.confirmed_at || isoNow() });
    if (row.status === 'pending') {
      try {
        setAppointmentStatus(row.id, 'confirmed');
      } catch {
        /* وضعیت نباید صفحه را خراب کند */
      }
    }
    if (!already) {
      logAudit({
        actor: apptView(row).patient,
        role: 'patient',
        action: 'appointment.status',
        entity: 'appointment',
        entityId: row.id,
        detail: 'تأیید حضور با لینک پیامک',
        ip: ctx.ip,
      });
    }
    return sendHtml(res, confirmResultPage({ ok: true, appointment: apptView(row) }));
  });

  /* ─── لغو: صفحهٔ پرسش (GET) ──────────────────────────────────────────── */
  router.get('/api/appointments/:code/cancel', (req, res, ctx) => {
    const row = rawAppointment(ctx.params.code);
    const token = ctx.query.t || '';
    if (!row || !checkAppointmentToken(ctx.params.code, 'cancel', token)) {
      return sendHtml(
        res,
        actionResultPage({
          emoji: '',
          heading: 'این لینک معتبر نیست',
          tone: 'warn',
          message: 'ممکن است لینک منقضی شده باشد. برای لغو، از بخش «نوبت‌های من» استفاده کنید.',
          links: [{ label: 'نوبت‌های من', href: '/#account', primary: true }],
        }),
        400
      );
    }
    if (row.status === 'cancelled') {
      return sendHtml(
        res,
        actionResultPage({
          emoji: 'ℹ',
          heading: 'این نوبت قبلاً لغو شده است',
          message: 'نوبت شما پیش‌تر لغو شده بود؛ ساعت شما آزاد است.',
          links: [{ label: 'رزرو نوبت جدید', href: '/#booking', primary: true }],
        })
      );
    }
    if (row.status === 'done') {
      return sendHtml(
        res,
        actionResultPage({
          emoji: 'ℹ',
          heading: 'این ویزیت انجام شده است',
          tone: 'warn',
          message: 'نوبت‌های انجام‌شده قابل لغو نیستند. برای هماهنگی با مطب تماس بگیرید.',
          links: [{ label: 'صفحهٔ اصلی', href: '/' }],
        })
      );
    }
    return sendHtml(res, cancelAskPage({ appointment: apptView(row), token, code: row.tracking_code }));
  });

  /* ─── لغو: انجام واقعی (POST فرم) ────────────────────────────────────── */
  router.post('/api/appointments/:code/cancel-form', async (req, res, ctx) => {
    const row = rawAppointment(ctx.params.code);
    const form = await readFormBody(req);
    if (!row || !checkAppointmentToken(ctx.params.code, 'cancel', form.t || '')) {
      return sendHtml(
        res,
        actionResultPage({
          emoji: '',
          heading: 'لغو انجام نشد',
          tone: 'warn',
          message: 'لینک معتبر نیست یا منقضی شده است.',
          links: [{ label: 'نوبت‌های من', href: '/#account', primary: true }],
        }),
        400
      );
    }
    if (row.status === 'cancelled') {
      return sendHtml(
        res,
        actionResultPage({
          emoji: 'ℹ',
          heading: 'این نوبت قبلاً لغو شده است',
          message: 'نوبت شما پیش‌تر لغو شده بود.',
          links: [{ label: 'رزرو نوبت جدید', href: '/#booking', primary: true }],
        })
      );
    }

    setAppointmentStatus(row.id, 'cancelled');
    logAudit({
      actor: apptView(row).patient,
      role: 'patient',
      action: 'appointment.status',
      entity: 'appointment',
      entityId: row.id,
      detail: 'لغو نوبت با لینک پیامک',
      ip: ctx.ip,
    });

    // به بیمار پیامک تأیید لغو + پیشنهاد نوبت آزادشده به لیست انتظار
    const vars = {
      doctor: getSetting('clinic').doctorName,
      name: apptView(row).patient,
      jalali: dayLabel(row.appointment_date),
      time: toPersianDigits(formatMinutes(row.start_minute)),
      tracking: row.tracking_code,
    };
    sendSms({ to: row.mobile, text: buildMessage('cancelled', vars), purpose: 'cancelled', appointmentId: row.id }).catch(
      () => {}
    );
    offerFreedSlot({ date: row.appointment_date, startMinute: row.start_minute, visitType: row.visit_type }).catch(
      () => {}
    );

    return sendHtml(
      res,
      actionResultPage({
        emoji: '',
        heading: 'نوبت شما لغو شد',
        tone: 'success',
        message: 'این ساعت برای بیماران دیگر آزاد شد. هر زمان خواستید می‌توانید نوبت جدید بگیرید.',
        links: [
          { label: 'رزرو نوبت جدید', href: '/#booking', primary: true },
          { label: 'صفحهٔ اصلی', href: '/' },
        ],
      })
    );
  });

  /* ─── گرفتن نوبت آزادشده از لیست انتظار ─────────────────────────────── */
  router.get('/api/waitlist/claim', async (req, res, ctx) => {
    const body = verifyToken(ctx.query.t || '');
    if (!body || body.act !== 'waitlist') {
      return sendHtml(
        res,
        waitlistResultPage({ ok: false, message: 'این لینک معتبر نیست یا منقضی شده است.' }),
        400
      );
    }
    const id = Number(String(body.code || '').replace(/^W/, ''));
    const entry = getDB().prepare('SELECT * FROM waitlist WHERE id = ?').get(id);
    if (!entry || entry.status !== 'offered') {
      return sendHtml(res, waitlistResultPage({ ok: false, message: 'این پیشنهاد دیگر معتبر نیست.' }), 409);
    }

    const date = entry.offered_date;
    const startMinute = Number(entry.offered_start);
    if (!date || !Number.isInteger(startMinute)) {
      return sendHtml(res, waitlistResultPage({ ok: false, message: 'اطلاعات این پیشنهاد کامل نیست.' }), 409);
    }

    const now = tehranNow();
    const day = evaluateDay(date, now);
    const visitType = entry.visit_type || (getSetting('visitTypes')[0]?.key ?? 'first');
    const duration = (getSetting('visitTypes').find((t) => t.key === visitType)?.slots || 1) * (getSetting('schedule').slotMinutes || 20);
    const free = day.open ? checkSlotFree(day, startMinute, duration) : { ok: false };

    if (!free.ok) {
      // پیش‌نمایش هم نباید پیشنهاد را مصرف یا منقضی کند.
      return sendHtml(
        res,
        waitlistResultPage({ ok: false, message: 'متأسفانه این ساعت به بیمار دیگری داده شد.' }),
        409
      );
    }

    return sendHtml(
      res,
      waitlistAskPage({
        token: ctx.query.t,
        appointment: {
          patient: normalizeName(entry.patient_name),
          jalali: dayLabel(date),
          time: toPersianDigits(formatMinutes(startMinute)),
        },
      })
    );
  });

  router.post('/api/waitlist/claim-form', async (req, res, ctx) => {
    const form = await readFormBody(req);
    const body = verifyToken(form.t || '');
    if (!body || body.act !== 'waitlist') {
      return sendHtml(
        res,
        waitlistResultPage({ ok: false, message: 'این لینک معتبر نیست یا منقضی شده است.' }),
        400
      );
    }
    const id = Number(String(body.code || '').replace(/^W/, ''));
    const entry = getDB().prepare('SELECT * FROM waitlist WHERE id = ?').get(id);
    if (!entry || entry.status !== 'offered') {
      return sendHtml(res, waitlistResultPage({ ok: false, message: 'این پیشنهاد دیگر معتبر نیست.' }), 409);
    }

    const date = entry.offered_date;
    const startMinute = Number(entry.offered_start);
    if (!date || !Number.isInteger(startMinute)) {
      return sendHtml(res, waitlistResultPage({ ok: false, message: 'اطلاعات این پیشنهاد کامل نیست.' }), 409);
    }

    const now = tehranNow();
    const day = evaluateDay(date, now);
    const visitType = entry.visit_type || (getSetting('visitTypes')[0]?.key ?? 'first');
    const duration =
      (getSetting('visitTypes').find((t) => t.key === visitType)?.slots || 1) *
      (getSetting('schedule').slotMinutes || 20);
    const free = day.open ? checkSlotFree(day, startMinute, duration) : { ok: false };
    if (!free.ok) {
      getDB().prepare("UPDATE waitlist SET status = 'expired' WHERE id = ? AND status = 'offered'").run(id);
      return sendHtml(
        res,
        waitlistResultPage({ ok: false, message: 'متأسفانه این ساعت به بیمار دیگری داده شد.' }),
        409
      );
    }

    const name = normalizeName(entry.patient_name);
    const parts = name.split(' ').filter(Boolean);
    let appointment;
    try {
      appointment = createAppointment(
        {
          firstName: parts[0] || 'بیمار',
          lastName: parts.slice(1).join(' '),
          mobile: entry.mobile,
          nationalCode: '',
          age: null,
          complaint: entry.note || 'ثبت‌شده از لیست انتظار',
          note: 'از لیست انتظار',
          forSelf: true,
          bookerName: '',
          bookerMobile: '',
          visitType,
        },
        { date, startMinute, source: 'online', now }
      );
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) {
        getDB().prepare("UPDATE waitlist SET status = 'expired' WHERE id = ? AND status = 'offered'").run(id);
      }
      return sendHtml(
        res,
        waitlistResultPage({ ok: false, message: err?.message || 'ثبت این نوبت ممکن نشد.' }),
        err instanceof HttpError ? err.status : 500
      );
    }

    getDB()
      .prepare("UPDATE waitlist SET status = 'claimed', offered_at = ? WHERE id = ? AND status = 'offered'")
      .run(isoNow(), id);
    logAudit({
      actor: name,
      role: 'patient',
      action: 'waitlist.update',
      entity: 'appointment',
      entityId: appointment.id,
      detail: `گرفتن نوبت آزادشده از لیست انتظار (${appointment.trackingCode})`,
      ip: ctx.ip,
    });

    return sendHtml(
      res,
      waitlistResultPage({
        ok: true,
        appointment: {
          patient: name,
          jalali: appointment.jalaliLabel,
          time: toPersianDigits(appointment.time),
          trackingCode: appointment.trackingCode,
        },
      })
    );
  });

  /* ─── فرم پیش از ویزیت ───────────────────────────────────────────────── */
  router.get('/api/appointments/:code/intake', (req, res, ctx) => {
    const row = rawAppointment(ctx.params.code);
    if (!row || !checkAppointmentToken(ctx.params.code, 'intake', ctx.query.t || '')) {
      return sendHtml(
        res,
        actionResultPage({
          emoji: '',
          heading: 'این لینک معتبر نیست',
          tone: 'warn',
          message: 'لینک فرم پیش از ویزیت منقضی شده است. می‌توانید در مطب فرم را پر کنید.',
          links: [{ label: 'صفحهٔ اصلی', href: '/' }],
        }),
        400
      );
    }
    let saved = null;
    try {
      saved = row.intake_json ? JSON.parse(row.intake_json) : null;
    } catch {
      saved = null;
    }
    return sendHtml(res, intakeFormPage({ appointment: apptView(row), token: ctx.query.t, saved }));
  });

  router.post('/api/appointments/:code/intake-form', async (req, res, ctx) => {
    const row = rawAppointment(ctx.params.code);
    const form = await readFormBody(req, 32 * 1024);
    if (!row || !checkAppointmentToken(ctx.params.code, 'intake', form.t || '')) {
      return sendHtml(
        res,
        actionResultPage({
          emoji: '',
          heading: 'ثبت نشد',
          tone: 'warn',
          message: 'لینک معتبر نیست یا منقضی شده است.',
          links: [{ label: 'صفحهٔ اصلی', href: '/' }],
        }),
        400
      );
    }

    const complaint = cleanText(form.complaint, 300);
    if (!complaint) {
      return sendHtml(
        res,
        actionResultPage({
          emoji: '',
          heading: 'فرم پیش از ویزیت ثبت نشد',
          tone: 'warn',
          message: 'لطفاً مشکل اصلی خود را بنویسید و فرم را دوباره از همان لینک ارسال کنید.',
        }),
        400
      );
    }

    const intake = {
      complaint,
      duration: cleanText(form.duration, 60),
      meds: cleanText(form.meds, 300),
      allergies: cleanText(form.allergies, 200),
      history: cleanText(form.history, 400),
      smoker: form.smoker === 'on' || form.smoker === '1' ? 'بله' : 'خیر',
      submittedAt: isoNow(),
    };
    updateColumns(row.id, { intake_json: JSON.stringify(intake) });
    logAudit({
      actor: apptView(row).patient,
      role: 'patient',
      action: 'appointment.note',
      entity: 'appointment',
      entityId: row.id,
      detail: 'تکمیل فرم پیش از ویزیت',
      ip: ctx.ip,
    });

    return sendHtml(
      res,
      actionResultPage({
        emoji: '',
        heading: 'فرم شما ثبت شد',
        tone: 'success',
        message: 'ممنون! پزشک پیش از ویزیت این اطلاعات را می‌بیند و وقت ویزیت کوتاه‌تر می‌شود.',
        links: [
          { label: 'آدرس و مسیریابی مطب', href: '/tamas', primary: true },
          { label: 'نوبت‌های من', href: '/#account' },
        ],
      })
    );
  });

  /* ─── فایل تقویم ‎.ics ───────────────────────────────────────────────── */
  router.get('/api/appointments/:code/calendar.ics', (req, res, ctx) => {
    const row = rawAppointment(ctx.params.code);
    const body = verifyToken(ctx.query.t || '');
    const tokenOk = Boolean(body && body.act === 'calendar' && String(body.code).toUpperCase() === String(ctx.params.code).toUpperCase());
    const mobile = normalizeDigits(ctx.query.mobile || '');
    const mobileOk = mobileIdentityMatches(row?.mobile, mobile) || mobileIdentityMatches(row?.booker_mobile, mobile);

    if (!row || (!tokenOk && !mobileOk)) {
      throw new HttpError(404, 'نوبت پیدا نشد.');
    }

    const clinic = getSetting('clinic');
    const ics = buildIcs({
      trackingCode: row.tracking_code,
      date: row.appointment_date,
      startMinute: row.start_minute,
      durationMin: row.duration_min,
      patientName: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
      visitTypeLabel:
        (getSetting('visitTypes').find((t) => t.key === row.visit_type) || {}).label || row.visit_type,
      clinic,
    });
    return sendText(res, ics, 'text/calendar; charset=utf-8', `clinic-${row.tracking_code}.ics`);
  });
}

/** توکن‌های مورد نیاز یک نوبت (برای نمایش در پنل و ساخت پیامک) */
export const tokensForAppointment = appointmentTokens;
