/**
 * لاگ فعالیت پنل: چه کسی، چه زمانی، چه کاری انجام داد.
 * برای پیگیری اختلاف‌ها («چه کسی این نوبت را لغو کرد؟») و شفافیت کار منشی و پزشک.
 */
import { getDB, isoNow } from '../db.js';
import { cleanText } from './validate.js';

const ACTION_LABELS = {
  'appointment.create': 'ثبت نوبت',
  'appointment.status': 'تغییر وضعیت نوبت',
  'appointment.note': 'ویرایش یادداشت نوبت',
  'appointment.delete': 'حذف نوبت',
  'appointment.remind': 'ارسال یادآوری',
  'appointment.review_request': 'درخواست نظر از بیمار',
  'appointment.plan': 'زمان‌بندی پیام‌های پیگیری',
  'patient.update': 'ویرایش بیمار',
  'attachment.add': 'افزودن پیوست پرونده',
  'attachment.update': 'ویرایش پیوست پرونده',
  'attachment.delete': 'حذف پیوست پرونده',
  'gallery.add': 'افزودن تصویر به گالری',
  'events.test': 'ارسال رویداد آزمایشی',
  'review.status': 'تغییر وضعیت نظر',
  'review.reply': 'پاسخ به نظر',
  'review.delete': 'حذف نظر',
  'closure.create': 'ثبت تعطیلی',
  'closure.delete': 'حذف تعطیلی',
  'settings.update': 'تغییر تنظیمات',
  'password.change': 'تغییر رمز',
  'staff.create': 'افزودن کاربر',
  'staff.update': 'ویرایش کاربر',
  'staff.delete': 'حذف کاربر',
  'backup.run': 'بکاپ‌گیری',
  'waitlist.update': 'تغییر وضعیت لیست انتظار',
  'holidays.apply': 'افزودن تعطیلات رسمی',
  'login.success': 'ورود به پنل',
  'login.failed': 'ورود ناموفق',
};

export const auditLabel = (action) => ACTION_LABELS[action] || action;

/**
 * @param {{actor?:string, role?:string, action:string, entity?:string, entityId?:string|number,
 *          detail?:string, ip?:string}} entry
 */
export function logAudit({ actor = '', role = '', action, entity = '', entityId = '', detail = '', ip = '' }) {
  try {
    getDB()
      .prepare(
        `INSERT INTO audit_log (actor, role, action, entity, entity_id, detail, ip, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        cleanText(actor, 60),
        cleanText(role, 20),
        cleanText(action, 60),
        cleanText(entity, 40),
        String(entityId ?? '').slice(0, 40),
        cleanText(detail, 300),
        cleanText(ip, 60),
        isoNow()
      );
  } catch {
    /* لاگ نباید جریان اصلی را بشکند */
  }
}

export function listAudit({ limit = 100, entity, entityId, q } = {}) {
  const db = getDB();
  const where = [];
  const args = [];
  if (entity) {
    where.push('entity = ?');
    args.push(String(entity).slice(0, 40));
  }
  if (entityId !== undefined && entityId !== '') {
    where.push('entity_id = ?');
    args.push(String(entityId).slice(0, 40));
  }
  if (q) {
    where.push('(actor LIKE ? OR detail LIKE ? OR action LIKE ?)');
    const like = `%${String(q).slice(0, 60)}%`;
    args.push(like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM audit_log ${clause} ORDER BY id DESC LIMIT ?`)
    .all(...args, Math.min(300, Math.max(1, Number(limit) || 100)));

  return rows.map((r) => ({
    id: r.id,
    actor: r.actor,
    role: r.role,
    action: r.action,
    label: auditLabel(r.action),
    entity: r.entity,
    entityId: r.entity_id,
    detail: r.detail,
    ip: r.ip,
    createdAt: r.created_at,
  }));
}

export function pruneAudit(days = 365) {
  const cutoff = new Date(Date.now() - days * 86400 * 1000).toISOString();
  return getDB().prepare('DELETE FROM audit_log WHERE created_at < ?').run(cutoff).changes;
}
