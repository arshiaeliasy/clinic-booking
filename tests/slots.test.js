/**
 * تست واحد موتور اسلات‌ها با زمان قطعی (بدون وابستگی به ساعت واقعی).
 *   node tests/slots.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-slots-'));
process.env.CLINIC_DB = path.join(tmpDir, 'slots.db');

const { openDB, closeDB, getSetting, setSetting } = await import('../server/db.js');
const { evaluateDay, checkSlotFree } = await import('../server/lib/slots.js');

openDB();

// تنظیمات پایه: شنبه تا پنجشنبه، ۱۶:۰۰ تا ۲۰:۰۰، اسلات ۲۰ دقیقه
const baseSchedule = { workDays: [0, 1, 2, 3, 4, 5], startMinute: 960, endMinute: 1200, slotMinutes: 20 };
setSetting('schedule', baseSchedule);
setSetting('booking', { maxAdvanceDays: 45, minNoticeMinutes: 30, acceptOnline: true, allowSameDay: true });

const SAT = '2026-12-05'; // شنبه
const FRI = '2026-12-04'; // جمعه
const NOW = { iso: '2026-12-04', minuteOfDay: 600, weekday: 5 };

function reset() {
  const db = openDB();
  db.exec('DELETE FROM appointments');
  db.exec('DELETE FROM closures');
  db.exec('DELETE FROM patients');
  setSetting('schedule', baseSchedule);
  setSetting('booking', { maxAdvanceDays: 45, minNoticeMinutes: 30, acceptOnline: true, allowSameDay: true });
}

function book(date, startMinute, duration = 20, status = 'confirmed', visitType = 'followup') {
  const db = openDB();
  const stamp = new Date().toISOString();
  const p = db
    .prepare('INSERT INTO patients (first_name, last_name, mobile, national_code, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
    .run('ت', 'ت', '09120000000', null, '', stamp, stamp);
  db.prepare(
    `INSERT INTO appointments (tracking_code, patient_id, appointment_date, start_minute, duration_min, visit_type, status, source, booked_for_self, booker_name, booker_mobile, note, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,'manual',1,'','','',?,?)`
  ).run(`T${Math.random().toString(36).slice(2, 9).toUpperCase()}`, Number(p.lastInsertRowid), date, startMinute, duration, visitType, status, stamp, stamp);
}

test.beforeEach(reset);

test('جمعه تعطیل و شنبه باز است', () => {
  const fri = evaluateDay(FRI, NOW);
  assert.equal(fri.open, false);
  assert.equal(fri.closedReason, 'تعطیل هفتگی');
  assert.ok(fri.slots.every((s) => s.status === 'closed'));

  const sat = evaluateDay(SAT, NOW);
  assert.equal(sat.open, true);
  assert.equal(sat.slots.length, 12);
  assert.equal(sat.slots[0].time, '16:00');
  assert.equal(sat.slots.at(-1).time, '19:40');
  assert.ok(sat.slots.every((s) => s.status === 'free'));
});

test('تغییر مدت اسلات، شبکه را عوض می‌کند', () => {
  setSetting('schedule', { ...baseSchedule, slotMinutes: 30 });
  const day = evaluateDay(SAT, NOW);
  assert.equal(day.slots.length, 8);
  assert.equal(day.slots[1].time, '16:30');
});

test('نوبت موجود فقط همان اسلات را اشغال می‌کند', () => {
  book(SAT, 960, 20);
  const day = evaluateDay(SAT, NOW);
  assert.equal(day.slots[0].status, 'booked');
  assert.equal(day.slots[1].status, 'free');
  assert.equal(day.counts.booked, 1);
  assert.equal(day.counts.free, 11);
});

test('نوبت بلند (۴۰ دقیقه‌ای) دو اسلات را اشغال می‌کند', () => {
  book(SAT, 960, 40);
  const day = evaluateDay(SAT, NOW);
  assert.equal(day.slots[0].status, 'booked');
  assert.equal(day.slots[1].status, 'booked');
  assert.equal(day.slots[2].status, 'free');
});

test('نوبت لغوشده اسلات را آزاد می‌کند', () => {
  book(SAT, 960, 20, 'cancelled');
  const day = evaluateDay(SAT, NOW);
  assert.equal(day.slots[0].status, 'free');
});

test('تعطیلی ساعتی فقط بازهٔ خودش را می‌بندد', () => {
  openDB().prepare('INSERT INTO closures (date, start_minute, end_minute, reason, created_at) VALUES (?,?,?,?,?)').run(SAT, 1020, 1080, 'جلسه', new Date().toISOString());
  const day = evaluateDay(SAT, NOW);
  assert.equal(day.open, true);
  const closed = day.slots.filter((s) => s.status === 'closed');
  assert.equal(closed.length, 3);
  assert.deepEqual(closed.map((s) => s.time), ['17:00', '17:20', '17:40']);
  assert.equal(closed[0].reason, 'جلسه');
});

test('تعطیلی کل روز، مطب را می‌بندد', () => {
  openDB().prepare('INSERT INTO closures (date, start_minute, end_minute, reason, created_at) VALUES (?,NULL,NULL,?,?)').run(SAT, 'مرخصی پزشک', new Date().toISOString());
  const day = evaluateDay(SAT, NOW);
  assert.equal(day.open, false);
  assert.equal(day.closedReason, 'مرخصی پزشک');
  const check = checkSlotFree(day, 960, 20);
  assert.equal(check.ok, false);
  assert.equal(check.status, 'closed');
});

test('روزهای گذشته کاملاً «گذشته» هستند', () => {
  const day = evaluateDay('2026-11-30', NOW);
  assert.equal(day.isPast, true);
  assert.ok(day.slots.every((s) => s.status === 'past'));
  assert.equal(checkSlotFree(day, 960, 20).status, 'past');
});

test('حداقل فاصلهٔ زمانی امروز رعایت می‌شود', () => {
  setSetting('booking', { maxAdvanceDays: 45, minNoticeMinutes: 60, acceptOnline: true, allowSameDay: true });
  const today = '2026-12-05';
  const now = { iso: today, minuteOfDay: 1000, weekday: 0 }; // ۱۶:۴۰
  const day = evaluateDay(today, now);
  // با ۶۰ دقیقه فاصله، تا ۱۷:۴۰ قابل رزرو نیست
  assert.equal(day.slots[0].time, '16:00');
  assert.equal(day.slots[0].status, 'past');
  const firstFree = day.slots.find((s) => s.status === 'free');
  assert.equal(firstFree.time, '17:40');
});

test('اگر رزرو همان‌روز غیرفعال باشد، امروز قابل رزرو نیست', () => {
  setSetting('booking', { maxAdvanceDays: 45, minNoticeMinutes: 0, acceptOnline: true, allowSameDay: false });
  const day = evaluateDay(SAT, { iso: SAT, minuteOfDay: 600, weekday: 0 });
  const check = checkSlotFree(day, 960, 20);
  assert.equal(check.ok, false);
  assert.match(check.message, /امروز/);
});

test('سقف روزهای آینده اعمال می‌شود', () => {
  setSetting('booking', { maxAdvanceDays: 10, minNoticeMinutes: 0, acceptOnline: true, allowSameDay: true });
  const near = evaluateDay('2026-12-14', NOW);
  const far = evaluateDay('2026-12-20', NOW);
  assert.equal(near.inWindow, true);
  assert.equal(far.inWindow, false);
  assert.equal(checkSlotFree(far, 960, 20).status, 'window');
});

test('ویزیت دو‌اسلاتی در انتهای وقت جا نمی‌شود', () => {
  const day = evaluateDay(SAT, NOW);
  const lastStart = day.slots.at(-1).start;
  const check = checkSlotFree(day, lastStart, 40);
  assert.equal(check.ok, false);
  assert.match(check.message, /کافی نیست/);

  const ok = checkSlotFree(day, 960, 40);
  assert.equal(ok.ok, true);
});

test('نوع ویزیت دو‌اسلاتی، اسلات دوم را برای دیگران می‌بندد', () => {
  book(SAT, 960, 40);
  const day = evaluateDay(SAT, NOW);
  assert.equal(checkSlotFree(day, 980, 20).status, 'taken');
  assert.equal(checkSlotFree(day, 1000, 20).ok, true);
});

test('اگر هیچ روز کاری فعال نباشد، همه‌چیز بسته است', () => {
  setSetting('schedule', { ...baseSchedule, workDays: [] });
  const day = evaluateDay(SAT, NOW);
  assert.equal(day.open, false);
  assert.ok(day.slots.every((s) => s.status === 'closed'));
});

test('ساعت خارج از شبکه رد می‌شود', () => {
  const day = evaluateDay(SAT, NOW);
  assert.equal(checkSlotFree(day, 961, 20).status, 'invalid');
  assert.equal(checkSlotFree(day, 900, 20).status, 'invalid');
  assert.equal(checkSlotFree(day, 1180, 20).ok, true);
});

test.after(() => {
  closeDB();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});