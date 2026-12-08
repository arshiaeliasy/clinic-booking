/**
 * ساخت فایل تقویم (iCalendar ‎.ics) و لینک گوگل‌کلندر برای نوبت بیمار.
 * بیمار با یک کلیک نوبت را در تقویم موبایل/کامپیوتر خود می‌گذارد و فراموش نمی‌کند.
 */
import { addDaysISO } from './jalali.js';

/** تبدیل تاریخ و دقیقهٔ تهران به قالب UTC تقویم: 20261205T124000Z */
export function icsStamp(dateISO, startMinute, extraMinutes = 0) {
  const local = Number(startMinute) + Number(extraMinutes || 0);
  const dayShift = Math.floor(local / 1440);
  const minutes = ((local % 1440) + 1440) % 1440;
  const date = dayShift ? addDaysISO(dateISO, dayShift) : dateISO;
  // تهران UTC+3:30
  const utcMinutes = minutes - 210;
  const utcDayShift = utcMinutes < 0 ? -1 : 0;
  const utc = ((utcMinutes % 1440) + 1440) % 1440;
  const finalDate = utcDayShift ? addDaysISO(date, utcDayShift) : date;
  const hh = String(Math.floor(utc / 60)).padStart(2, '0');
  const mm = String(utc % 60).padStart(2, '0');
  return `${finalDate.replace(/-/g, '')}T${hh}${mm}00Z`;
}

const escapeText = (value) =>
  String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');

/** فولد کردن خطوط بلند طبق RFC 5545 */
function fold(line) {
  if (line.length <= 73) return line;
  const parts = [];
  let rest = line;
  parts.push(rest.slice(0, 73));
  rest = rest.slice(73);
  while (rest.length) {
    parts.push(` ${rest.slice(0, 72)}`);
    rest = rest.slice(72);
  }
  return parts.join('\r\n');
}

/**
 * @param {{trackingCode:string, date:string, startMinute:number, durationMin:number,
 *          patientName:string, visitTypeLabel:string, clinic:{doctorName:string, address:string, city:string}}} appt
 */
export function buildIcs(appt) {
  const clinic = appt.clinic || {};
  const title = `نوبت مطب ${clinic.doctorName || ''}`.trim();
  const description = [
    `بیمار: ${appt.patientName}`,
    `نوع ویزیت: ${appt.visitTypeLabel}`,
    `کد رزرو: ${appt.trackingCode}`,
    clinic.address ? `آدرس: ${clinic.address}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Clinic Booking//FA//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${appt.trackingCode}@clinic-booking`,
    `DTSTAMP:${icsStamp(new Date().toISOString().slice(0, 10), new Date().getUTCHours() * 60)}`,
    `DTSTART:${icsStamp(appt.date, appt.startMinute)}`,
    `DTEND:${icsStamp(appt.date, appt.startMinute, appt.durationMin || 20)}`,
    `SUMMARY:${escapeText(title)}`,
    `DESCRIPTION:${escapeText(description)}`,
    `LOCATION:${escapeText([clinic.address, clinic.city].filter(Boolean).join('، '))}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT3H',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText('یادآوری نوبت مطب')}`,
    'END:VALARM',
    'BEGIN:VALARM',
    'TRIGGER:-P1D',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText('نوبت شما فردا است')}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** لینک افزودن به گوگل‌کلندر (برای دکمهٔ صفحهٔ موفقیت) */
export function googleCalendarUrl(appt) {
  const clinic = appt.clinic || {};
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `نوبت مطب ${clinic.doctorName || ''}`.trim(),
    dates: `${icsStamp(appt.date, appt.startMinute)}/${icsStamp(appt.date, appt.startMinute, appt.durationMin || 20)}`,
    details: `کد رزرو: ${appt.trackingCode}\nنوع ویزیت: ${appt.visitTypeLabel}`,
    location: [clinic.address, clinic.city].filter(Boolean).join('، '),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
