/**
 * نظرات و امتیاز بیماران (بخش «نظرات شما» در سایت).
 *
 * قواعد:
 *  • هیچ نظری بدون تأیید مدیر منتشر نمی‌شود (مگر autoApprove روشن باشد).
 *  • شمارهٔ موبایل هرگز در پاسخ‌های عمومی برنمی‌گردد.
 *  • اگر شمارهٔ موبایل با نوبتی در مطب مطابقت داشته باشد، نظر برچسب «بیمار تأییدشده» می‌گیرد.
 */
import { getDB, getSetting, isoNow } from '../db.js';
import { cleanText, normalizeName } from './validate.js';
import { normalizePhone } from './patients.js';
import { toEnglishDigits } from './jalali.js';
import { dayLabel } from './slots.js';
import { tehranNow } from './time.js';

export function reviewsSettings() {
  return getSetting('reviews');
}

/** تاریخ ثبت به وقت تهران به شکل «شنبه ۱۲ مهر ۱۴۰۴» */
export function createdLabel(createdAt) {
  try {
    return dayLabel(tehranNow(new Date(createdAt)).iso);
  } catch {
    return '';
  }
}

/** نامی که در سایت نمایش داده می‌شود */
export function displayAuthor(name, style = 'masked') {
  const full = normalizeName(name) || 'بیمار';
  if (style === 'anonymous') return 'بیمار';
  if (style === 'full') return full;
  const parts = full.split(' ').filter(Boolean);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1][0]}.`;
}

/** آخرین نوبت غیرلغوشدهٔ این شماره (اگر وجود داشته باشد) */
function findVisit(mobile) {
  const phone = normalizePhone(mobile);
  if (!/^09\d{9}$/.test(phone)) return null;
  return getDB()
    .prepare(
      `SELECT a.id AS appointment_id, a.patient_id, a.status
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
        WHERE p.mobile = ? AND a.status <> 'cancelled'
        ORDER BY (a.status = 'done') DESC, a.appointment_date DESC, a.id DESC
        LIMIT 1`
    )
    .get(phone);
}

/**
 * اعتبارسنجی ورودی ثبت نظر.
 * @returns {{ok:boolean, errors:Record<string,string>, value:object}}
 */
export function validateReviewInput(body, settings = reviewsSettings()) {
  const errors = {};
  const minLength = Math.max(3, Number(settings.minLength) || 10);
  const maxLength = Math.min(2000, Math.max(minLength, Number(settings.maxLength) || 600));

  const name = normalizeName(body?.name).slice(0, 40);
  const mobile = normalizePhone(body?.mobile);
  const bodyText = cleanText(body?.body, maxLength);
  // امتیاز باید عدد صحیح ۱ تا ۵ باشد؛ علامت منفی و اعشار پذیرفته نمی‌شوند
  const ratingText = toEnglishDigits(String(body?.rating ?? '')).trim();
  const rating = /^\d+$/.test(ratingText) ? Number(ratingText) : NaN;

  if (name.length < 2) errors.name = 'نام خود را وارد کنید (حداقل ۲ حرف).';
  else if (name.length > 40) errors.name = 'نام بیش از حد بلند است.';

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    errors.rating = 'امتیاز را بین ۱ تا ۵ ستاره انتخاب کنید.';
  }

  if (bodyText.length < minLength) {
    errors.body = `متن نظر باید حداقل ${minLength} حرف باشد.`;
  } else if ((bodyText.match(/https?:\/\/|www\.|t\.me\/|@[a-z0-9_.]{4,}/gi) || []).length > 2) {
    // ضد اسپم: نظر بیمار جای تبلیغ لینک نیست
    errors.body = 'متن نظر نباید چند نشانی اینترنتی یا آی‌دی تبلیغاتی داشته باشد.';
  }

  if (mobile && !/^09\d{9}$/.test(mobile)) {
    errors.mobile = 'شمارهٔ موبایل معتبر نیست (مثل ۰۹۱۲۳۴۵۶۷۸۹).';
  }

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    value: { name, mobile, rating: Number.isInteger(rating) ? rating : 0, body: bodyText },
  };
}

/** ثبت نظر جدید */
export function createReview({ name, mobile, rating, body }, settings = reviewsSettings()) {
  const db = getDB();
  const visit = mobile ? findVisit(mobile) : null;
  const now = isoNow();
  const status = settings.autoApprove ? 'approved' : 'pending';

  const res = db
    .prepare(
      `INSERT INTO reviews
         (patient_id, appointment_id, author_name, mobile, rating, body, status, verified, reply, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`
    )
    .run(
      visit?.patient_id ?? null,
      visit?.appointment_id ?? null,
      name.slice(0, 40),
      mobile || '',
      rating,
      body,
      status,
      visit ? 1 : 0,
      now,
      now
    );

  return getReviewById(Number(res.lastInsertRowid));
}

export function getReviewById(id) {
  return getDB().prepare('SELECT * FROM reviews WHERE id = ?').get(Number(id));
}

/** آمار امتیازها (فقط نظرات تأییدشده) */
export function reviewStats() {
  const row = getDB()
    .prepare(
      `SELECT COUNT(*) AS count,
              COALESCE(AVG(rating), 0) AS average,
              COALESCE(SUM(rating = 5), 0) AS r5,
              COALESCE(SUM(rating = 4), 0) AS r4,
              COALESCE(SUM(rating = 3), 0) AS r3,
              COALESCE(SUM(rating = 2), 0) AS r2,
              COALESCE(SUM(rating = 1), 0) AS r1
         FROM reviews WHERE status = 'approved'`
    )
    .get();

  const count = Number(row.count) || 0;
  return {
    count,
    average: count ? Math.round((Number(row.average) + Number.EPSILON) * 10) / 10 : 0,
    distribution: {
      5: Number(row.r5) || 0,
      4: Number(row.r4) || 0,
      3: Number(row.r3) || 0,
      2: Number(row.r2) || 0,
      1: Number(row.r1) || 0,
    },
  };
}

/**
 * شکل خروجی یک نظر.
 * @param {object} row ردیف دیتابیس
 * @param {{viewer?: 'public'|'admin', settings?: object}} opts
 */
export function serializeReview(row, { viewer = 'public', settings = reviewsSettings() } = {}) {
  if (!row) return null;
  const isAdmin = viewer === 'admin';
  const out = {
    id: row.id,
    author: displayAuthor(row.author_name, settings.nameStyle),
    rating: Number(row.rating),
    body: row.body,
    verified: Boolean(row.verified) && settings.showVerifiedBadge !== false,
    reply: row.reply || '',
    replyAt: row.reply_at || null,
    createdAt: row.created_at,
    createdLabel: createdLabel(row.created_at),
  };
  if (isAdmin) {
    out.status = row.status;
    out.rawName = row.author_name;
    out.mobile = row.mobile || '';
    out.patientId = row.patient_id ?? null;
    out.appointmentId = row.appointment_id ?? null;
  }
  return out;
}

/** فهرست نظرات تأییدشده برای سایت */
export function listPublicReviews({ limit = 12, offset = 0 } = {}) {
  const take = Math.min(50, Math.max(1, Number(limit) || 12));
  const skip = Math.max(0, Number(offset) || 0);
  const settings = reviewsSettings();
  const rows = getDB()
    .prepare(
      `SELECT * FROM reviews WHERE status = 'approved'
        ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
    )
    .all(take, skip);

  const total = reviewStats().count;
  return {
    reviews: rows.map((r) => serializeReview(r, { settings })),
    stats: reviewStats(),
    total,
    hasMore: skip + rows.length < total,
    enabled: settings.enabled !== false,
    settings: {
      enabled: settings.enabled !== false,
      minLength: Number(settings.minLength) || 10,
      maxLength: Number(settings.maxLength) || 600,
      thankYou: settings.thankYou || '',
      showVerifiedBadge: settings.showVerifiedBadge !== false,
      autoApprove: Boolean(settings.autoApprove),
    },
  };
}

