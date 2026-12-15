/** اطلاع‌رسانی پیامکی رزرو: یک پیام به مطب، یک پیام تأیید به بیمار */
import { getSetting } from '../db.js';
import { sendSms, buildMessage, smsSettings } from './sms.js';
import { formatJalaliLong, toPersianDigits } from './jalali.js';
import { emitEvent } from './events.js';
import { publicBaseUrl } from './seo.js';
import { appointmentToken } from './tokens.js';

/**
 * @param {object} appointment خروجی serializeAppointment
 * @returns {Promise<Array<{target:string, ok:boolean, provider:string, dev?:boolean, error?:string}>>}
 */
export async function notifyNewAppointment(appointment) {
  const cfg = smsSettings();

  // اعلان زندهٔ پنل: منشی بدون تازه‌سازی صفحه، نوبت تازه را می‌بیند
  try {
    emitEvent('appointment.created', {
      id: appointment?.id,
      trackingCode: appointment?.trackingCode,
      patient: appointment?.patient?.fullName || '',
      jalali: appointment?.jalaliLabel || '',
      time: appointment?.time ? toPersianDigits(appointment.time) : '',
      visitType: appointment?.visitTypeLabel || '',
      source: appointment?.source === 'manual' ? 'manual' : 'online',
    });
  } catch {
    /* اعلان نباید جریان رزرو را متوقف کند */
  }

  if (!appointment?.patient?.mobile) return [];

  const clinic = getSetting('clinic');
  const vars = {
    doctor: clinic.doctorName || 'پزشک',
    name: appointment.patient.fullName || 'بیمار',
    firstName: appointment.patient.firstName || '',
    age: appointment.patient.age ?? '—',
    mobile: appointment.patient.mobile,
    jalali: appointment.jalaliLabel || formatJalaliLong(appointment.date),
    time: appointment.time,
    complaint: appointment.complaint || '—',
    tracking: appointment.trackingCode,
    clinic: clinic.address || '',
    calendarLink: appointment.trackingCode
      ? `${publicBaseUrl()}/api/appointments/${appointment.trackingCode}/calendar.ics?t=${appointmentToken(appointment.trackingCode, 'calendar')}`
      : '',
  };

  const results = [];

  // پیام به شمارهٔ مطب/منشی
  if (cfg.notifyMobile) {
    const sent = await sendSms({
      to: cfg.notifyMobile,
      text: buildMessage('clinic', vars),
      purpose: 'clinic',
      appointmentId: appointment.id,
    });
    results.push({ target: 'clinic', ...sent });
  }

  // پیام تأیید به بیمار (با لینک افزودن به تقویم، اگر موجود باشد)
  if (cfg.sendConfirmation !== false) {
    const sent = await sendSms({
      to: appointment.patient.mobile,
      text: `${buildMessage('booking', vars)}${vars.calendarLink ? `\nافزودن به تقویم: ${vars.calendarLink}` : ''}`,
      purpose: 'booking',
      appointmentId: appointment.id,
    });
    results.push({ target: 'patient', ...sent });
  }

  return results;
}