/**
 * حساب بیمار: ورود با شمارهٔ موبایل + کد یک‌بارمصرف (OTP) و نشست بلندمدت.
 * کدها هش‌شده ذخیره می‌شوند و پس از ۲ دقیقه یا ۵ تلاش ناموفق باطل می‌شوند.
 */
import crypto from 'node:crypto';
import { getDB, getOtpSecret, isoNow } from '../db.js';
import { config } from '../config.js';
import { makeToken } from './password.js';
import { normalizeDigits } from './validate.js';

const OTP_MAX_ATTEMPTS = 5;
const OTP_TTL_MS = () => config.otp.ttlSeconds * 1000;

/** توکن نشست فقط به‌صورت هش ذخیره می‌شود؛ لو رفتن دیتابیس/بکاپ به دزدی نشست نمی‌رسد */
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const OTP_RESEND_MS = () => config.otp.resendSeconds * 1000;
const SESSION_DAYS = 30;

export function normalizePhone(input) {
  let digits = normalizeDigits(input).replace(/[^\d]/g, '');
  if (digits.startsWith('0098')) digits = `0${digits.slice(4)}`;
  else if (digits.startsWith('98') && digits.length === 12) digits = `0${digits.slice(2)}`;
  return digits;
}

export function isValidPhone(input) {
  return /^09\d{9}$/.test(normalizePhone(input));
}

// بازیابی نوبت فقط با تطابق کامل انجام می‌شود؛ پیشوند/پسوند یا چسباندن
// دو شماره ممکن است نوبت شخص دیگر را افشا یا تغییر دهد.
export function mobileIdentityMatches(stored, supplied) {
  const expected = normalizePhone(stored);
  const actual = normalizePhone(supplied);
  return isValidPhone(expected) && isValidPhone(actual) && expected === actual;
}

function hashCode(phone, code) {
  // کلید از getOtpSecret می‌آید: اگر تنظیمات خالی باشد، خودش می‌سازد و ذخیره می‌کند
  return crypto.createHash('sha256').update(`${phone}|${code}|${getOtpSecret()}`).digest('hex');
}

function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a), 'hex');
  const bb = Buffer.from(String(b), 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export function findPatientByMobile(mobile) {
  const phone = normalizePhone(mobile);
  return getDB()
    .prepare('SELECT * FROM patients WHERE mobile = ? ORDER BY id LIMIT 1')
    .get(phone);
}

export function getPatientById(id) {
  return getDB().prepare('SELECT * FROM patients WHERE id = ?').get(Number(id));
}

/** ساخت یا به‌روزرسانی پروندهٔ بیمار (بر اساس موبایل) */
export function upsertPatient({ mobile, firstName, lastName, age, nationalCode }) {
  const phone = normalizePhone(mobile);
  const db = getDB();
  const now = isoNow();
  const existing = findPatientByMobile(phone);

  const safeFirst = String(firstName || '').trim() || 'بیمار';
  const safeLast = String(lastName || '').trim();
  const safeAge = Number.isInteger(Number(age)) && Number(age) >= 1 && Number(age) <= 110 ? Number(age) : null;

  if (existing) {
    const nextFirst = String(firstName || '').trim() || existing.first_name;
    const nextLast = String(lastName || '').trim() || existing.last_name;
    const nextAge = safeAge ?? existing.age ?? null;
    db.prepare('UPDATE patients SET first_name = ?, last_name = ?, age = ?, updated_at = ? WHERE id = ?').run(
      nextFirst,
      nextLast,
      nextAge,
      now,
      existing.id
    );
    if (nationalCode && !existing.national_code && !findPatientByNationalCode(nationalCode)) {
      db.prepare('UPDATE patients SET national_code = ? WHERE id = ?').run(String(nationalCode), existing.id);
    }
    return getPatientById(existing.id);
  }

  const res = db
    .prepare(
      `INSERT INTO patients (first_name, last_name, mobile, national_code, age, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '', ?, ?)`
    )
    .run(
      safeFirst,
      safeLast,
      phone,
      nationalCode && !findPatientByNationalCode(nationalCode) ? String(nationalCode) : null,
      safeAge,
      now,
      now
    );
  return getPatientById(Number(res.lastInsertRowid));
}

function findPatientByNationalCode(code) {
  return getDB().prepare('SELECT id FROM patients WHERE national_code = ?').get(String(code));
}

/* ─── کد یک‌بارمصرف ────────────────────────────────────────────────────── */

/** آخرین کد ارسال‌شده برای این شماره (برای محدودیت ارسال مجدد) */
export function lastOtpAt(phone) {
  const row = getDB()
    .prepare('SELECT created_at FROM otp_codes WHERE phone = ? ORDER BY id DESC LIMIT 1')
    .get(normalizePhone(phone));
  return row ? row.created_at : null;
}

export function secondsSinceLastOtp(phone) {
  const last = lastOtpAt(phone);
  if (!last) return Infinity;
  return (Date.now() - new Date(last).getTime()) / 1000;
}

/** صدور کد جدید؛ کدهای قبلی همان شماره باطل می‌شوند */
export function issueOtp(phone) {
  const db = getDB();
  const cleanPhone = normalizePhone(phone);
  const code = String(crypto.randomInt(100000, 1000000));
  const now = new Date();
  const expires = new Date(now.getTime() + OTP_TTL_MS());

  db.prepare('UPDATE otp_codes SET consumed_at = ? WHERE phone = ? AND consumed_at IS NULL').run(
    now.toISOString(),
    cleanPhone
  );
  db.prepare(
    `INSERT INTO otp_codes (phone, code_hash, purpose, attempts, created_at, expires_at)
     VALUES (?, ?, 'login', 0, ?, ?)`
  ).run(cleanPhone, hashCode(cleanPhone, code), now.toISOString(), expires.toISOString());

  return {
    code,
    expiresAt: expires.toISOString(),
    ttl: Math.floor(OTP_TTL_MS() / 1000),
    resendAfter: Math.floor(OTP_RESEND_MS() / 1000),
  };
}

/**
 * بررسی کد. در صورت درستی، کد مصرف می‌شود.
 * @returns {{ok:boolean, reason?:string, attemptsLeft?:number}}
 */
export function verifyOtp(phone, code) {
  const db = getDB();
  const cleanPhone = normalizePhone(phone);
  const row = db
    .prepare(
      `SELECT * FROM otp_codes
        WHERE phone = ? AND consumed_at IS NULL
        ORDER BY id DESC LIMIT 1`
    )
    .get(cleanPhone);

  if (!row) return { ok: false, reason: 'no_code' };
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ?').run(isoNow(), row.id);
    return { ok: false, reason: 'expired' };
  }
  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    db.prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ?').run(isoNow(), row.id);
    return { ok: false, reason: 'too_many' };
  }

  const expected = row.code_hash;
  const actual = hashCode(cleanPhone, String(code || '').trim());
  if (!safeEqualHex(expected, actual)) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return { ok: false, reason: 'wrong', attemptsLeft: Math.max(0, OTP_MAX_ATTEMPTS - (row.attempts + 1)) };
  }

  db.prepare('UPDATE otp_codes SET consumed_at = ? WHERE id = ?').run(isoNow(), row.id);
  return { ok: true };
}

