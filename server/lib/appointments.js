/** عملیات خواندن/نوشتن نوبت‌ها و تبدیل ردیف‌های دیتابیس به شکل API */

import { getDB, getSetting, isoNow } from '../db.js';
import { STATUS_LABELS, ACTIVE_STATUSES } from '../config.js';
import { WEEKDAYS, formatMinutes, parseISODate, toJalali } from './jalali.js';
import { dayLabel, weekdayOfISO } from './slots.js';

const BASE_SELECT = `
  SELECT a.*,
         p.first_name, p.last_name, p.mobile, p.national_code, p.age, p.notes AS patient_notes
    FROM appointments a
    JOIN patients p ON p.id = a.patient_id
`;

export function serializeAppointment(row) {
  if (!row) return null;
  const visitTypes = getSetting('visitTypes') || [];
  const vt = visitTypes.find((t) => t.key === row.visit_type);
  let jalali = null;
  try {
    const p = parseISODate(row.appointment_date);
    if (p) jalali = toJalali(p.y, p.m, p.d);
  } catch {
    jalali = null;
  }
  return {
    id: row.id,
    trackingCode: row.tracking_code,
    date: row.appointment_date,
    jalali,
    jalaliLabel: jalali ? dayLabel(row.appointment_date) : row.appointment_date,
    weekdayLabel: WEEKDAYS[weekdayOfISO(row.appointment_date)],
    time: formatMinutes(row.start_minute),
    start: row.start_minute,
    endTime: formatMinutes(row.start_minute + row.duration_min),
    durationMin: row.duration_min,
    status: row.status,
    statusLabel: STATUS_LABELS[row.status] || row.status,
    active: ACTIVE_STATUSES.includes(row.status),
    source: row.source,
    visitType: row.visit_type,
    visitTypeLabel: vt?.label || row.visit_type,
    complaint: row.complaint || '',
    note: row.note,
    bookedForSelf: Boolean(row.booked_for_self),
    bookerName: row.booker_name,
    bookerMobile: row.booker_mobile,
    patient: {
      id: row.patient_id,
      firstName: row.first_name,
      lastName: row.last_name,
      fullName: `${row.first_name} ${row.last_name}`.trim(),
      mobile: row.mobile,
      nationalCode: row.national_code || '',
      age: row.age ?? null,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getAppointmentById(id) {
  const row = getDB().prepare(`${BASE_SELECT} WHERE a.id = ?`).get(Number(id));
  return serializeAppointment(row);
}

export function getAppointmentByCode(code) {
  const row = getDB()
    .prepare(`${BASE_SELECT} WHERE a.tracking_code = ?`)
    .get(String(code || '').toUpperCase().trim());
  return serializeAppointment(row);
}

export function listAppointments({ from, to, status, q, visitType, limit = 200, offset = 0 } = {}) {
  const where = [];
  const params = [];

  if (from) {
    where.push('a.appointment_date >= ?');
    params.push(from);
  }
  if (to) {
    where.push('a.appointment_date <= ?');
    params.push(to);
  }
  if (status && status !== 'all') {
    where.push('a.status = ?');
    params.push(status);
  }
  if (visitType) {
    where.push('a.visit_type = ?');
    params.push(visitType);
  }
  if (q) {
    const like = `%${q.trim()}%`;
    where.push(
      `(p.first_name LIKE ? OR p.last_name LIKE ? OR (p.first_name || ' ' || p.last_name) LIKE ?
        OR p.mobile LIKE ? OR p.national_code LIKE ? OR a.tracking_code LIKE ?)`
    );
    params.push(like, like, like, like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDB();
  const total = db.prepare(`SELECT COUNT(*) AS c FROM appointments a JOIN patients p ON p.id = a.patient_id ${whereSql}`).get(...params).c;

  const rows = db
    .prepare(`${BASE_SELECT} ${whereSql} ORDER BY a.appointment_date DESC, a.start_minute DESC LIMIT ? OFFSET ?`)
    .all(...params, Math.min(Number(limit) || 200, 500), Math.max(0, Number(offset) || 0));

  return { total, items: rows.map(serializeAppointment) };
}

/** تغییر وضعیت نوبت — لغو، آزادسازی اسلات با ایندکس یکتا را تضمین می‌کند */
export function setAppointmentStatus(id, status) {
  if (!STATUS_LABELS[status]) {
    throw new Error('وضعیت نامعتبر است.');
  }
  const db = getDB();
  const now = isoNow();
  const res = db
    .prepare('UPDATE appointments SET status = ?, updated_at = ? WHERE id = ?')
    .run(status, now, Number(id));
  if (res.changes === 0) return null;
  return getAppointmentById(id);
}

export function updateAppointmentFields(id, fields) {
  const db = getDB();
  const allowed = [];
  const params = [];
  if (fields.note !== undefined) {
    allowed.push('note = ?');
    params.push(String(fields.note).slice(0, 300));
  }
  if (fields.status && STATUS_LABELS[fields.status]) {
    allowed.push('status = ?');
    params.push(fields.status);
  }
  if (!allowed.length) return getAppointmentById(id);
  allowed.push('updated_at = ?');
  params.push(isoNow(), Number(id));
  db.prepare(`UPDATE appointments SET ${allowed.join(', ')} WHERE id = ?`).run(...params);
  return getAppointmentById(id);
}

export function deleteAppointment(id) {
  const res = getDB().prepare('DELETE FROM appointments WHERE id = ?').run(Number(id));
  return res.changes > 0;
}

/** همهٔ نوبت‌های یک بیمار + نوبت‌هایی که او به‌نام دیگری رزرو کرده است */
export function appointmentsForPatient(patientRow) {
  if (!patientRow) return [];
  const rows = getDB()
    .prepare(
      `${BASE_SELECT}
        WHERE a.patient_id = ? OR (a.booked_for_self = 0 AND a.booker_mobile = ?)
        ORDER BY a.appointment_date DESC, a.start_minute DESC`
    )
    .all(Number(patientRow.id), String(patientRow.mobile || ''))
    .map(serializeAppointment);
  return rows;
}

export function appointmentsForDate(dateISO) {
  return getDB()
    .prepare(`${BASE_SELECT} WHERE a.appointment_date = ? ORDER BY a.start_minute`)
    .all(dateISO)
    .map(serializeAppointment);
}

export function dashboardStats(now) {
  const db = getDB();
  const today = now.iso;
  const count = (dateFrom, dateTo, statusSql = '') =>
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM appointments
          WHERE appointment_date >= ? AND appointment_date <= ? AND status <> 'cancelled' ${statusSql}`
      )
      .get(dateFrom, dateTo).c;

  const in7 = new Date(Date.UTC(...now.iso.split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v)))));
  in7.setUTCDate(in7.getUTCDate() - ((in7.getUTCDay() + 1) % 7));
  const weekStart = in7.toISOString().slice(0, 10);
  const weekEndDate = new Date(in7);
  weekEndDate.setUTCDate(weekEndDate.getUTCDate() + 6);

  const totalPatients = db.prepare('SELECT COUNT(*) AS c FROM patients').get().c;

  return {
    today: {
      total: count(today, today),
      pending: count(today, today, "AND status = 'pending'"),
      confirmed: count(today, today, "AND status = 'confirmed'"),
      done: count(today, today, "AND status = 'done'"),
      noShow: count(today, today, "AND status = 'no_show'"),
    },
    week: { total: count(weekStart, weekEndDate.toISOString().slice(0, 10)) },
    upcoming: (() => {
      const tomorrow = new Date(Date.UTC(...today.split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v)))));
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      const iso = tomorrow.toISOString().slice(0, 10);
      return count(iso, '9999-12-31');
    })(),
    totalPatients,
    weekStart,
  };
}

export { BASE_SELECT };