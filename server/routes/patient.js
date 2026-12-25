/** API حساب بیمار: ورود با کد پیامکی، پروفایل، نوبت‌های من، اعضای خانواده و پیوست‌ها */
import { getSetting, getDB, isoNow } from '../db.js';
import { config } from '../config.js';
import { HttpError, setCookie, clearCookie, isSecureRequest, readRawBody } from '../lib/http.js';
import { rateLimit } from '../lib/ratelimit.js';
import { sendSms, buildMessage, smsEnabled } from '../lib/sms.js';
import { appointmentTokens } from '../lib/tokens.js';
import { familyMembers, addFamilyLink, removeFamilyLink, attachmentsFor } from '../lib/family.js';
import { saveUpload, deleteUpload, safeDecode, MAX_UPLOAD_BYTES } from '../lib/uploads.js';
import { imgOrFileServe } from '../lib/serve-file.js';
import {
  isValidPhone,
  normalizePhone,
  issueOtp,
  verifyOtp,
  secondsSinceLastOtp,
  upsertPatient,
  findPatientByMobile,
  createPatientSession,
  getPatientBySession,
  destroyPatientSession,
  cleanupPatientSessions,
  serializePatient,
  PATIENT_COOKIE,
  PATIENT_SESSION_DAYS,
} from '../lib/patients.js';
import { appointmentsForPatient } from '../lib/appointments.js';
import { isValidName, cleanText, asString } from '../lib/validate.js';

const OTP_REASONS = {
  no_code: 'کدی برای این شماره ثبت نشده است؛ دوباره درخواست کنید.',
  expired: 'اعتبار کد تمام شده است؛ کد جدید بگیرید.',
  too_many: 'تعداد تلاش‌های ناموفق زیاد بود؛ کد جدید بگیرید.',
  wrong: 'کد وارد شده درست نیست.',
};

function requirePatient(ctx) {
  const patient = getPatientBySession(ctx.cookies[PATIENT_COOKIE]);
  if (!patient) throw new HttpError(401, 'برای این بخش باید با شمارهٔ موبایل وارد شوید.');
  return patient;
}

/** لینک‌های آمادهٔ هر نوبت (تقویم و فرم پیش از ویزیت) برای صفحهٔ «نوبت‌های من» */
function appointmentLinks(trackingCode) {
  if (!trackingCode) return null;
  const tokens = appointmentTokens(trackingCode);
  return {
    calendarIcs: `/api/appointments/${trackingCode}/calendar.ics?t=${tokens.calendar}`,
    intake: `/api/appointments/${trackingCode}/intake?t=${tokens.intake}`,
  };
}

