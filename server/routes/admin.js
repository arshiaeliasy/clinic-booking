/** API پنل مدیریت (منشی و پزشک) */
import { getDB, getSetting, setSetting, publicSettings, isoNow } from '../db.js';
import { config, STATUS_LABELS } from '../config.js';
import { HttpError, setCookie, clearCookie, isSecureRequest } from '../lib/http.js';
import {
  getSession,
  createSession,
  deleteSession,
  cleanupSessions,
  loginAllowed,
  recordFailure,
  clearFailures,
  checkAdminPassword,
} from '../lib/auth.js';
import { hashPassword } from '../lib/password.js';
import {
  evaluateDay,
  evaluateRange,
  publicDay,
  dayLabel,
  jalaliOf,
  weekdayOfISO,
} from '../lib/slots.js';
import {
  listAppointments,
  getAppointmentById,
  setAppointmentStatus,
  updateAppointmentFields,
  deleteAppointment,
  dashboardStats,
  serializeAppointment,
} from '../lib/appointments.js';
import { createAppointment } from '../lib/booking.js';
import {
  validateBookingInput,
  cleanText,
  cleanMultiline,
  asString,
  normalizeDigits,
} from '../lib/validate.js';
import { sendSms, smsSettings } from '../lib/sms.js';
import { notifyNewAppointment } from '../lib/notify.js';
import { scheduleAfterVisit, cancelQueuedMessages } from '../lib/reminders.js';
import {
  listAdminReviews,
  updateReview,
  deleteReview,
  serializeReview,
  reviewsSettings,
} from '../lib/reviews.js';
import { seoReport } from '../lib/seo.js';
import { requireActor, resolveActor } from '../lib/session.js';
import { normalizeUsername, verifyStaffCredentials, markStaffLogin, markTotpStep, permissionsFor } from '../lib/staff.js';
import { matchTotpStep } from '../lib/totp.js';
import { logAudit } from '../lib/audit.js';
import { PATIENT_COOKIE } from '../lib/patients.js';
import { tehranNow } from '../lib/time.js';
import {
  parseISODate,
  parseTimeToMinutes,
  addDaysISO,
  formatMinutes,
  toPersianDigits,
  WEEKDAYS,
} from '../lib/jalali.js';

/**
 * بررسی دسترسی پنل و برگرداندن «کاربر جاری» (پزشک/منشی) با اختیاراتش.
 * @param {object} ctx
 * @param {string|null} permission اختیار لازم (مثلاً 'manageSettings')
 */
function requireAdmin(ctx, permission = null) {
  return requireActor(ctx, permission);
}

function dayPayloadFromDay(day) {
  return {
    ...publicDay(day),
    appointments: day.appointments.map(serializeAppointment),
    closure: day.closure,
    partialClosures: (day.partialClosures || []).map((c) => ({
      id: c.id,
      start: formatMinutes(c.start_minute),
      end: formatMinutes(c.end_minute),
      reason: c.reason,
    })),
  };
}

function adminDayPayload(dateISO, now) {
  return dayPayloadFromDay(evaluateDay(dateISO, now));
}

/* ─── اعتبارسنجی تنظیمات ──────────────────────────────────────────────── */
const WEAK_PASSWORDS = new Set([
  'admin1234',
  'admin12345',
  'password',
  'password1',
  '12345678',
  '123456789',
  'qwerty123',
  'clinic123',
  '11111111',
]);

function isWeakPassword(password) {
  const value = String(password);
  const lower = value.toLowerCase();
  if (WEAK_PASSWORDS.has(lower)) return true;
  if (/^(\d)\1+$/.test(value)) return true;
  if (/^[a-zA-Z]+$/.test(value) && value.length < 12) return true;
  if (/^\d+$/.test(value)) return true;
  return false;
}

