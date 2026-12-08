import { getDB } from '../db.js';
import { config } from '../config.js';
import { makeToken, verifyPassword } from './password.js';

/* ─── محدودکنندهٔ تلاش ورود (در حافظه) ─────────────────────────────────── */
const attempts = new Map(); // ip -> { count, firstAt, lockedUntil }
const MAX_ATTEMPTS = 6;
const WINDOW_MS = 10 * 60 * 1000;
const LOCK_MS = 10 * 60 * 1000;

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

/* ─── نشست‌ها ───────────────────────────────────────────────────────────── */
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
    .run(token, staffId, String(label || '').slice(0, 60), now.toISOString(), expires.toISOString());
  return { token, expires };
}

export function getSession(token) {
  if (!token) return null;
  const row = getDB().prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    deleteSession(token);
    return null;
  }
  return row;
}

export function deleteSession(token) {
  if (!token) return;
  getDB().prepare('DELETE FROM sessions WHERE token = ?').run(token);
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