import { config } from '../config.js';

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: config.timezone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const pad = (n) => String(n).padStart(2, '0');

/**
 * «الان» به وقت تهران — مستقل از منطقه زمانی سرور.
 * @param {Date} [now]
 */
export function tehranNow(now = new Date()) {
  const parts = fmt.formatToParts(now);
  const pick = (type) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const year = pick('year');
  const month = pick('month');
  const day = pick('day');
  const hour = pick('hour');
  const minute = pick('minute');
  const iso = `${year}-${pad(month)}-${pad(day)}`;
  const date = new Date(Date.UTC(year, month - 1, day));
  return {
    iso,
    weekday: date.getUTCDay(),
    minuteOfDay: hour * 60 + minute,
    hour,
    minute,
  };
}

export function startedAtLabel(date = new Date()) {
  return new Intl.DateTimeFormat('fa-IR', {
    timeZone: config.timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}