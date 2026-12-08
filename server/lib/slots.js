/**
 * موتور محاسبه اسلات‌های آزاد:
 * ساعت کاری مطب + روزهای تعطیل هفتگی + تعطیلی/مرخصی + نوبت‌های رزروشده + گذشتن زمان.
 */
import { getDB, getSetting } from '../db.js';
import { ACTIVE_STATUSES } from '../config.js';
import {
  WEEKDAYS,
  MONTHS,
  toJalali,
  formatMinutes,
  jsDayToIran,
  addDaysISO,
  diffDaysISO,
  toPersianDigits,
} from './jalali.js';
import { tehranNow } from './time.js';

export function weekdayOfISO(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return jsDayToIran(d.getUTCDay());
}

export function jalaliOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return toJalali(y, m, d);
}

export function dayLabel(iso) {
  const j = jalaliOf(iso);
  const wd = WEEKDAYS[weekdayOfISO(iso)];
  return `${wd} ${toPersianDigits(j.jd)} ${MONTHS[j.jm - 1]} ${toPersianDigits(j.jy)}`;
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * ارزیابی یک روز: اسلات‌ها + وضعیت باز بودن.
 */
export function evaluateDay(dateISO, now = tehranNow()) {
  const db = getDB();
  const schedule = getSetting('schedule');
  const booking = getSetting('booking');
  const visitTypes = getSetting('visitTypes');

  const appointments = db
    .prepare(
      `SELECT a.*, p.first_name, p.last_name, p.mobile, p.age, p.national_code
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
        WHERE a.appointment_date = ? AND a.status <> 'cancelled'
        ORDER BY a.start_minute`
    )
    .all(dateISO);

  const closures = db.prepare('SELECT * FROM closures WHERE date = ?').all(dateISO);

  const weekday = weekdayOfISO(dateISO);
  const workday = (schedule.workDays || []).includes(weekday);
  const wholeDayClosure = closures.find((c) => c.start_minute === null || c.start_minute === undefined);

  const step = Math.max(5, Number(schedule.slotMinutes) || 20);
  const startMin = Number(schedule.startMinute);
  const endMin = Number(schedule.endMinute);

  const isPastDate = dateISO < now.iso;
  const isToday = dateISO === now.iso;

  const slots = [];
  if (endMin > startMin) {
    for (let m = startMin; m + step <= endMin; m += step) {
      const end = m + step;
      let status = 'free';
      let reason = '';

      if (!workday) {
        status = 'closed';
        reason = 'تعطیل هفتگی';
      } else if (wholeDayClosure) {
        status = 'closed';
        reason = wholeDayClosure.reason || 'تعطیلی مطب';
      } else {
        const partial = closures.find(
          (c) =>
            c.start_minute !== null &&
            c.start_minute !== undefined &&
            overlaps(Number(c.start_minute), Number(c.end_minute), m, end)
        );
        if (partial) {
          status = 'closed';
          reason = partial.reason || 'بستن موقت';
        }
      }

      if (status !== 'closed') {
        const clash = appointments.find((a) => overlaps(a.start_minute, a.start_minute + a.duration_min, m, end));
        if (clash) {
          status = 'booked';
          reason = '';
        } else if (isPastDate || (isToday && m < now.minuteOfDay + (Number(booking.minNoticeMinutes) || 0))) {
          status = 'past';
          reason = 'گذشته';
        }
      }

      slots.push({
        time: formatMinutes(m),
        start: m,
        end,
        status,
        available: status === 'free',
        reason,
      });
    }
  }

  // نوبت‌های خارج از شبکهٔ اسلات‌ها (مثلاً ثبت دستی با ساعت دلخواه) هم باید دیده شوند
  const outsideGrid = appointments.filter(
    (a) => !slots.some((s) => s.start === a.start_minute)
  );

  const counts = {
    total: slots.length,
    free: slots.filter((s) => s.status === 'free').length,
    booked: slots.filter((s) => s.status === 'booked').length,
    closed: slots.filter((s) => s.status === 'closed').length,
    past: slots.filter((s) => s.status === 'past').length,
  };

  const maxDays = Number(booking.maxAdvanceDays) || 45;
  const daysAhead = diffDaysISO(now.iso, dateISO);

  return {
    date: dateISO,
    jalali: jalaliOf(dateISO),
    weekday,
    weekdayLabel: WEEKDAYS[weekday],
    label: dayLabel(dateISO),
    open: workday && !wholeDayClosure,
    closedReason: wholeDayClosure
      ? wholeDayClosure.reason || 'تعطیلی مطب'
      : workday
        ? null
        : 'تعطیل هفتگی',
    isToday,
    isPast: isPastDate,
    inWindow: daysAhead >= 0 && daysAhead <= maxDays,
    allowSameDay: booking.allowSameDay !== false,
    counts,
    slots,
    appointments,
    outsideGrid,
    closure: wholeDayClosure || null,
    partialClosures: closures.filter((c) => c.start_minute !== null),
    visitTypes,
  };
}

/** آیا بازهٔ [start, start+duration) در این روز آزاد و قابل رزرو است؟ */
export function checkSlotFree(day, startMinute, durationMin, { allowPast = false } = {}) {
  if (!day.open) {
    return { ok: false, status: 'closed', message: day.closedReason || 'مطب در این روز تعطیل است.' };
  }
  if (day.isPast && !allowPast) {
    return { ok: false, status: 'past', message: 'این تاریخ گذشته است.' };
  }
  if (day.isToday && day.allowSameDay === false && !allowPast) {
    return { ok: false, status: 'closed', message: 'رزرو برای امروز غیرفعال است؛ لطفاً روز دیگری را انتخاب کنید.' };
  }
  if (!day.inWindow && !allowPast) {
    return { ok: false, status: 'window', message: 'این تاریخ در بازهٔ رزرو آنلاین نیست.' };
  }
  const end = startMinute + durationMin;
  const covered = day.slots.filter((s) => s.start >= startMinute && s.start < end);
  if (covered.length === 0 || covered[0].start !== startMinute) {
    return { ok: false, status: 'invalid', message: 'ساعت انتخاب‌شده در ساعت کاری مطب نیست.' };
  }
  if (covered.length * (covered[0].end - covered[0].start) < durationMin) {
    return { ok: false, status: 'invalid', message: 'این ساعت برای مدت ویزیت انتخابی کافی نیست.' };
  }
  for (const s of covered) {
    if (s.status === 'booked') {
      return { ok: false, status: 'taken', message: 'این ساعت هم‌اکنون توسط بیمار دیگری رزرو شده است.' };
    }
    if (s.status === 'closed') {
      return { ok: false, status: 'closed', message: s.reason || 'مطب در این ساعت تعطیل است.' };
    }
    if (s.status === 'past' && !allowPast) {
      return { ok: false, status: 'past', message: 'ساعت این نوبت گذشته است.' };
    }
  }
  return { ok: true, status: 'free' };
}

export function evaluateRange(fromISO, toISO, now = tehranNow()) {
  const out = [];
  let cursor = fromISO;
  let guard = 0;
  while (cursor <= toISO && guard < 400) {
    out.push(evaluateDay(cursor, now));
    cursor = addDaysISO(cursor, 1);
    guard += 1;
  }
  return out;
}

export function nextDaysISO(count, now = tehranNow()) {
  return Array.from({ length: count }, (_, i) => addDaysISO(now.iso, i));
}

/** نسخهٔ عمومی (بدون اطلاعات بیمار) از یک روز */
export function publicDay(day) {
  return {
    date: day.date,
    jalali: day.jalali,
    weekday: day.weekday,
    weekdayLabel: day.weekdayLabel,
    label: day.label,
    open: day.open,
    closedReason: day.closedReason,
    isToday: day.isToday,
    isPast: day.isPast,
    inWindow: day.inWindow,
    counts: day.counts,
    slots: day.slots.map((s) => ({ time: s.time, start: s.start, end: s.end, available: s.available, status: s.status })),
  };
}

export { ACTIVE_STATUSES };