/**
 * تشخیص «چه کسی درخواست را فرستاده» و بررسی اختیارات نقش (پزشک/منشی).
 * ورود با رمز اصلی مطب → نقش پزشک با دسترسی کامل.
 * ورود با حساب کاربری پنل → نقش همان کاربر.
 */
import { config } from '../config.js';
import { HttpError } from './http.js';
import { getSession } from './auth.js';
import { getStaff, permissionsFor } from './staff.js';
import { getSetting } from '../db.js';

export function resolveActor(ctx) {
  const token = ctx.cookies?.[config.cookieName];
  const session = getSession(token);
  if (!session) return null;

  const staff = session.staff_id ? getStaff(session.staff_id) : null;
  if (session.staff_id && (!staff || !staff.active)) return null;

  const role = staff?.role === 'nurse' ? 'nurse' : 'doctor';
  return {
    session,
    staff,
    role,
    permissions: permissionsFor(role),
    name: staff?.display_name || session.label || getSetting('clinic').doctorName || 'مدیر مطب',
  };
}

/**
 * @param {object} ctx
 * @param {string|null} permission نام اختیار لازم (مثلاً 'manageSettings')
 */
export function requireActor(ctx, permission = null) {
  // محدودسازی اختیاری پنل به فهرست IP مجاز (متغیر محیطی ADMIN_IP_ALLOWLIST)
  if (config.adminIpAllowlist.length) {
    const ip = String(ctx.ip || '').replace(/^::ffff:/, '');
    if (!config.adminIpAllowlist.includes(ip)) {
      throw new HttpError(403, 'دسترسی به پنل از این شبکه مجاز نیست.');
    }
  }

  const actor = resolveActor(ctx);
  if (!actor) throw new HttpError(401, 'برای دسترسی به این بخش وارد شوید.');
  if (permission && actor.permissions?.[permission] !== true) {
    throw new HttpError(403, 'این بخش برای نقش شما در دسترس نیست.');
  }
  return actor;
}
