/**
 * یادآوری و پیگیری خودکار:
 *  • یادآوری نوبت چند ساعت قبل (پیش‌فرض ۲۴ و ۳ ساعت) با لینک تأیید حضور و لغو
 *  • پیامک مراقبت پس از ویزیت (طرح قابل ویرایش برای هر نوع ویزیت)
 *  • دعوت به ویزیت کنترل پس از چند روز
 *  • پیامک لیست انتظار وقتی نوبتی آزاد می‌شود
 *
 * همهٔ ارسال‌ها از یک زمان‌بند دوره‌ای (هر ۵ دقیقه) انجام می‌شود؛ اگر پیامک
 * فعال نباشد، پیام‌ها فقط در تاریخچه ثبت می‌شوند (حالت آزمایشی).
 */
import { getDB, getSetting, isoNow } from '../db.js';
import { buildMessage, buildConfirmLine, sendSms } from './sms.js';
import { appointmentToken } from './tokens.js';
import { publicBaseUrl } from './seo.js';
import { dayLabel } from './slots.js';
import { formatMinutes, diffDaysISO, addDaysISO, toPersianDigits } from './jalali.js';
import { tehranNow } from './time.js';

const SWEEP_BATCH = 25;

export function reminderSettings() {
  return getSetting('reminders');
}

/* ─── محاسبهٔ زمان ──────────────────────────────────────────────────────── */

/** چند دقیقه تا شروع نوبت مانده است؟ (منفی = گذشته) */
export function minutesUntil(dateISO, startMinute, now = tehranNow()) {
  return diffDaysISO(now.iso, dateISO) * 1440 + Number(startMinute) - now.minuteOfDay;
}

/** لحظهٔ UTC متناظر با ساعت ۱۰ صبح به وقت تهران در یک تاریخ */
function morningOf(dateISO, hour = 10) {
  // تهران UTC+3:30 است (بدون تغییر ساعت تابستانی)
  const totalMinutes = hour * 60 - 210;
  const dayShift = totalMinutes < 0 ? -1 : 0;
  const minutes = ((totalMinutes % 1440) + 1440) % 1440;
  const base = dayShift ? addDaysISO(dateISO, dayShift) : dateISO;
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `${base}T${hh}:${mm}:00.000Z`;
}

/* ─── داده‌های پیام ────────────────────────────────────────────────────── */

function appointmentRow(id) {
  return getDB()
    .prepare(
      `SELECT a.*, p.first_name, p.last_name, p.mobile, p.age
         FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.id = ?`
    )
    .get(Number(id));
}

export function appointmentMessageVars(row, { withLinks = true } = {}) {
  const clinic = getSetting('clinic');
  const base = publicBaseUrl();
  const code = String(row.tracking_code || '').toUpperCase();
  const vars = {
    doctor: clinic.doctorName,
    name: `${row.first_name || ''} ${row.last_name || ''}`.trim() || 'بیمار',
    age: row.age ? toPersianDigits(row.age) : '',
    mobile: row.mobile || '',
    jalali: dayLabel(row.appointment_date),
    time: toPersianDigits(formatMinutes(row.start_minute)),
    tracking: code,
    complaint: row.complaint || '',
    link: `${base}/#booking`,
    confirmLink: '',
    cancelLink: '',
  };
  if (withLinks) {
    vars.confirmLink = `${base}/api/appointments/${code}/confirm?t=${appointmentToken(code, 'confirm')}`;
    vars.cancelLink = `${base}/api/appointments/${code}/cancel?t=${appointmentToken(code, 'cancel')}`;
  }
  return vars;
}

/* ─── یادآوری نوبت ─────────────────────────────────────────────────────── */

/**
 * نوبت‌هایی که به پنجرهٔ یادآوری رسیده‌اند را پیدا و پیامک می‌کند.
 * هر سطح (۲۴/۳ ساعت) فقط یک بار ارسال می‌شود (ستون reminder_stage).
 */
