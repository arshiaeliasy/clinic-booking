/**
 * گزارش‌های مدیریتی: نرخ عدم مراجعه، ساعات پرترافیک، روند ماهانه،
 * منبع رزرو (آنلاین/تلفنی)، نوع ویزیت و درآمد تقریبی (اگر مالی فعال باشد).
 */
import { getDB, getSetting } from '../db.js';
import { addDaysISO, toPersianDigits } from './jalali.js';
import { STATUS_LABELS } from '../config.js';

const num = (v) => Number(v) || 0;

/**
 * @param {{from:string, to:string}} range بازهٔ تاریخ میلادی
 */
export function buildReport({ from, to }) {
  const db = getDB();

  const totals = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(status = 'done') AS done,
         SUM(status = 'confirmed') AS confirmed,
         SUM(status = 'pending') AS pending,
         SUM(status = 'cancelled') AS cancelled,
         SUM(status = 'no_show') AS no_show,
         SUM(fee) AS revenue,
         SUM(reschedule_count) AS reschedules
       FROM appointments
       WHERE appointment_date >= ? AND appointment_date <= ?`
    )
    .get(from, to);

  const total = num(totals.total);
  const cancelled = num(totals.cancelled);
  const noShow = num(totals.no_show);
  // نرخ عدم مراجعه = بی‌مراجعه ÷ نوبت‌های قطعی‌شده (انجام‌شده + بی‌مراجعه)
  const settled = num(totals.done) + noShow;
  const noShowRate = settled ? Math.round((noShow / settled) * 1000) / 10 : 0;

  const byWeekday = db
    .prepare(
      `SELECT appointment_date, COUNT(*) AS c
         FROM appointments
        WHERE appointment_date >= ? AND appointment_date <= ? AND status <> 'cancelled'
        GROUP BY appointment_date`
    )
    .all(from, to);

  // تجمیع بر اساس روز هفته (۰=شنبه)
  const weekdayTotals = Array.from({ length: 7 }, () => 0);
  for (const row of byWeekday) {
    const d = new Date(`${row.appointment_date}T00:00:00Z`);
    const idx = (d.getUTCDay() + 1) % 7;
    weekdayTotals[idx] += num(row.c);
  }
  const weekdayNames = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];

  const byHour = db
    .prepare(
      `SELECT (start_minute / 60) AS hour, COUNT(*) AS c
         FROM appointments
        WHERE appointment_date >= ? AND appointment_date <= ? AND status <> 'cancelled'
        GROUP BY hour ORDER BY hour`
    )
    .all(from, to);

  const byVisitType = db
    .prepare(
      `SELECT visit_type, COUNT(*) AS c, SUM(status = 'no_show') AS noshow
         FROM appointments
        WHERE appointment_date >= ? AND appointment_date <= ?
        GROUP BY visit_type ORDER BY c DESC`
    )
    .all(from, to);
  const visitTypes = getSetting('visitTypes') || [];

  const bySource = db
    .prepare(
      `SELECT source, COUNT(*) AS c
         FROM appointments
        WHERE appointment_date >= ? AND appointment_date <= ?
        GROUP BY source`
    )
    .all(from, to);

  const byStatus = db
    .prepare(
      `SELECT status, COUNT(*) AS c
         FROM appointments
        WHERE appointment_date >= ? AND appointment_date <= ?
        GROUP BY status`
    )
    .all(from, to);

  // روند ماهانهٔ ۶ ماه گذشته
  const trend = db
    .prepare(
      `SELECT substr(appointment_date, 1, 7) AS month,
              COUNT(*) AS total,
              SUM(status = 'done') AS done,
              SUM(status = 'no_show') AS no_show,
              SUM(status = 'cancelled') AS cancelled
         FROM appointments
        WHERE appointment_date >= ?
        GROUP BY month ORDER BY month`
    )
    .all(addDaysISO(to, -186));

  const newPatients = db
    .prepare('SELECT COUNT(*) AS c FROM patients WHERE substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?')
    .get(from, to);

  const topComplaints = db
    .prepare(
      `SELECT complaint, COUNT(*) AS c
         FROM appointments
        WHERE complaint <> '' AND appointment_date >= ? AND appointment_date <= ?
        GROUP BY complaint ORDER BY c DESC LIMIT 8`
    )
    .all(from, to);

  return {
    range: { from, to },
    totals: {
      total,
      done: num(totals.done),
      confirmed: num(totals.confirmed),
      pending: num(totals.pending),
      cancelled,
      noShow,
      cancelRate: total ? Math.round((cancelled / total) * 1000) / 10 : 0,
      noShowRate,
      reschedules: num(totals.reschedules),
      revenue: num(totals.revenue),
      newPatients: num(newPatients.c),
    },
    byStatus: byStatus.map((r) => ({
      key: r.status,
      label: STATUS_LABELS[r.status] || r.status,
      count: num(r.c),
    })),
    byWeekday: weekdayTotals.map((count, i) => ({ label: weekdayNames[i], count })),
    byHour: byHour.map((r) => ({ hour: num(r.hour), label: toPersianDigits(`${num(r.hour)}:۰۰`), count: num(r.c) })),
    byVisitType: byVisitType.map((r) => ({
      key: r.visit_type,
      label: (visitTypes.find((t) => t.key === r.visit_type) || {}).label || r.visit_type,
      count: num(r.c),
      noShow: num(r.noshow),
    })),
    bySource: bySource.map((r) => ({
      key: r.source,
      label: r.source === 'manual' ? 'ثبت دستی (تلفنی/حضوری)' : 'رزرو آنلاین',
      count: num(r.c),
    })),
    trend: trend.map((r) => ({
      month: r.month,
      total: num(r.total),
      done: num(r.done),
      noShow: num(r.no_show),
      cancelled: num(r.cancelled),
    })),
    topComplaints: topComplaints.map((r) => ({ text: r.complaint, count: num(r.c) })),
    financeEnabled: getSetting('finance').enabled === true,
  };
}

/** خروجی CSV گزارش (سازگار با اکسل — با BOM) */
export function reportCsv(report) {
  const esc = (v) => {
    const raw = String(v ?? '');
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = [];
  lines.push(['گزارش مطب', `${report.range.from} تا ${report.range.to}`].map(esc).join(','));
  lines.push('');
  lines.push(['شاخص', 'مقدار'].map(esc).join(','));
  const t = report.totals;
  const rows = [
    ['کل نوبت‌ها', t.total],
    ['انجام‌شده', t.done],
    ['تأییدشده', t.confirmed],
    ['در انتظار', t.pending],
    ['لغو‌شده', t.cancelled],
    ['عدم مراجعه', t.noShow],
    ['نرخ عدم مراجعه (٪)', t.noShowRate],
    ['نرخ لغو (٪)', t.cancelRate],
    ['جابه‌جایی‌ها', t.reschedules],
    ['بیماران جدید', t.newPatients],
  ];
  if (report.financeEnabled) rows.push(['جمع مبلغ ویزیت (تومان)', t.revenue]);
  for (const row of rows) lines.push(row.map(esc).join(','));

  lines.push('');
  lines.push(['روز هفته', 'تعداد'].map(esc).join(','));
  for (const row of report.byWeekday) lines.push([row.label, row.count].map(esc).join(','));

  lines.push('');
  lines.push(['ساعت', 'تعداد'].map(esc).join(','));
  for (const row of report.byHour) lines.push([row.label, row.count].map(esc).join(','));

  lines.push('');
  lines.push(['نوع ویزیت', 'تعداد', 'عدم مراجعه'].map(esc).join(','));
  for (const row of report.byVisitType) lines.push([row.label, row.count, row.noShow].map(esc).join(','));

  lines.push('');
  lines.push(['منبع رزرو', 'تعداد'].map(esc).join(','));
  for (const row of report.bySource) lines.push([row.label, row.count].map(esc).join(','));

  lines.push('');
  lines.push(['ماه', 'کل', 'انجام‌شده', 'عدم مراجعه', 'لغو'].map(esc).join(','));
  for (const row of report.trend) lines.push([row.month, row.total, row.done, row.noShow, row.cancelled].map(esc).join(','));

  return `\uFEFF${lines.join('\r\n')}`;
}