import crypto from 'node:crypto';
import { getDB } from '../db.js';
import { config } from '../config.js';
import { makeToken, verifyPassword } from './password.js';

/* ─── محدودکنندهٔ تلاش ورود (در حافظه) ─────────────────────────────────── */
const attempts = new Map(); // ip -> { count, firstAt, lockedUntil }
const MAX_ATTEMPTS = 6;
const WINDOW_MS = 10 * 60 * 1000;
const LOCK_MS = 10 * 60 * 1000;
/** سقف سختِ تعداد IPهای ردیابی‌شده — تا حافظه با انبوه IP پر نشود */
const MAX_TRACKED_IPS = 5000;

export function loginAllowed(ip) {
  const rec = attempts.get(ip);
  if (!rec) return { allowed: true };
  if (rec.lockedUntil && rec.lockedUntil > Date.now()) {
    return { allowed: false, retryAfterMs: rec.lockedUntil - Date.now() };
  }
  if (!rec.lockedUntil && Date.now() - rec.firstAt > WINDOW_MS) {
    attempts.delete(ip);
    return { allowed: true };
  }
  return { allowed: true };
}

export function recordFailure(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now - rec.firstAt > WINDOW_MS) {
    attempts.set(ip, { count: 1, firstAt: now, lockedUntil: 0 });
    return;
  }
  rec.count += 1;
  if (rec.count >= MAX_ATTEMPTS) rec.lockedUntil = now + LOCK_MS;
}

export function clearFailures(ip) {
  attempts.delete(ip);
}

/**
 * هرس رکوردهای کهنه و محدودکردن اندازهٔ جدول.
 *
 * بدون این، کسی با IPهای فراوان می‌توانست این Map را بی‌نهایت بزرگ کند
 * (حملهٔ پرکردن حافظه) — چون کلید ورودی کاربر است و سقفی نداشت.
 */
export function sweepLoginAttempts(now = Date.now()) {
  for (const [ip, rec] of attempts) {
    const unlocked = !rec.lockedUntil || rec.lockedUntil <= now;
    if (unlocked && now - rec.firstAt > WINDOW_MS) attempts.delete(ip);
  }
  if (attempts.size > MAX_TRACKED_IPS) {
    const oldest = [...attempts.entries()].sort((a, b) => a[1].firstAt - b[1].firstAt);
    for (const [ip] of oldest.slice(0, attempts.size - MAX_TRACKED_IPS)) attempts.delete(ip);
  }
}

/** فقط برای تست‌ها */
export function loginAttemptsCount() {
  return attempts.size;
}

/* ─── نشست‌ها ───────────────────────────────────────────────────────────── */
/** توکن نشست فقط به‌صورت هش ذخیره می‌شود؛ لو رفتن دیتابیس/بکاپ به دزدی نشست نمی‌رسد */
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/**
 * @param {{staffId?:number|null, label?:string}} [opts]
 *   staffId برای حساب‌های منشی/پزشک؛ خالی یعنی ورود با رمز اصلی مطب.
 */
export function createSession({ staffId = null, label = '' } = {}) {
  const token = makeToken();
  const now = new Date();
  const expires = new Date(now.getTime() + config.sessionDays * 86400 * 1000);
  getDB()
    .prepare(
      'INSERT INTO sessions (token, staff_id, label, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run(hashToken(token), staffId, String(label || '').slice(0, 60), now.toISOString(), expires.toISOString());
  return { token, expires };
}

export function getSession(token) {
  if (!token) return null;
  const row = getDB().prepare('SELECT * FROM sessions WHERE token = ?').get(hashToken(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    deleteSession(token);
    return null;
  }
  row.token = String(token); // سازگاری با کدهایی که توکن نشست را برمی‌گردانند
  return row;
}

export function deleteSession(token) {
  if (!token) return;
  getDB().prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(token));
}

export function cleanupSessions() {
  getDB()
    .prepare('DELETE FROM sessions WHERE expires_at < ?')
    .run(new Date().toISOString());
}

/* ─── اعتبارسنجی رمز ───────────────────────────────────────────────────── */
export function checkAdminPassword(password, adminSettings) {
  return verifyPassword(password, adminSettings?.passwordHash);
}
