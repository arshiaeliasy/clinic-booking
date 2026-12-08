/**
 * ثبت نوبت به‌صورت اتمیک — مرکز جلوگیری از Overbooking.
 * کل عملیات داخل یک تراکنش BEGIN IMMEDIATE انجام می‌شود و ایندکس یکتای
 * uniq_active_slot در دیتابیس، لایهٔ دوم محافظت است.
 */
import { getDB, getSetting, transaction, isoNow } from '../db.js';
import { HttpError } from './http.js';
import { makeTrackingCode } from './password.js';
import { evaluateDay, checkSlotFree } from './slots.js';
import { serializeAppointment } from './appointments.js';
import { upsertPatient } from './patients.js';
import { tehranNow } from './time.js';
import { parseISODate } from './jalali.js';

export function findVisitType(key) {
  return (getSetting('visitTypes') || []).find((t) => t.key === key) || null;
}

/**
 * @param {object} input  خروجی validateBookingInput
 * @param {object} opts   {date, startMinute, source, status, now, allowOverride, patientSession}
 */
export function createAppointment(input, opts = {}) {
  const now = opts.now || tehranNow();
  const source = opts.source === 'manual' ? 'manual' : 'online';

  const date = String(opts.date || '').trim();
  if (!parseISODate(date)) throw new HttpError(400, 'تاریخ انتخابی معتبر نیست.');

  const startMinute = Number(opts.startMinute);
  if (!Number.isInteger(startMinute) || startMinute < 0 || startMinute > 1439) {
    throw new HttpError(400, 'ساعت انتخابی معتبر نیست.');
  }

  const visitType = findVisitType(input.visitType);
  if (!visitType) throw new HttpError(400, 'نوع ویزیت انتخابی معتبر نیست.');

  const schedule = getSetting('schedule');
  const step = Number(schedule.slotMinutes) || 20;
  const slotsNeeded = Math.max(1, Number(visitType.slots) || 1);
  const duration = slotsNeeded * step;

  const booking = getSetting('booking');
  if (source === 'online' && booking.acceptOnline === false) {
    throw new HttpError(403, 'رزرو آنلاین موقتاً غیرفعال است. لطفاً تلفنی نوبت بگیرید.');
  }

  const day = evaluateDay(date, now);
  if (!day.open) throw new HttpError(409, day.closedReason || 'مطب در این روز تعطیل است.');
  if (!day.inWindow && !opts.allowOverride) {
    throw new HttpError(409, `رزرو آنلاین فقط تا ${booking.maxAdvanceDays} روز آینده امکان‌پذیر است.`);
  }

  // منشی می‌تواند نوبت گذشته را هم ثبت کند (ثبت سابقهٔ مراجعه)
  const allowPast = source === 'manual' && opts.allowOverride === true;

  const check = checkSlotFree(day, startMinute, duration, { allowPast });
  if (!check.ok) throw new HttpError(409, check.message);

  // اگر بیمار وارد حساب شده باشد، مشخصات رزروکننده از حساب او پر می‌شود
  const account = opts.patientSession || null;
  const bookerName = input.forSelf ? '' : input.bookerName || account?.fullName || '';
  const bookerMobile = input.forSelf ? '' : input.bookerMobile || account?.mobile || '';

  try {
    return transaction((db) => {
      // بازبینی داخل تراکنش (جلوگیری از رزرو هم‌زمان دو درخواست)
      const fresh = evaluateDay(date, now);
      const recheck = checkSlotFree(fresh, startMinute, duration, { allowPast });
      if (!recheck.ok) throw new HttpError(409, recheck.message);

      const stamp = isoNow();
      const patient = upsertPatient({
        mobile: input.mobile,
        firstName: input.firstName,
        lastName: input.lastName,
        age: input.age,
        nationalCode: input.nationalCode,
      });

      let trackingCode = makeTrackingCode();
      for (let i = 0; i < 6; i += 1) {
        const exists = db.prepare('SELECT 1 AS x FROM appointments WHERE tracking_code = ?').get(trackingCode);
        if (!exists) break;
        trackingCode = makeTrackingCode();
      }

      const status = source === 'manual' ? opts.status || 'confirmed' : 'pending';

      const res = db
        .prepare(
          `INSERT INTO appointments
            (tracking_code, patient_id, appointment_date, start_minute, duration_min, visit_type,
             status, source, booked_for_self, booker_name, booker_mobile, complaint, note, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          trackingCode,
          patient.id,
          date,
          startMinute,
          duration,
          visitType.key,
          status,
          source,
          input.forSelf ? 1 : 0,
          bookerName,
          bookerMobile,
          input.complaint || '',
          input.note || '',
          stamp,
          stamp
        );

      const row = db
        .prepare(
          `SELECT a.*, p.first_name, p.last_name, p.mobile, p.national_code, p.age, p.notes AS patient_notes
             FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?`
        )
        .get(Number(res.lastInsertRowid));

      return serializeAppointment(row);
    });
  } catch (err) {
    // لایهٔ دوم محافظت: اگر قید یکتای دیتابیس هم‌زمانی را گرفت
    if (/UNIQUE constraint/i.test(String(err.message))) {
      throw new HttpError(409, 'این ساعت هم‌اکنون توسط بیمار دیگری رزرو شده است.');
    }
    throw err;
  }
}