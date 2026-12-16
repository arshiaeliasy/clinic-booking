/**
 * کاربران پنل: پزشک (دسترسی کامل) و منشی (دسترسی محدود).
 *
 * ورود اصلی مطب با «رمز پنل» (settings.admin) همچنان کار می‌کند و نقش «پزشک/مدیر» دارد؛
 * این حساب‌ها برای وقتی است که منشی هم باید وارد شود و نباید تنظیمات را تغییر دهد.
 */
import { getDB, isoNow } from '../db.js';
import { hashPassword, verifyPassword } from './password.js';
import { cleanText, normalizeName } from './validate.js';

export const ROLE_LABELS = {
  doctor: 'پزشک — دسترسی کامل',
  nurse: 'منشی — دسترسی محدود',
};

/** اختیارات هر نقش */
export function permissionsFor(role) {
  const doctor = role === 'doctor';
  return {
    role: doctor ? 'doctor' : 'nurse',
    manageSettings: doctor,
    manageStaff: doctor,
    seeFinance: doctor,
    seeAudit: true,
    deleteRecords: doctor,
    runBackup: doctor,
    manageAppointments: true,
    managePatients: true,
    manageReviews: true,
    manageClosures: true,
    manageWaitlist: true,
    seeReports: true,
  };
}

export function normalizeUsername(input) {
  return String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 32);
}

export function listStaff() {
  return getDB()
    .prepare('SELECT id, username, display_name, role, active, last_login_at, created_at, totp_secret FROM staff ORDER BY id')
    .all()
    .map((s) => ({
      id: s.id,
      username: s.username,
      displayName: s.display_name || s.username,
      role: s.role,
      roleLabel: ROLE_LABELS[s.role] || s.role,
      active: Boolean(s.active),
      twoFactorEnabled: Boolean(s.totp_secret),
      lastLoginAt: s.last_login_at,
      createdAt: s.created_at,
    }));
}

export function getStaff(id) {
  return getDB().prepare('SELECT * FROM staff WHERE id = ?').get(Number(id)) || null;
}

export function findStaffByUsername(username) {
  const name = normalizeUsername(username);
  if (!name) return null;
  return getDB().prepare('SELECT * FROM staff WHERE username = ?').get(name) || null;
}

export function createStaff({ username, displayName, role, password, totpSecret = '' }) {
  const name = normalizeUsername(username);
  if (!name) return { ok: false, error: 'نام کاربری باید با حروف انگلیسی باشد.' };
  if (findStaffByUsername(name)) return { ok: false, error: 'این نام کاربری قبلاً ثبت شده است.' };

  const res = getDB()
    .prepare(
      `INSERT INTO staff (username, display_name, role, password_hash, totp_secret, active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`
    )
    .run(
      name,
      normalizeName(displayName).slice(0, 60) || name,
      role === 'doctor' ? 'doctor' : 'nurse',
      hashPassword(password),
      cleanText(totpSecret, 64),
      isoNow()
    );
  return { ok: true, staff: getStaff(Number(res.lastInsertRowid)) };
}

export function updateStaff(id, patch = {}) {
  const staff = getStaff(id);
  if (!staff) return null;
  const next = {
    display_name: patch.displayName !== undefined ? normalizeName(patch.displayName).slice(0, 60) : staff.display_name,
    role: patch.role === 'doctor' ? 'doctor' : patch.role === 'nurse' ? 'nurse' : staff.role,
    active: patch.active === undefined ? staff.active : patch.active ? 1 : 0,
    password_hash: patch.password ? hashPassword(patch.password) : staff.password_hash,
    totp_secret: patch.totpSecret !== undefined ? cleanText(patch.totpSecret, 64) : staff.totp_secret,
  };
  getDB()
    .prepare(
      'UPDATE staff SET display_name = ?, role = ?, active = ?, password_hash = ?, totp_secret = ? WHERE id = ?'
    )
    .run(next.display_name, next.role, next.active, next.password_hash, next.totp_secret, staff.id);
  return getStaff(staff.id);
}

export function deleteStaff(id) {
  return getDB().prepare('DELETE FROM staff WHERE id = ?').run(Number(id)).changes > 0;
}

export function markStaffLogin(id) {
  getDB().prepare('UPDATE staff SET last_login_at = ? WHERE id = ?').run(isoNow(), Number(id));
}

/** ثبت بازهٔ زمانیِ کد دومرحله‌ایِ مصرف‌شده تا همان کد دوباره پذیرفته نشود */
export function markTotpStep(id, step) {
  getDB()
    .prepare('UPDATE staff SET totp_last_step = ? WHERE id = ?')
    .run(Number(step) || 0, Number(id));
}

/**
 * هشِ ساختگی برای یکسان‌سازی زمان پاسخ.
 * اگر نام کاربری وجود نداشته باشد هم scrypt اجرا می‌شود تا از اختلاف زمانِ
 * پاسخ نتوان فهمید کدام نام کاربری در سیستم هست (شمارش کاربر).
 */
const DUMMY_HASH = hashPassword('timing-equalizer-not-a-real-password');

/** بررسی نام کاربری و رمز منشی/پزشک */
export function verifyStaffCredentials(username, password) {
  const staff = findStaffByUsername(username);
  const usable = Boolean(staff && staff.active);
  const ok = verifyPassword(String(password || ''), usable ? staff.password_hash : DUMMY_HASH);
  if (!usable || !ok) return null;
  return staff;
}