export async function runAppointmentReminders({ now = tehranNow(), limit = SWEEP_BATCH } = {}) {
  const settings = reminderSettings();
  if (settings.enabled !== true) return { sent: 0, candidates: 0 };

  // از کوچک‌ترین بازه به بزرگ‌تر: نزدیک‌ترین یادآوریِ سررسیده فرستاده می‌شود،
  // تا کسی که نوبت را در آخرین ساعت‌ها گرفته، پیامک ۲۴ساعته و بعد ۳ساعته را تکراری نگیرد.
  const offsets = (Array.isArray(settings.hoursBefore) ? settings.hoursBefore : [24, 3])
    .map((h) => Math.max(1, Math.round(Number(h) || 0)))
    .filter(Boolean)
    .sort((a, b) => a - b);
  if (!offsets.length) return { sent: 0, candidates: 0 };

  const maxOffset = offsets[offsets.length - 1];
  const from = now.iso;
  const to = addDaysISO(now.iso, Math.ceil(maxOffset / 24) + 1);

  const rows = getDB()
    .prepare(
      `SELECT a.*, p.first_name, p.last_name, p.mobile, p.age
         FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.appointment_date >= ? AND a.appointment_date <= ?
          AND a.status IN ('pending','confirmed')
        ORDER BY a.appointment_date, a.start_minute
        LIMIT 200`
    )
    .all(from, to);

  let sent = 0;
  let candidates = 0;
  const markStage = getDB().prepare('UPDATE appointments SET reminder_stage = ? WHERE id = ?');

  for (const row of rows) {
    if (sent >= limit) break;
    const minutes = minutesUntil(row.appointment_date, row.start_minute, now);
    if (minutes <= 0) continue;

    const doneStages = String(row.reminder_stage || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const offset of offsets) {
      if (minutes > offset * 60) continue;
      const stage = `${offset}h`;
      if (doneStages.includes(stage)) continue;

      candidates += 1;
      const vars = appointmentMessageVars(row);
      const confirmLine = settings.confirmLinks === false ? '' : buildConfirmLine(vars);
      const text = buildMessage('reminder', { ...vars, confirmLine });
      const result = await sendSms({
        to: row.mobile,
        text,
        purpose: `reminder_${offset}h`,
        appointmentId: row.id,
      });
      sent += 1;
      doneStages.push(stage);
      markStage.run(doneStages.join(','), row.id);
      if (!result.ok) console.error(`[یادآوری] ارسال به ${row.mobile} ناموفق بود: ${result.error || ''}`);
      break; // برای هر نوبت در هر اجرا فقط یک سطح
    }
  }

  return { sent, candidates };
}

/* ─── پیامک‌های زمان‌بندی‌شده (پس از ویزیت، کنترل، لیست انتظار) ─────────── */

export function queueMessage({ appointmentId = null, patientId = null, kind, sendAt, text }) {
  getDB()
    .prepare(
      `INSERT INTO scheduled_messages (appointment_id, patient_id, kind, send_at, text, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`
    )
    .run(appointmentId, patientId, kind, sendAt, text, isoNow());
}

export function cancelQueuedMessages(appointmentId, kinds = null) {
  const db = getDB();
  if (kinds && kinds.length) {
    const list = kinds.map(() => '?').join(',');
    return db
      .prepare(
        `UPDATE scheduled_messages SET status = 'cancelled'
          WHERE appointment_id = ? AND status = 'pending' AND kind IN (${list})`
      )
      .run(appointmentId, ...kinds).changes;
  }
  return db
    .prepare("UPDATE scheduled_messages SET status = 'cancelled' WHERE appointment_id = ? AND status = 'pending'")
    .run(appointmentId).changes;
}

/** وقتی ویزیتی «انجام شد» می‌شود: طرح مراقبت پس از ویزیت و دعوت به کنترل */
export function scheduleAfterVisit(appointmentId) {
  const settings = reminderSettings();
  const row = appointmentRow(appointmentId);
  if (!row) return { queued: 0 };

  cancelQueuedMessages(row.id, ['postop', 'recall']);
  let queued = 0;

  if (settings.postOp !== false) {
    const plan = (settings.postOpPlans || {})[row.visit_type] || [];
    for (const step of plan) {
      const day = Math.max(1, Number(step?.day) || 1);
      queueMessage({
        appointmentId: row.id,
        patientId: row.patient_id,
        kind: 'postop',
        sendAt: morningOf(addDaysISO(row.appointment_date, day), 10),
        text: buildMessage('postop', {
          doctor: getSetting('clinic').doctorName,
          name: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
          text: String(step?.text || ''),
        }),
      });
      queued += 1;
    }
  }

  if (settings.recall !== false) {
    const days = Math.max(7, Number(settings.recallAfterDays) || 90);
    const recallDate = addDaysISO(row.appointment_date, days);
    getDB().prepare('UPDATE appointments SET recall_on = ? WHERE id = ?').run(recallDate, row.id);
    queueMessage({
      appointmentId: row.id,
      patientId: row.patient_id,
      kind: 'recall',
      sendAt: morningOf(recallDate, 11),
      text: buildMessage('recall', {
        ...appointmentMessageVars(row, { withLinks: false }),
        name: `${row.first_name || ''}`.trim() || 'بیمار',
        link: `${publicBaseUrl()}/#booking`,
      }),
    });
    queued += 1;
  }

  return { queued };
}