export function registerPatientRoutes(router) {
  /** درخواست کد ورود */
  router.post('/api/patient/request-code', async (req, res, ctx) => {
    const ipLimit = rateLimit(`otp-ip:${ctx.ip}`, config.otp.ipMax, config.otp.ipWindowMs);
    if (!ipLimit.allowed) {
      throw new HttpError(429, 'تعداد درخواست‌های کد زیاد بوده است. حدوداً یک ساعت دیگر تلاش کنید.');
    }

    const body = await ctx.body();
    const mobile = normalizePhone(body.mobile);
    if (!isValidPhone(mobile)) {
      throw new HttpError(422, 'شمارهٔ موبایل معتبر نیست.', { mobile: 'شمارهٔ موبایل باید با ۰۹ شروع شود و ۱۱ رقم باشد.' });
    }

    const phoneLimit = rateLimit(`otp-phone:${mobile}`, config.otp.phoneMax, config.otp.phoneWindowMs);
    if (!phoneLimit.allowed) {
      throw new HttpError(429, 'برای این شماره چند کد ارسال شده است؛ کمی بعد تلاش کنید.');
    }

    if (secondsSinceLastOtp(mobile) < config.otp.resendSeconds) {
      throw new HttpError(429, 'کد قبلی هنوز معتبر است. حدود یک دقیقه صبر کنید.');
    }

    const realSmsEnabled = smsEnabled();
    if (config.isProduction && !realSmsEnabled) {
      throw new HttpError(503, 'ورود با پیامک موقتاً در دسترس نیست. لطفاً با مطب تماس بگیرید.');
    }

    const { code, ttl, resendAfter } = issueOtp(mobile);
    const clinic = getSetting('clinic');

    const text = buildMessage('otp', { doctor: clinic.doctorName, code });
    const sent = await sendSms({ to: mobile, text, purpose: 'otp' });

    if (config.isProduction && !sent.ok) {
      throw new HttpError(503, 'ارسال پیامک انجام نشد. لطفاً کمی بعد دوباره تلاش کنید یا با مطب تماس بگیرید.');
    }

    const payload = { sent: true, ttl, resendAfter, smsSent: sent.ok && !sent.dev };
    if (config.exposeTestOtp && !realSmsEnabled) payload.devCode = code;

    return payload;
  });

  /** بررسی کد و ورود */
  router.post('/api/patient/verify-code', async (req, res, ctx) => {
    const limit = rateLimit(`otp-verify:${ctx.ip}`, config.otp.verifyMax, config.otp.phoneWindowMs);
    if (!limit.allowed) throw new HttpError(429, 'تلاش‌های زیاد؛ کمی بعد دوباره امتحان کنید.');

    const body = await ctx.body();
    const mobile = normalizePhone(body.mobile);
    const code = asString(body.code, 12).replace(/\D/g, '');

    if (!isValidPhone(mobile)) throw new HttpError(422, 'شمارهٔ موبایل معتبر نیست.');
    if (code.length < 4) throw new HttpError(422, 'کد ورود را کامل وارد کنید.');

    const result = verifyOtp(mobile, code);
    if (!result.ok) {
      throw new HttpError(
        422,
        OTP_REASONS[result.reason] || 'کد وارد شده درست نیست.',
        result.attemptsLeft !== undefined ? { code: `کد درست نیست. ${result.attemptsLeft} تلاش باقی مانده است.` } : undefined
      );
    }

    const firstName = cleanText(body.firstName, 40);
    const lastName = cleanText(body.lastName, 40);
    const ageRaw = Number(body.age);
    const age = Number.isInteger(ageRaw) && ageRaw >= 1 && ageRaw <= 110 ? ageRaw : null;

    if (firstName && !isValidName(firstName)) {
      throw new HttpError(422, 'نام معتبر نیست.', { firstName: 'نام را فارسی و کامل وارد کنید.' });
    }

    const existed = Boolean(findPatientByMobile(mobile));
    const patient = upsertPatient({ mobile, firstName, lastName, age });

    cleanupPatientSessions();
    const { token } = createPatientSession(patient.id);
    setCookie(res, PATIENT_COOKIE, token, {
      maxAge: PATIENT_SESSION_DAYS * 86400,
      secure: isSecureRequest(req),
    });

    return { patient: serializePatient(patient), isNew: !existed };
  });

  /** پروفایل من */
  router.get('/api/patient/me', (req, res, ctx) => {
    const patient = getPatientBySession(ctx.cookies[PATIENT_COOKIE]);
    return { patient: patient ? serializePatient(patient) : null };
  });

  /** خروج */
  router.post('/api/patient/logout', (req, res, ctx) => {
    destroyPatientSession(ctx.cookies[PATIENT_COOKIE]);
    clearCookie(res, PATIENT_COOKIE);
    return { patient: null };
  });

  /** ویرایش پروفایل */
  router.patch('/api/patient/profile', async (req, res, ctx) => {
    const patient = requirePatient(ctx);
    const body = await ctx.body();

    const firstName = cleanText(body.firstName, 40);
    const lastName = cleanText(body.lastName, 40);
    const ageRaw = Number(body.age);
    const age = Number.isInteger(ageRaw) && ageRaw >= 1 && ageRaw <= 110 ? ageRaw : null;

    if (!isValidName(firstName)) {
      throw new HttpError(422, 'نام را کامل و فارسی وارد کنید.', { firstName: 'نام را فارسی و کامل وارد کنید.' });
    }
    if (lastName && !isValidName(lastName)) {
      throw new HttpError(422, 'نام خانوادگی معتبر نیست.', { lastName: 'نام خانوادگی معتبر نیست.' });
    }

    const updated = upsertPatient({
      mobile: patient.mobile,
      firstName,
      lastName,
      age,
    });

    return { patient: serializePatient(updated) };
  });

  /** نوبت‌های من */
  router.get('/api/patient/appointments', (req, res, ctx) => {
    const patient = requirePatient(ctx);
    const appointments = appointmentsForPatient(patient).map((a) => ({
      ...a,
      links: a.status === 'cancelled' || a.status === 'done' ? null : appointmentLinks(a.trackingCode),
      canReschedule:
        Boolean(a.trackingCode) &&
        getSetting('booking').allowReschedule !== false &&
        ['pending', 'confirmed'].includes(a.status) &&
        a.date >= ctx.now.iso,
    }));
    return { appointments };
  });

  /* ─── اعضای خانواده ──────────────────────────────────────────────────── */

  router.get('/api/patient/family', (req, res, ctx) => {
    const patient = requirePatient(ctx);
    return { members: familyMembers(patient.id) };
  });

  router.post('/api/patient/family', async (req, res, ctx) => {
    const patient = requirePatient(ctx);
    const body = await ctx.body();
    const firstName = cleanText(body.firstName, 40);
    const lastName = cleanText(body.lastName, 40);
    const mobile = normalizePhone(body.mobile);
    const relation = cleanText(body.relation, 30);
    const ageRaw = Number(body.age);
    const age = Number.isInteger(ageRaw) && ageRaw >= 1 && ageRaw <= 110 ? ageRaw : null;

    if (!isValidName(firstName)) {
      throw new HttpError(422, 'نام عضو خانواده را وارد کنید.', { firstName: 'نام را فارسی و کامل وارد کنید.' });
    }
    if (!isValidPhone(mobile)) {
      throw new HttpError(422, 'شمارهٔ موبایل عضو خانواده معتبر نیست.', { mobile: 'شمارهٔ موبایل ۱۱ رقمی با ۰۹ وارد کنید.' });
    }
    if (normalizePhone(mobile) === normalizePhone(patient.mobile)) {
      throw new HttpError(422, 'این شماره متعلق به خودتان است؛ شمارهٔ دیگری وارد کنید.', {
        mobile: 'شمارهٔ عضو خانواده باید متفاوت باشد.',
      });
    }

    const member = upsertPatient({ mobile, firstName, lastName, age });
    addFamilyLink(patient.id, member.id, relation);
    return { members: familyMembers(patient.id) };
  });

  router.delete('/api/patient/family/:id', (req, res, ctx) => {
    const patient = requirePatient(ctx);
    removeFamilyLink(patient.id, Number(ctx.params.id) || 0);
    return { members: familyMembers(patient.id) };
  });

  /* ─── پیوست‌های پرونده ───────────────────────────────────────────────── */

  router.get('/api/patient/attachments', (req, res, ctx) => {
    const patient = requirePatient(ctx);
    const ids = [patient.id, ...familyMembers(patient.id).map((m) => m.id)];
    return { attachments: attachmentsFor(ids), maxBytes: MAX_UPLOAD_BYTES };
  });

  router.post('/api/patient/attachments', async (req, res, ctx) => {
    const patient = requirePatient(ctx);
    const limit = rateLimit(`upload:${ctx.ip}`, 20, 60 * 60 * 1000);
    if (!limit.allowed) throw new HttpError(429, 'تعداد فایل‌های ارسالی زیاد بوده است؛ کمی بعد تلاش کنید.');

    const buffer = await readRawBody(req, MAX_UPLOAD_BYTES);
    const saved = saveUpload(buffer);
    if (!saved.ok) throw new HttpError(422, saved.error);

    const title = cleanText(ctx.query.title, 120) || 'مدرک ارسالی بیمار';
    const appointmentId = Number(ctx.query.appointmentId) || null;
    const result = getDB()
      .prepare(
        `INSERT INTO attachments (patient_id, appointment_id, kind, title, filename, original_name, mime, size, consent, published, created_at)
         VALUES (?, ?, 'document', ?, ?, ?, ?, ?, 0, 0, ?)`
      )
      .run(
        patient.id,
        appointmentId,
        title,
        saved.filename,
        cleanText(safeDecode(ctx.query.name), 120),
        saved.mime,
        saved.size,
        isoNow()
      );

    return { id: Number(result.lastInsertRowid), attachments: attachmentsFor([patient.id]) };
  });

  router.get('/api/patient/attachments/:id/file', (req, res, ctx) => {
    const patient = requirePatient(ctx);
    const ids = [patient.id, ...familyMembers(patient.id).map((m) => m.id)];
    const row = getDB().prepare('SELECT * FROM attachments WHERE id = ?').get(Number(ctx.params.id) || 0);
    if (!row || !ids.includes(row.patient_id)) throw new HttpError(404, 'فایل پیدا نشد.');
    return imgOrFileServe(res, row);
  });

  router.delete('/api/patient/attachments/:id', (req, res, ctx) => {
    const patient = requirePatient(ctx);
    const id = Number(ctx.params.id) || 0;
    const row = getDB().prepare('SELECT * FROM attachments WHERE id = ?').get(id);
    if (!row || row.patient_id !== patient.id) throw new HttpError(404, 'فایل پیدا نشد.');
    deleteUpload(row.filename);
    getDB().prepare('DELETE FROM attachments WHERE id = ?').run(id);
    return { deleted: true, attachments: attachmentsFor([patient.id]) };
  });
}