/* ─── پنل مدیریت ────────────────────────────────────────────────────────── */

const REVIEW_STATUSES = ['pending', 'approved', 'rejected'];

export function listAdminReviews({ status, q, limit = 60, offset = 0 } = {}) {
  const db = getDB();
  const where = [];
  const args = [];

  if (REVIEW_STATUSES.includes(status)) {
    where.push('status = ?');
    args.push(status);
  }
  if (q) {
    where.push('(author_name LIKE ? OR body LIKE ? OR mobile LIKE ?)');
    const like = `%${String(q).slice(0, 60)}%`;
    args.push(like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const take = Math.min(200, Math.max(1, Number(limit) || 60));
  const skip = Math.max(0, Number(offset) || 0);

  const rows = db
    .prepare(`SELECT * FROM reviews ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...args, take, skip);

  const total = db.prepare(`SELECT COUNT(*) AS c FROM reviews ${clause}`).get(...args).c;
  const counts = db.prepare('SELECT status, COUNT(*) AS c FROM reviews GROUP BY status').all();
  const byStatus = { pending: 0, approved: 0, rejected: 0 };
  for (const row of counts) byStatus[row.status] = Number(row.c);

  const settings = reviewsSettings();
  return {
    reviews: rows.map((r) => serializeReview(r, { viewer: 'admin', settings })),
    total: Number(total),
    counts: byStatus,
    stats: reviewStats(),
  };
}

/** تغییر وضعیت انتشار یا ثبت پاسخ مطب */
export function updateReview(id, { status, reply } = {}) {
  const row = getReviewById(id);
  if (!row) return null;

  const nextStatus = REVIEW_STATUSES.includes(status) ? status : row.status;
  const nextReply = reply === undefined ? row.reply : cleanText(reply, 500);
  const now = isoNow();

  getDB()
    .prepare('UPDATE reviews SET status = ?, reply = ?, reply_at = ?, updated_at = ? WHERE id = ?')
    .run(nextStatus, nextReply, nextReply ? row.reply_at || now : null, now, Number(id));

  return getReviewById(id);
}

export function deleteReview(id) {
  return getDB().prepare('DELETE FROM reviews WHERE id = ?').run(Number(id)).changes > 0;
}

export const REVIEW_STATUS_LABELS = {
  pending: 'در انتظار تأیید',
  approved: 'منتشر شده',
  rejected: 'رد شده',
};
