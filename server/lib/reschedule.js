/**
 * جابه‌جایی نوبت توسط بیمار (بدون لغو و رزرو دوباره).
 * ساعت قبلی آزاد و ساعت جدید اشغال می‌شود؛ همه در یک تراکنش با بررسی دوباره.
 */
import { getDB, getSetting, transaction, isoNow } from '../db.js';
import { HttpError } from './http.js';
import { evaluateDay, checkSlotFree } from './slots.js';
import { serializeAppointment } from './appointments.js';
import { logAudit } from './audit.js';
import { parseISODate } from './jalali.js';

function rawByCode(code) {
  return getDB()
    .prepare(
      `SELECT a.*, p.first_name, p.last_name, p.mobile
         FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.tracking_code = ?`
    )
    .get(String(code || '').toUpperCase());
}

const digits = (v) => String(v || '').replace(/\D/g, '');
export function mobileMatches(stored, input) {
  const value = digits(stored);
  const given = digits(input);
  if (!value || given.length < 4) return false;
  return value.endsWith(given) || value.startsWith(given);
}

/**
 * @param {string} code کد پیگیری
 * @param {{mobile:string, date:string, startMinute:number, now:object}} opts
 */
export function rescheduleAppointment(code, { mobile, date, startMinute, now }) {
  const row = rawByCode(code);
  if (!row) throw new HttpError(404, 'نوبتی با این کد پیگیری پیدا نشد.');
  if (!mobileMatches(row.mobile, mobile) && !mobileMatches(row.booker_mobile, mobile)) {
    throw new HttpError(404, 'نوبتی با این کد پیگیری پیدا نشد.');
  }

  const booking = getSetting('booking');
  if (booking.allowReschedule === false) {
    throw new HttpError(409, 'جابه‌جایی نوبت آنلاین غیرفعال است؛ لطفاً با مطب تماس بگیرید.');
  }
  if (row.status === 'cancelled') throw new HttpError(409, 'این نوبت لغو شده است و قابل جابه‌جایی نیست.');
  if (row.status === 'done') throw new HttpError(409, 'این نوبت انجام شده است.');
  if (row.appointment_date < now.iso) throw new HttpError(409, 'نوبت گذشته قابل جابه‌جایی نیست.');

  const maxMovesRaw = Number(booking.maxReschedules);
  const maxMoves = Number.isFinite(maxMovesRaw) ? Math.max(0, maxMovesRaw) : 2;
  if (Number(row.reschedule_count) >= maxMoves) {
    throw new HttpError(409, `این نوبت ${maxMoves} بار جابه‌جا شده است؛ برای جابه‌جایی بیشتر با مطب تماس بگیرید.`);
  }

  if (!parseISODate(date)) throw new HttpError(422, 'تاریخ انتخابی معتبر نیست.');
  const start = Number(startMinute);
  if (!Number.isInteger(start) || start < 0 || start > 1439) {
    throw new HttpError(422, 'ساعت انتخابی معتبر نیست.');
  }
  if (date === row.appointment_date && start === row.start_minute) {
    throw new HttpError(422, 'همین روز و ساعت را انتخاب کرده‌اید.');
  }

  const duration = Number(row.duration_min) || 20;

  try {
    return transaction((db) => {
      const fresh = evaluateDay(date, now);
      if (!fresh.open) throw new HttpError(409, fresh.closedReason || 'مطب در این روز تعطیل است.');
      if (!fresh.inWindow) {
        throw new HttpError(409, `جابه‌جایی فقط تا ${booking.maxAdvanceDays} روز آینده امکان‌پذیر است.`);
      }
      const free = checkSlotFree(fresh, start, duration);
      if (!free.ok) throw new HttpError(409, free.message);

      db.prepare(
        `UPDATE appointments
            SET appointment_date = ?, start_minute = ?, reminder_stage = '',
                reschedule_count = reschedule_count + 1, updated_at = ?
          WHERE id = ?`
      ).run(date, start, isoNow(), row.id);

      const updated = db
        .prepare(
          `SELECT a.*, p.first_name, p.last_name, p.mobile, p.national_code, p.age, p.notes AS patient_notes
             FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?`
        )
        .get(row.id);

      logAudit({
        actor: `${row.first_name || ''} ${row.last_name || ''}`.trim() || 'بیمار',
        role: 'patient',
        action: 'appointment.status',
        entity: 'appointment',
        entityId: row.id,
        detail: `جابه‌جایی نوبت از ${row.appointment_date} به ${date}`,
      });

      return serializeAppointment(updated);
    });
  } catch (err) {
    if (/UNIQUE constraint/i.test(String(err.message))) {
      throw new HttpError(409, 'این ساعت هم‌اکنون توسط بیمار دیگری رزرو شده است.');
    }
    throw err;
  }
}