const clampInt = (v, min, max, fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

const str = (v, max = 200) => cleanText(v, max);

function normalizeClinic(input, prev) {
  const c = { ...prev };
  const fields = ['doctorName', 'specialty', 'specialtyEn', 'tagline', 'about', 'address', 'city', 'phone', 'whatsapp', 'instagram', 'googleReviewUrl'];
  for (const f of fields) {
    if (input?.[f] !== undefined) c[f] = str(input[f], f === 'about' ? 1200 : 300);
  }
  if (input?.latitude !== undefined) {
    const v = Number(input.latitude);
    if (Number.isFinite(v) && v >= -90 && v <= 90) c.latitude = v;
  }
  if (input?.longitude !== undefined) {
    const v = Number(input.longitude);
    if (Number.isFinite(v) && v >= -180 && v <= 180) c.longitude = v;
  }
  if (Array.isArray(input?.credentials)) {
    c.credentials = input.credentials.map((x) => str(x, 100)).filter(Boolean).slice(0, 8);
  }
  if (Array.isArray(input?.insurance)) {
    c.insurance = input.insurance.map((x) => str(x, 60)).filter(Boolean).slice(0, 8);
  }
  return c;
}

function normalizeSchedule(input, prev) {
  const s = { ...prev };
  if (Array.isArray(input?.workDays)) {
    s.workDays = [...new Set(input.workDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort(
      (a, b) => a - b
    );
  }
  if (input?.startMinute !== undefined) s.startMinute = clampInt(input.startMinute, 0, 1439, s.startMinute);
  if (input?.endMinute !== undefined) s.endMinute = clampInt(input.endMinute, 1, 1440, s.endMinute);
  if (input?.slotMinutes !== undefined) {
    const allowed = [5, 10, 15, 20, 30, 45, 60];
    const v = clampInt(input.slotMinutes, 5, 60, s.slotMinutes);
    s.slotMinutes = allowed.includes(v) ? v : s.slotMinutes;
  }
  if (s.endMinute <= s.startMinute) throw new HttpError(422, 'ساعت پایان کار باید بعد از ساعت شروع باشد.');
  if ((s.endMinute - s.startMinute) % s.slotMinutes !== 0) {
    throw new HttpError(422, 'بازهٔ کاری باید مضربی از مدت هر نوبت باشد.');
  }
  return s;
}

function normalizeBooking(input, prev) {
  const b = { ...prev };
  if (input?.maxAdvanceDays !== undefined) b.maxAdvanceDays = clampInt(input.maxAdvanceDays, 1, 180, b.maxAdvanceDays);
  if (input?.minNoticeMinutes !== undefined) b.minNoticeMinutes = clampInt(input.minNoticeMinutes, 0, 720, b.minNoticeMinutes);
  if (input?.allowSameDay !== undefined) b.allowSameDay = Boolean(input.allowSameDay);
  if (input?.acceptOnline !== undefined) b.acceptOnline = Boolean(input.acceptOnline);
  if (input?.requireNationalCode !== undefined) b.requireNationalCode = Boolean(input.requireNationalCode);
  if (input?.requireAge !== undefined) b.requireAge = Boolean(input.requireAge);
  if (input?.requireComplaint !== undefined) b.requireComplaint = Boolean(input.requireComplaint);
  if (input?.allowReschedule !== undefined) b.allowReschedule = Boolean(input.allowReschedule);
  if (input?.maxReschedules !== undefined) b.maxReschedules = clampInt(input.maxReschedules, 0, 10, b.maxReschedules);
  if (input?.requireIntake !== undefined) b.requireIntake = Boolean(input.requireIntake);
  if (input?.prepNote !== undefined) b.prepNote = cleanMultiline(input.prepNote, 400);
  return b;
}

function normalizeVisitTypes(input) {
  if (!Array.isArray(input) || input.length === 0) throw new HttpError(422, 'حداقل یک نوع ویزیت لازم است.');
  const seen = new Set();
  return input.slice(0, 8).map((t, i) => {
    const key = String(t?.key || `type${i + 1}`).replace(/[^a-z0-9_]/gi, '') || `type${i + 1}`;
    if (seen.has(key)) throw new HttpError(422, 'کلید انواع ویزیت باید یکتا باشد.');
    seen.add(key);
    return {
      key,
      label: str(t?.label, 40) || `ویزیت ${i + 1}`,
      description: str(t?.description, 120),
      slots: clampInt(t?.slots, 1, 6, 1),
    };
  });
}

function normalizeServices(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 12).map((s, i) => ({
    key: String(s?.key || `svc${i + 1}`).replace(/[^a-z0-9_-]/gi, '') || `svc${i + 1}`,
    title: str(s?.title, 60),
    description: str(s?.description, 160),
  }));
}

const SMS_PROVIDERS = ['console', 'kavenegar', 'smsir', 'melipayamak', 'webhook'];

/* ─── نرمال‌سازی تنظیمات تازه (نسخهٔ ۴) ─────────────────────────────────── */

function normalizeReminders(input, prev) {
  const r = { ...prev, postOpPlans: { ...(prev.postOpPlans || {}) } };
  if (input.enabled !== undefined) r.enabled = Boolean(input.enabled);
  if (input.confirmLinks !== undefined) r.confirmLinks = Boolean(input.confirmLinks);
  if (input.postOp !== undefined) r.postOp = Boolean(input.postOp);
  if (input.recall !== undefined) r.recall = Boolean(input.recall);
  if (input.recallAfterDays !== undefined) r.recallAfterDays = clampInt(input.recallAfterDays, 7, 730, r.recallAfterDays);
  if (Array.isArray(input.hoursBefore)) {
    r.hoursBefore = [...new Set(input.hoursBefore.map((v) => clampInt(v, 1, 168, 0)).filter(Boolean))]
      .sort((a, b) => b - a)
      .slice(0, 4);
    if (!r.hoursBefore.length) r.hoursBefore = [24];
  }
  if (input.postOpPlans && typeof input.postOpPlans === 'object') {
    const plans = {};
    for (const [key, steps] of Object.entries(input.postOpPlans)) {
      if (!Array.isArray(steps)) continue;
      plans[String(key).replace(/[^a-z0-9_]/gi, '').slice(0, 40)] = steps
        .slice(0, 8)
        .map((s) => ({ day: clampInt(s?.day, 1, 365, 1), text: cleanMultiline(s?.text, 300) }))
        .filter((s) => s.text);
    }
    r.postOpPlans = { ...r.postOpPlans, ...plans };
  }
  return r;
}

function normalizeAutomation(input, prev) {
  const a = { ...prev };
  if (input.autoNoShow !== undefined) a.autoNoShow = Boolean(input.autoNoShow);
  return a;
}

function normalizeHolidays(input, prev) {
  const h = { ...prev };
  if (input.auto !== undefined) h.auto = Boolean(input.auto);
  if (Array.isArray(input.years)) {
    h.years = [...new Set(input.years.map((y) => clampInt(y, 1390, 1450, 0)).filter(Boolean))].slice(0, 6);
  }
  return h;
}

function normalizeBackup(input, prev) {
  const b = { ...prev };
  if (input.enabled !== undefined) b.enabled = Boolean(input.enabled);
  if (input.keep !== undefined) b.keep = clampInt(input.keep, 3, 365, b.keep);
  if (input.hour !== undefined) b.hour = clampInt(input.hour, 0, 23, b.hour);
  return b;
}

function normalizeFinance(input, prev) {
  const f = { ...prev };
  if (input.enabled !== undefined) f.enabled = Boolean(input.enabled);
  if (input.defaultFee !== undefined) f.defaultFee = clampInt(input.defaultFee, 0, 100000000, f.defaultFee);
  if (Array.isArray(input.insurances)) {
    f.insurances = input.insurances.map((x) => cleanText(x, 40)).filter(Boolean).slice(0, 12);
  }
  return f;
}

function normalizeKurdish(input, prev) {
  const k = { ...prev };
  if (input.enabled !== undefined) k.enabled = Boolean(input.enabled);
  return k;
}


function normalizeReviews(input, prev) {
  const r = { ...prev };
  if (input.enabled !== undefined) r.enabled = Boolean(input.enabled);
  if (input.autoApprove !== undefined) r.autoApprove = Boolean(input.autoApprove);
  if (input.showVerifiedBadge !== undefined) r.showVerifiedBadge = Boolean(input.showVerifiedBadge);
  if (input.minLength !== undefined) r.minLength = clampInt(input.minLength, 3, 400, r.minLength);
  if (input.maxLength !== undefined) {
    r.maxLength = clampInt(input.maxLength, r.minLength || 10, 2000, r.maxLength);
  }
  if (input.nameStyle !== undefined) {
    r.nameStyle = ['masked', 'full', 'anonymous'].includes(input.nameStyle) ? input.nameStyle : r.nameStyle;
  }
  if (input.thankYou !== undefined) r.thankYou = cleanMultiline(input.thankYou, 300);
  return r;
}

function normalizeSeo(input, prev) {
  const s = { ...prev };
  if (input.siteUrl !== undefined) {
    const raw = cleanText(input.siteUrl, 200).replace(/\/+$/, '');
    if (raw && !/^https?:\/\/[^\s]+$/i.test(raw)) {
      throw new HttpError(422, 'آدرس سایت باید با http:// یا https:// شروع شود.');
    }
    s.siteUrl = raw;
  }
  if (input.keywords !== undefined) s.keywords = cleanText(input.keywords, 600);
  if (input.googleVerification !== undefined) s.googleVerification = cleanText(input.googleVerification, 200);
  if (input.ogImage !== undefined) s.ogImage = cleanText(input.ogImage, 300);
  if (input.indexable !== undefined) s.indexable = Boolean(input.indexable);
  if (Array.isArray(input.faq)) {
    s.faq = input.faq
      .slice(0, 12)
      .map((f) => ({ q: cleanText(f?.q, 200), a: cleanText(f?.a, 900) }))
      .filter((f) => f.q && f.a);
  }
  return s;
}

function normalizeSms(input, prev) {
  const s = { ...prev, templates: { ...(prev.templates || {}) } };
  if (input.enabled !== undefined) s.enabled = Boolean(input.enabled);
  if (input.provider !== undefined) {
    s.provider = SMS_PROVIDERS.includes(input.provider) ? input.provider : 'console';
  }
  // اگر مقدار ماسک‌شده برگشت، کلید فعلی حفظ می‌شود
  if (input.apiKey !== undefined) {
    const key = cleanText(input.apiKey, 200);
    if (key && !/^[•*]+$/.test(key)) s.apiKey = key;
  }
  if (input.sender !== undefined) s.sender = cleanText(input.sender, 40);
  if (input.webhookUrl !== undefined) s.webhookUrl = cleanText(input.webhookUrl, 300);
  if (input.notifyMobile !== undefined) s.notifyMobile = normalizeDigits(input.notifyMobile).replace(/\D/g, '').slice(0, 13);
  if (input.sendConfirmation !== undefined) s.sendConfirmation = Boolean(input.sendConfirmation);
  if (input.templates && typeof input.templates === 'object') {
    for (const key of ['otp', 'booking', 'clinic', 'reminder', 'cancelled', 'postop', 'recall', 'waitlist']) {
      if (input.templates[key] !== undefined) s.templates[key] = cleanMultiline(input.templates[key], 400);
    }
  }
  if (input.confirmLineTemplate !== undefined) {
    s.confirmLineTemplate = cleanMultiline(input.confirmLineTemplate, 300);
  }
  return s;
}

/* ─── مسیرها ──────────────────────────────────────────────────────────── */
export function registerAdminRoutes(router) {
  router.post('/api/admin/login', async (req, res, ctx) => {
    const { allowed, retryAfterMs } = loginAllowed(ctx.ip);
    if (!allowed) {
      throw new HttpError(429, `تلاش‌های ناموفق زیاد بوده است. ${Math.ceil(retryAfterMs / 60000)} دقیقه بعد تلاش کنید.`);
    }

    const body = await ctx.body();
    const password = asString(body.password, 300);
    const username = normalizeUsername(body.username);
    const code = asString(body.code, 10).replace(/\D/g, '');
    const admin = getSetting('admin');

    /* ─── ورود با حساب کاربری (منشی یا پزشک) ─── */
    if (username) {
      const staff = verifyStaffCredentials(username, password);
      if (!staff) {
        recordFailure(ctx.ip);
        logAudit({ actor: username, action: 'login.failed', entity: 'staff', detail: 'رمز یا نام کاربری نادرست', ip: ctx.ip });
        throw new HttpError(401, 'نام کاربری یا رمز عبور نادرست است.');
      }
      if (staff.totp_secret) {
        if (!code) {
          return { authenticated: false, needCode: true, message: 'کد تأیید دو مرحله‌ای را وارد کنید.' };
        }
        const step = matchTotpStep(staff.totp_secret, code);
        if (step === null) {
          recordFailure(ctx.ip);
          throw new HttpError(401, 'کد تأیید دو مرحله‌ای نادرست است.');
        }
        // ضد استفادهٔ مجدد (RFC 6238 §5.2): کد مصرف‌شده یا قدیمی‌تر دوباره پذیرفته نمی‌شود
        if (step <= Number(staff.totp_last_step || 0)) {
          recordFailure(ctx.ip);
          logAudit({
            actor: staff.display_name || staff.username,
            action: 'login.totp_replay',
            entity: 'staff',
            entityId: staff.id,
            detail: 'کد دومرحله‌ای تکراری',
            ip: ctx.ip,
          });
          throw new HttpError(401, 'این کد قبلاً استفاده شده است؛ کد تازهٔ برنامهٔ Authenticator را وارد کنید.');
        }
        markTotpStep(staff.id, step);
      }
      clearFailures(ctx.ip);
      cleanupSessions();
      markStaffLogin(staff.id);
      const { token } = createSession({ staffId: staff.id, label: staff.display_name || staff.username });
      setCookie(res, config.cookieName, token, { maxAge: config.sessionDays * 86400, secure: isSecureRequest(req) });
      logAudit({
        actor: staff.display_name || staff.username,
        role: staff.role,
        action: 'login.success',
        entity: 'staff',
        entityId: staff.id,
        ip: ctx.ip,
      });
      return {
        authenticated: true,
        actor: { name: staff.display_name || staff.username, role: staff.role, roleLabel: staff.role === 'doctor' ? 'پزشک' : 'منشی' },
        permissions: permissionsFor(staff.role),
        mustChangePassword: false,
      };
    }

    /* ─── ورود با رمز اصلی مطب (دسترسی کامل) ─── */
    if (!password || !checkAdminPassword(password, admin)) {
      recordFailure(ctx.ip);
      logAudit({ action: 'login.failed', entity: 'admin', detail: 'رمز پنل نادرست', ip: ctx.ip });
      throw new HttpError(401, 'رمز عبور نادرست است.');
    }

    clearFailures(ctx.ip);
    cleanupSessions();
    const { token } = createSession({ label: 'مدیر مطب' });
    setCookie(res, config.cookieName, token, {
      maxAge: config.sessionDays * 86400,
      secure: isSecureRequest(req),
    });
    logAudit({ actor: 'مدیر مطب', role: 'doctor', action: 'login.success', entity: 'admin', ip: ctx.ip });

    return {
      authenticated: true,
      actor: { name: 'مدیر مطب', role: 'doctor', roleLabel: 'پزشک — دسترسی کامل' },
      permissions: permissionsFor('doctor'),
      mustChangePassword: Boolean(admin.mustChangePassword),
    };
  });

  router.post('/api/admin/logout', (req, res, ctx) => {
    const token = ctx.cookies[config.cookieName];
    deleteSession(token);
    clearCookie(res, config.cookieName);
    return { authenticated: false };
  });

  router.get('/api/admin/session', (req, res, ctx) => {
    const actor = resolveActor(ctx);
    const admin = getSetting('admin');
    return {
      authenticated: Boolean(actor),
      mustChangePassword: Boolean(actor && !actor.staff && admin.mustChangePassword),
      actor: actor ? { name: actor.name, role: actor.role } : null,
      permissions: actor ? actor.permissions : null,
    };
  });

  router.get('/api/admin/overview', (req, res, ctx) => {
    requireAdmin(ctx);
    const now = ctx.now;
    const date = parseISODate(ctx.query.date) ? ctx.query.date : now.iso;
    return {
      date,
      now: { iso: now.iso, minuteOfDay: now.minuteOfDay, jalali: jalaliOf(now.iso) },
      stats: dashboardStats(now),
      day: adminDayPayload(date, now),
      nextDays: evaluateRange(addDaysISO(now.iso, 1), addDaysISO(now.iso, 7), now).map((d) => {
        const base = publicDay(d);
        return {
          date: base.date,
          label: base.label,
          jalali: base.jalali,
          weekdayLabel: base.weekdayLabel,
          open: base.open,
          counts: base.counts,
        };
      }),
    };
  });

  router.get('/api/admin/availability', (req, res, ctx) => {
    requireAdmin(ctx);
    const now = ctx.now;
    const from = parseISODate(ctx.query.from) ? ctx.query.from : now.iso;
    const to = parseISODate(ctx.query.to) ? ctx.query.to : addDaysISO(from, 41);
    const days = evaluateRange(from, to, now);
    if (days.length > 62) throw new HttpError(400, 'بازهٔ درخواستی بیش از حد بزرگ است.');
    return { days: days.map(dayPayloadFromDay), now: { iso: now.iso, minuteOfDay: now.minuteOfDay } };
  });

  router.get('/api/admin/appointments', (req, res, ctx) => {
    requireAdmin(ctx);
    const { from, to, status, q, visitType, limit, offset } = ctx.query;
    const result = listAppointments({
      from: parseISODate(from) ? from : undefined,
      to: parseISODate(to) ? to : undefined,
      status,
      q: q ? String(q).slice(0, 60) : undefined,
      visitType,
      limit,
      offset,
    });
    return result;
  });

  router.post('/api/admin/appointments', async (req, res, ctx) => {
    const actor = requireAdmin(ctx, 'manageAppointments');
    const body = await ctx.body();
    const settings = publicSettings();
    const result = validateBookingInput(body, {
      settings,
      requireNationalCode: false,
      requireAge: false,
      requireComplaint: false,
    });
    if (!result.ok) throw new HttpError(422, 'اطلاعات نوبت کامل نیست.', result.errors);

    const startMinute =
      body.startMinute !== undefined && body.startMinute !== null && body.startMinute !== ''
        ? Number(body.startMinute)
        : parseTimeToMinutes(body.time);
    if (!Number.isInteger(startMinute)) {
      throw new HttpError(422, 'ساعت نوبت را وارد کنید.', { startMinute: 'ساعت نوبت را وارد کنید.' });
    }

    const status = STATUS_LABELS[body.status] ? body.status : 'confirmed';

    const appointment = createAppointment(result.value, {
      date: body.date,
      startMinute,
      source: 'manual',
      status,
      now: ctx.now,
      allowOverride: true,
    });

    notifyNewAppointment(appointment).catch((err) => console.error('[پیامک]', err?.message || err));

    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'appointment.create',
      entity: 'appointment',
      entityId: appointment.id,
      detail: `${appointment.patient?.fullName || '—'} — ${appointment.jalaliLabel || appointment.date} ${appointment.time || ''}`,
      ip: ctx.ip,
    });

    return { appointment };
  });

  router.patch('/api/admin/appointments/:id', async (req, res, ctx) => {
    const actor = requireAdmin(ctx, 'manageAppointments');
    const body = await ctx.body();
    const id = Number(ctx.params.id);
    if (!Number.isInteger(id)) throw new HttpError(400, 'شناسهٔ نوبت معتبر نیست.');
    const before = getAppointmentById(id);
    if (!before) throw new HttpError(404, 'نوبت پیدا نشد.');

    let updated = before;
    if (body.status !== undefined) {
      if (!STATUS_LABELS[body.status]) throw new HttpError(422, 'وضعیت نامعتبر است.');
      try {
        updated = setAppointmentStatus(id, body.status);
      } catch (err) {
        // بازگردانی نوبت لغوشده در حالی که اسلات دوباره پر شده است
        if (/UNIQUE constraint/i.test(String(err.message))) {
          throw new HttpError(409, 'این ساعت دوباره توسط بیمار دیگری رزرو شده است و قابل بازگردانی نیست.');
        }
        throw err;
      }

      // با «انجام شد» پیام‌های پیگیری زمان‌بندی می‌شوند؛ با لغو، پیام‌های در انتظار باطل می‌شوند
      if (body.status === 'done') {
        try {
          scheduleAfterVisit(id);
        } catch (err) {
          console.error('[پیگیری]', err?.message || err);
        }
      } else if (body.status === 'cancelled') {
        cancelQueuedMessages(id);
      }

      logAudit({
        actor: actor.name,
        role: actor.role,
        action: 'appointment.status',
        entity: 'appointment',
        entityId: id,
        detail: `وضعیت: ${STATUS_LABELS[before.status] || before.status} → ${STATUS_LABELS[body.status] || body.status}`,
        ip: ctx.ip,
      });
    }

    // یادداشت، مبلغ ویزیت، بیمه و تاریخ کنترل
    const patch = {};
    if (body.note !== undefined) patch.note = body.note;
    if (body.fee !== undefined) patch.fee = clampInt(body.fee, 0, 100000000, 0);
    if (body.insurance !== undefined) patch.insurance = cleanText(body.insurance, 40);
    if (body.recallOn !== undefined && (body.recallOn === null || parseISODate(body.recallOn))) {
      patch.recallOn = body.recallOn;
    }
    if (Object.keys(patch).length) {
      updated = updateAppointmentFields(id, patch);
      logAudit({
        actor: actor.name,
        role: actor.role,
        action: 'appointment.note',
        entity: 'appointment',
        entityId: id,
        detail: `ویرایش: ${Object.keys(patch).join(', ')}`,
        ip: ctx.ip,
      });
    }

    return { appointment: updated, actor: { name: actor.name, role: actor.role } };
  });

  router.delete('/api/admin/appointments/:id', (req, res, ctx) => {
    const actor = requireAdmin(ctx, 'deleteRecords');
    const id = Number(ctx.params.id);
    if (!Number.isInteger(id)) throw new HttpError(400, 'شناسهٔ نوبت معتبر نیست.');
    const before = getAppointmentById(id);
    const okDeleted = deleteAppointment(id);
    if (!okDeleted) throw new HttpError(404, 'نوبت پیدا نشد.');
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'appointment.delete',
      entity: 'appointment',
      entityId: id,
      detail: before ? `${before.patient?.fullName || '—'} — ${before.jalaliLabel || before.date} ${before.time || ''}` : '',
      ip: ctx.ip,
    });
    return { deleted: true };
  });

  /* ─── تعطیلی‌ها ───────────────────────────────────────────────────── */
  router.get('/api/admin/closures', (req, res, ctx) => {
    requireAdmin(ctx);
    const db = getDB();
    const from = parseISODate(ctx.query.from) ? ctx.query.from : ctx.now.iso;
    const to = parseISODate(ctx.query.to) ? ctx.query.to : '9999-12-31';
    const rows = db.prepare('SELECT * FROM closures WHERE date >= ? AND date <= ? ORDER BY date LIMIT 400').all(from, to);
    return {
      closures: rows.map((c) => ({
        id: c.id,
        date: c.date,
        label: dayLabel(c.date),
        jalali: jalaliOf(c.date),
        weekdayLabel: WEEKDAYS[weekdayOfISO(c.date)],
        wholeDay: c.start_minute === null || c.start_minute === undefined,
        start: c.start_minute === null ? null : formatMinutes(c.start_minute),
        end: c.end_minute === null ? null : formatMinutes(c.end_minute),
        reason: c.reason,
        createdAt: c.created_at,
      })),
    };
  });

  router.post('/api/admin/closures', async (req, res, ctx) => {
    const actor = requireAdmin(ctx, 'manageClosures');
    const body = await ctx.body();
    const date = String(body.date || '');
    if (!parseISODate(date)) throw new HttpError(422, 'تاریخ معتبر نیست.');

    const wholeDay = body.wholeDay === true || body.wholeDay === 'true';
    let startMinute = null;
    let endMinute = null;

    if (!wholeDay) {
      startMinute = body.startMinute !== undefined && body.startMinute !== null && body.startMinute !== ''
        ? Number(body.startMinute)
        : parseTimeToMinutes(body.start);
      endMinute = body.endMinute !== undefined && body.endMinute !== null && body.endMinute !== ''
        ? Number(body.endMinute)
        : parseTimeToMinutes(body.end);

      if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute)) {
        throw new HttpError(422, 'ساعت شروع و پایان را وارد کنید.');
      }
      if (startMinute < 0 || endMinute > 1440 || endMinute <= startMinute) {
        throw new HttpError(422, 'بازهٔ زمانی نامعتبر است.');
      }
    }

    const reason = cleanText(body.reason, 120) || (wholeDay ? 'تعطیلی مطب' : 'مرخصی موقت');

    const db = getDB();
    const existing = db
      .prepare('SELECT id FROM closures WHERE date = ? AND start_minute IS ? AND end_minute IS ?')
      .get(date, startMinute, endMinute);
    if (existing) throw new HttpError(409, 'این بازه قبلاً بسته شده است.');

    const conflictCount =
      startMinute === null
        ? 0
        : db
            .prepare(
              `SELECT COUNT(*) AS c FROM appointments
                WHERE appointment_date = ? AND status <> 'cancelled'
                  AND start_minute < ? AND ? < start_minute + duration_min`
            )
            .get(date, endMinute, startMinute).c;

    db.prepare('INSERT INTO closures (date, start_minute, end_minute, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(
      date,
      startMinute,
      endMinute,
      reason,
      isoNow()
    );

    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'closure.create',
      entity: 'closure',
      detail: `${dayLabel(date)} — ${reason}${wholeDay ? ' (تمام‌روز)' : ` (${formatMinutes(startMinute)} تا ${formatMinutes(endMinute)})`}`,
      ip: ctx.ip,
    });

    return {
      created: true,
      conflictCount,
      warning:
        conflictCount > 0
          ? `${toPersianDigits(conflictCount)} نوبت در این بازه وجود دارد؛ در صورت تعطیلی باید آن‌ها را جابه‌جا یا لغو کنید.`
          : null,
    };
  });

  router.delete('/api/admin/closures/:id', (req, res, ctx) => {
    const actor = requireAdmin(ctx, 'manageClosures');
    const id = Number(ctx.params.id);
    const before = Number.isInteger(id)
      ? getDB().prepare('SELECT * FROM closures WHERE id = ?').get(id)
      : null;
    const r = getDB().prepare('DELETE FROM closures WHERE id = ?').run(id);
    if (!r.changes) throw new HttpError(404, 'تعطیلی پیدا نشد.');
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'closure.delete',
      entity: 'closure',
      entityId: id,
      detail: before ? `${dayLabel(before.date)} — ${before.reason || ''}` : '',
      ip: ctx.ip,
    });
    return { deleted: true };
  });

  /* ─── تنظیمات ─────────────────────────────────────────────────────── */
  router.get('/api/admin/settings', (req, res, ctx) => {
    requireAdmin(ctx);
    const s = publicSettings();
    const admin = getSetting('admin');
    const sms = smsSettings();
    return {
      ...s,
      // پنل به نسخهٔ کامل تنظیمات سئو (با کد تأیید گوگل) نیاز دارد
      seo: getSetting('seo'),
      reviews: getSetting('reviews'),
      mustChangePassword: Boolean(admin.mustChangePassword),
      sms: { ...sms, apiKey: sms.apiKey ? '••••••••' : '', hasApiKey: Boolean(sms.apiKey) },
    };
  });

  /** گزارش وضعیت سئو برای نمایش در پنل */
  router.get('/api/admin/seo', (req, res, ctx) => {
    requireAdmin(ctx);
    return { report: seoReport(req) };
  });

  router.put('/api/admin/settings', async (req, res, ctx) => {
    const actor = requireAdmin(ctx, 'manageSettings');
    const body = await ctx.body();
    const changed = [];

    if (body.clinic) {
      setSetting('clinic', normalizeClinic(body.clinic, getSetting('clinic')));
      changed.push('clinic');
    }
    if (body.schedule) {
      setSetting('schedule', normalizeSchedule(body.schedule, getSetting('schedule')));
      changed.push('schedule');
    }
    if (body.booking) {
      setSetting('booking', normalizeBooking(body.booking, getSetting('booking')));
      changed.push('booking');
    }
    if (body.visitTypes) {
      setSetting('visitTypes', normalizeVisitTypes(body.visitTypes));
      changed.push('visitTypes');
    }
    if (body.services) {
      setSetting('services', normalizeServices(body.services));
      changed.push('services');
    }
    if (body.sms) {
      setSetting('sms', normalizeSms(body.sms, getSetting('sms')));
      changed.push('sms');
    }
    if (body.reviews) {
      setSetting('reviews', normalizeReviews(body.reviews, getSetting('reviews')));
      changed.push('reviews');
    }
    if (body.seo) {
      setSetting('seo', normalizeSeo(body.seo, getSetting('seo')));
      changed.push('seo');
    }
    if (body.reminders) {
      setSetting('reminders', normalizeReminders(body.reminders, getSetting('reminders')));
      changed.push('reminders');
    }
    if (body.automation) {
      setSetting('automation', normalizeAutomation(body.automation, getSetting('automation')));
      changed.push('automation');
    }
    if (body.holidays) {
      setSetting('holidays', normalizeHolidays(body.holidays, getSetting('holidays')));
      changed.push('holidays');
    }
    if (body.backup) {
      setSetting('backup', normalizeBackup(body.backup, getSetting('backup')));
      changed.push('backup');
    }
    if (body.finance) {
      setSetting('finance', normalizeFinance(body.finance, getSetting('finance')));
      changed.push('finance');
    }
    if (body.kurdish) {
      setSetting('kurdish', normalizeKurdish(body.kurdish, getSetting('kurdish')));
      changed.push('kurdish');
    }

    if (!changed.length) throw new HttpError(422, 'چیزی برای ذخیره ارسال نشده است.');

    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'settings.update',
      entity: 'settings',
      detail: `بخش‌های تغییر‌یافته: ${changed.join(', ')}`,
      ip: ctx.ip,
    });

    const s = publicSettings();
    s.mustChangePassword = Boolean(getSetting('admin').mustChangePassword);
    s.seo = getSetting('seo');
    s.reviews = getSetting('reviews');
    const sms = smsSettings();
    s.sms = { ...sms, apiKey: sms.apiKey ? '••••••••' : '', hasApiKey: Boolean(sms.apiKey) };
    return { saved: changed, settings: s };
  });

  router.post('/api/admin/password', async (req, res, ctx) => {
    const session = requireAdmin(ctx);
    const body = await ctx.body();
    const current = asString(body.current, 300);
    const next = asString(body.next, 300);

    const admin = getSetting('admin');
    if (!checkAdminPassword(current, admin)) throw new HttpError(401, 'رمز فعلی نادرست است.');
    if (next.length < 8) throw new HttpError(422, 'رمز جدید باید حداقل ۸ کاراکتر باشد.');
    if (next.length > 200) throw new HttpError(422, 'رمز جدید بیش از حد بلند است.');
    if (next === current) throw new HttpError(422, 'رمز جدید با رمز فعلی یکسان است.');
    if (isWeakPassword(next)) {
      throw new HttpError(422, 'رمز انتخابی ضعیف است؛ ترکیبی از حرف و رقم به کار ببرید.');
    }

    setSetting('admin', { ...admin, passwordHash: hashPassword(next), mustChangePassword: false, updatedAt: isoNow() });

    // همهٔ نشست‌ها باطل و نشست فعلی نو می‌شود
    const db = getDB();
    db.prepare('DELETE FROM sessions').run();
    const { token } = createSession();
    setCookie(res, config.cookieName, token, {
      maxAge: config.sessionDays * 86400,
      secure: isSecureRequest(req),
    });

    logAudit({
      actor: session.name,
      role: session.role,
      action: 'password.change',
      entity: 'admin',
      detail: 'رمز پنل تغییر کرد و همهٔ نشست‌ها باطل شد',
      ip: ctx.ip,
    });

    return { changed: true, message: 'رمز عبور با موفقیت تغییر کرد.' };
  });

  /* ─── نظرات بیماران ───────────────────────────────────────────────── */
  router.get('/api/admin/reviews', (req, res, ctx) => {
    requireAdmin(ctx);
    const { status, q, limit, offset } = ctx.query;
    return listAdminReviews({
      status,
      q: q ? String(q).slice(0, 60) : undefined,
      limit,
      offset,
    });
  });

  router.patch('/api/admin/reviews/:id', async (req, res, ctx) => {
    const actor = requireAdmin(ctx, 'manageReviews');
    const id = Number(ctx.params.id);
    if (!Number.isInteger(id)) throw new HttpError(400, 'شناسهٔ نظر معتبر نیست.');

    const body = await ctx.body();
    if (body.status !== undefined && !['pending', 'approved', 'rejected'].includes(body.status)) {
      throw new HttpError(422, 'وضعیت نظر نامعتبر است.');
    }

    const updated = updateReview(id, { status: body.status, reply: body.reply });
    if (!updated) throw new HttpError(404, 'نظر پیدا نشد.');

    if (body.status !== undefined) {
      logAudit({
        actor: actor.name,
        role: actor.role,
        action: 'review.status',
        entity: 'review',
        entityId: id,
        detail: `وضعیت نظر: ${updated.status}`,
        ip: ctx.ip,
      });
    }
    if (body.reply !== undefined) {
      logAudit({
        actor: actor.name,
        role: actor.role,
        action: 'review.reply',
        entity: 'review',
        entityId: id,
        ip: ctx.ip,
      });
    }

    return { review: serializeReview(updated, { viewer: 'admin', settings: reviewsSettings() }) };
  });

  router.delete('/api/admin/reviews/:id', (req, res, ctx) => {
    const actor = requireAdmin(ctx, 'deleteRecords');
    const id = Number(ctx.params.id);
    if (!Number.isInteger(id)) throw new HttpError(400, 'شناسهٔ نظر معتبر نیست.');
    if (!deleteReview(id)) throw new HttpError(404, 'نظر پیدا نشد.');
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'review.delete',
      entity: 'review',
      entityId: id,
      ip: ctx.ip,
    });
    return { deleted: true };
  });

  /* ─── بیماران ─────────────────────────────────────────────────────── */
  router.get('/api/admin/patients', (req, res, ctx) => {
    requireAdmin(ctx);
    const q = ctx.query.q ? String(ctx.query.q).slice(0, 60) : '';
    const like = `%${q}%`;
    const whereSql = `WHERE p.first_name LIKE ? OR p.last_name LIKE ? OR p.mobile LIKE ?
             OR (p.first_name || ' ' || p.last_name) LIKE ? OR p.national_code LIKE ?`;
    const params = [like, like, like, like, like];
    const limit = clampInt(ctx.query.limit, 1, 200, 50);
    const offset = clampInt(ctx.query.offset, 0, 1e9, 0);
    const db = getDB();

    const total = db.prepare(`SELECT COUNT(*) AS c FROM patients p ${whereSql}`).get(...params).c;
    const rows = db
      .prepare(
        `SELECT p.*,
                (SELECT COUNT(*) FROM appointments a WHERE a.patient_id = p.id) AS visits,
                (SELECT MAX(appointment_date) FROM appointments a WHERE a.patient_id = p.id) AS last_date
           FROM patients p
          ${whereSql}
          ORDER BY last_date DESC, p.id DESC
          LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    return {
      total,
      limit,
      offset,
      hasMore: offset + rows.length < total,
      patients: rows.map((p) => ({
        id: p.id,
        firstName: p.first_name,
        lastName: p.last_name,
        fullName: `${p.first_name} ${p.last_name}`.trim(),
        mobile: p.mobile,
        nationalCode: p.national_code || '',
        visits: p.visits,
        lastDate: p.last_date,
        lastDateLabel: p.last_date ? dayLabel(p.last_date) : null,
      })),
    };
  });

  /* ─── پیامک: تست و تاریخچه ─────────────────────────────────────────── */
  router.get('/api/admin/sms/log', (req, res, ctx) => {
    requireAdmin(ctx);
    const rows = getDB().prepare('SELECT * FROM sms_log ORDER BY id DESC LIMIT 40').all();
    return {
      log: rows.map((r) => ({
        id: r.id,
        phone: r.phone,
        text: r.text,
        purpose: r.purpose,
        provider: r.provider,
        status: r.status,
        error: r.error,
        createdAt: r.created_at,
      })),
    };
  });

  router.post('/api/admin/sms/test', async (req, res, ctx) => {
    requireAdmin(ctx);
    const body = await ctx.body();
    const to = normalizeDigits(body.to).replace(/\D/g, '');
    if (!/^09\d{9}$/.test(to)) throw new HttpError(422, 'شمارهٔ گیرنده باید ۱۱ رقم و با ۰۹ شروع شود.');

    const cfg = smsSettings();
    const text =
      cleanMultiline(body.text, 300) ||
      `پیام آزمایشی سامانهٔ نوبت‌دهی مطب — ${new Date().toLocaleString('fa-IR')}`;

    const result = await sendSms({ to, text, purpose: 'test' });
    return { result, provider: cfg.provider, enabled: Boolean(cfg.enabled) };
  });

  /* ─── خروجی CSV ───────────────────────────────────────────────────── */
  router.get('/api/admin/export.csv', (req, res, ctx) => {
    requireAdmin(ctx);
    const { from, to, status } = ctx.query;
    const { items } = listAppointments({
      from: parseISODate(from) ? from : undefined,
      to: parseISODate(to) ? to : undefined,
      status,
      limit: 500,
    });

    // جلوگیری از CSV/Formula Injection: اگر سلول با = + - @ شروع شود،
    // اکسل آن را فرمول اجرا می‌کند؛ با یک آپاستروف بی‌اثر می‌شود.
    const esc = (v) => {
      const raw = String(v ?? '');
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const header = ['کد پیگیری', 'تاریخ', 'روز', 'ساعت', 'نام بیمار', 'موبایل', 'کد ملی', 'نوع ویزیت', 'وضعیت', 'منبع', 'یادداشت'];
    const lines = [header.map(esc).join(',')];
    for (const a of items) {
      lines.push(
        [a.trackingCode, a.jalaliLabel, a.weekdayLabel, a.time, a.patient.fullName, a.patient.mobile, a.patient.nationalCode, a.visitTypeLabel, a.statusLabel, a.source === 'online' ? 'آنلاین' : 'دستی', a.note]
          .map(esc)
          .join(',')
      );
    }

    const csv = `\uFEFF${lines.join('\r\n')}`;
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="appointments-${ctx.now.iso}.csv"`,
      'Content-Length': Buffer.byteLength(csv),
    });
    res.end(csv);
    return undefined;
  });
}