/* ─── نشست بیمار ───────────────────────────────────────────────────────── */

export function createPatientSession(patientId) {
  const token = makeToken();
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400 * 1000);
  getDB()
    .prepare('INSERT INTO patient_sessions (token, patient_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(hashToken(token), Number(patientId), now.toISOString(), expires.toISOString());
  return { token, expires };
}

export function getPatientBySession(token) {
  if (!token) return null;
  const row = getDB()
    .prepare(
      `SELECT p.*, s.token AS session_token, s.expires_at AS session_expires
         FROM patient_sessions s JOIN patients p ON p.id = s.patient_id
        WHERE s.token = ?`
    )
    .get(hashToken(token));
  if (!row) return null;
  if (new Date(row.session_expires).getTime() < Date.now()) {
    destroyPatientSession(token);
    return null;
  }
  return row;
}

export function destroyPatientSession(token) {
  if (!token) return;
  getDB().prepare('DELETE FROM patient_sessions WHERE token = ?').run(hashToken(token));
}

export function cleanupPatientSessions() {
  getDB().prepare('DELETE FROM patient_sessions WHERE expires_at < ?').run(isoNow());
}

/** حذف کدهای ورود منقضی‌شده (بیش از یک روز از انقضایشان گذشته) */
export function cleanupOtpCodes() {
  const cutoff = new Date(Date.now() - 86400 * 1000).toISOString();
  getDB().prepare('DELETE FROM otp_codes WHERE expires_at < ?').run(cutoff);
}

/** شکل عمومی پروفایل برای فرانت‌اند */
export function serializePatient(patient) {
  if (!patient) return null;
  const fullName = `${patient.first_name || ''} ${patient.last_name || ''}`.trim();
  return {
    id: patient.id,
    firstName: patient.first_name || '',
    lastName: patient.last_name || '',
    fullName: fullName || 'بیمار',
    mobile: patient.mobile,
    age: patient.age ?? null,
    nationalCode: patient.national_code || '',
    profileComplete: Boolean(patient.first_name && patient.first_name !== 'بیمار'),
  };
}

export const PATIENT_COOKIE = 'clinic_patient';
export const PATIENT_SESSION_DAYS = SESSION_DAYS;