/** پیام‌های سررسیده را ارسال می‌کند */
export async function runDueMessages({ limit = SWEEP_BATCH, now = new Date() } = {}) {
  const db = getDB();
  const due = db
    .prepare(
      `SELECT s.*, p.mobile, p.first_name
         FROM scheduled_messages s LEFT JOIN patients p ON p.id = s.patient_id
        WHERE s.status = 'pending' AND s.send_at <= ?
        ORDER BY s.send_at LIMIT ?`
    )
    .all(now.toISOString(), limit);

  let sent = 0;
  let failed = 0;
  for (const row of due) {
    if (!row.mobile) {
      db.prepare("UPDATE scheduled_messages SET status = 'failed', error = ?, sent_at = ? WHERE id = ?").run(
        'شمارهٔ بیمار موجود نیست',
        isoNow(),
        row.id
      );
      failed += 1;
      continue;
    }
    const result = await sendSms({ to: row.mobile, text: row.text, purpose: row.kind, appointmentId: row.appointment_id });
    if (result.ok) {
      db.prepare("UPDATE scheduled_messages SET status = 'sent', sent_at = ? WHERE id = ?").run(isoNow(), row.id);
      sent += 1;
    } else {
      db.prepare("UPDATE scheduled_messages SET status = 'failed', error = ?, sent_at = ? WHERE id = ?").run(
        String(result.error || '').slice(0, 200),
        isoNow(),
        row.id
      );
      failed += 1;
    }
  }
  return { sent, failed };
}

/* ─── لیست انتظار ──────────────────────────────────────────────────────── */

/** وقتی نوبتی لغو می‌شود، به اولین نفر لیست انتظار پیشنهاد می‌دهد */
export async function offerFreedSlot({ date, startMinute, visitType = '' }) {
  const db = getDB();
  const candidate = db
    .prepare(
      `SELECT * FROM waitlist
        WHERE status = 'waiting' AND (prefer_date IS NULL OR prefer_date = ?)
          AND (visit_type = '' OR visit_type = ?)
        ORDER BY (prefer_date = ?) DESC, created_at ASC LIMIT 1`
    )
    .get(date, visitType, date);
  if (!candidate) return null;

  const base = publicBaseUrl();
  const token = appointmentToken(`W${candidate.id}`, 'waitlist', { ttlSeconds: 6 * 3600 });
  const link = `${base}/api/waitlist/claim?t=${token}`;
  const text = buildMessage('waitlist', {
    name: candidate.patient_name,
    doctor: getSetting('clinic').doctorName,
    jalali: dayLabel(date),
    time: toPersianDigits(formatMinutes(startMinute)),
    link,
  });

  db.prepare(
    `UPDATE waitlist SET status = 'offered', offered_date = ?, offered_start = ?, offered_at = ? WHERE id = ?`
  ).run(date, startMinute, isoNow(), candidate.id);

  await sendSms({ to: candidate.mobile, text, purpose: 'waitlist' });
  return { id: candidate.id, name: candidate.patient_name, date, startMinute };
}

/* ─── درخواست نظر در گوگل ──────────────────────────────────────────────── */

/**
 * پیامک دعوت به ثبت نظر برای یک نوبت انجام‌شده.
 * توجه: باید از همهٔ بیماران دعوت شود (بدون فیلترکردن ناراضی‌ها) — قانون گوگل.
 */
export async function sendReviewRequest(appointmentId) {
  const row = appointmentRow(appointmentId);
  if (!row) return { ok: false, error: 'نوبت پیدا نشد' };

  const clinic = getSetting('clinic');
  const link = clinic.googleReviewUrl || `${publicBaseUrl()}/#reviews`;
  const text = buildMessage('recall', {
    ...appointmentMessageVars(row, { withLinks: false }),
    name: `${row.first_name || ''}`.trim() || 'بیمار',
    link,
  });
  const message = /گوگل|نظر/.test(clinic.googleReviewUrl || '')
    ? text
    : `از مطب ${clinic.doctorName} سپاسگزاریم. اگر راضی بودید، لطفاً نظر خود را ثبت کنید:\n${link}`;

  return sendSms({ to: row.mobile, text: message, purpose: 'review_request', appointmentId: row.id });
}

/* ─── زمان‌بند کلی ─────────────────────────────────────────────────────── */

export async function sweepReminders({ now = tehranNow() } = {}) {
  const result = { reminders: 0, dueSent: 0, dueFailed: 0 };
  try {
    const r = await runAppointmentReminders({ now });
    result.reminders = r.sent;
  } catch (err) {
    console.error('[یادآوری]', err?.message || err);
  }
  try {
    const d = await runDueMessages();
    result.dueSent = d.sent;
    result.dueFailed = d.failed;
  } catch (err) {
    console.error('[پیام‌های زمان‌بندی‌شده]', err?.message || err);
  }
  return result;
}
