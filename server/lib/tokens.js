/**
 * توکن‌های امضاشده (HMAC-SHA256) برای لینک‌های داخل پیامک:
 * تأیید حضور، لغو نوبت، فرم پیش از ویزیت و گرفتن نوبت از لیست انتظار.
 *
 * این توکن‌ها بدون ذخیره‌سازی در دیتابیس معتبرند و با کلید مخفی همان نصب
 * (settings.security.otpSecret) امضا می‌شوند؛ پس حدس‌زدنی نیستند و خودشان تاریخ انقضا دارند.
 */
import crypto from 'node:crypto';
import { getOtpSecret } from '../db.js';

function secret() {
  // بدون هیچ رازِ پیش‌فرضِ داخل سورس: اگر تنظیمات خالی باشد، getOtpSecret می‌سازد
  return getOtpSecret();
}

/**
 * @param {object} payload داده‌ای که در توکن قرار می‌گیرد (مثلاً { code, act })
 * @param {{ttlSeconds?:number}} [opts]
 */
export function signToken(payload, { ttlSeconds = 7 * 86400 } = {}) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + Math.max(60, Number(ttlSeconds) || 60) };
  const data = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

/** @returns {object|null} payload در صورت معتبر بودن، وگرنه null */
export function verifyToken(token) {
  const [data, sig] = String(token || '').split('.');
  if (!data || !sig) return null;

  const expected = crypto.createHmac('sha256', secret()).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const body = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!body || typeof body !== 'object') return null;
    if (!body.exp || body.exp < Math.floor(Date.now() / 1000)) return null;
    return body;
  } catch {
    return null;
  }
}

/** توکن مخصوص یک نوبت و یک کار مشخص */
export function appointmentToken(code, act, { ttlSeconds = 7 * 86400 } = {}) {
  return signToken({ code: String(code).toUpperCase(), act }, { ttlSeconds });
}

export function checkAppointmentToken(code, act, token) {
  const body = verifyToken(token);
  if (!body) return false;
  return body.act === act && String(body.code).toUpperCase() === String(code).toUpperCase();
}

/** همهٔ توکن‌های یک نوبت (تأیید، لغو، فرم پیش از ویزیت، تقویم) */
export function appointmentTokens(code) {
  const upper = String(code).toUpperCase();
  return {
    confirm: appointmentToken(upper, 'confirm'),
    cancel: appointmentToken(upper, 'cancel'),
    intake: appointmentToken(upper, 'intake'),
    calendar: appointmentToken(upper, 'calendar'),
  };
}
