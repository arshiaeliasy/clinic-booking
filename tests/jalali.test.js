import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toJalali,
  toGregorian,
  jalCal,
  jalaliMonthLength,
  iranWeekdayOfISO,
  jalaliMonthGrid,
  formatMinutes,
  parseTimeToMinutes,
  addDaysISO,
  diffDaysISO,
  toPersianDigits,
  toEnglishDigits,
  parseJalaliString,
  formatJalaliShort,
} from '../server/lib/jalali.js';

test('نقاط مرجع شناخته‌شده', () => {
  // نوروز ۱۴۰۳ = ۲۰ مارس ۲۰۲۴ (سال کبیسه ۱۴۰۳)
  assert.deepEqual(toJalali(2024, 3, 20), { jy: 1403, jm: 1, jd: 1 });
  assert.deepEqual(toGregorian(1403, 1, 1), { gy: 2024, gm: 3, gd: 20 });
  // ۱۴۰۳ کبیسه است: اسفند ۳۰ روز
  assert.equal(jalaliMonthLength(1403, 12), 30);
  assert.deepEqual(toGregorian(1403, 12, 30), { gy: 2025, gm: 3, gd: 20 });
  // نوروز ۱۴۰۴ = ۲۱ مارس ۲۰۲۵
  assert.deepEqual(toGregorian(1404, 1, 1), { gy: 2025, gm: 3, gd: 21 });
  assert.equal(jalaliMonthLength(1404, 12), 29);
  // نوروز ۱۴۰۵ = ۲۱ مارس ۲۰۲۶
  assert.deepEqual(toGregorian(1405, 1, 1), { gy: 2026, gm: 3, gd: 21 });
});

test('رفت و برگشت تبدیل برای ۱۲ سال پیوسته (۴۳۸۳ روز)', () => {
  let iso = '2015-01-01';
  for (let i = 0; i < 4383; i += 1) {
    const [y, m, d] = iso.split('-').map(Number);
    const j = toJalali(y, m, d);
    const back = toGregorian(j.jy, j.jm, j.jd);
    assert.deepEqual(
      back,
      { gy: y, gm: m, gd: d },
      `رفت‌وبرگشت ناموفق برای ${iso} → ${j.jy}/${j.jm}/${j.jd}`
    );
    assert.ok(j.jm >= 1 && j.jm <= 12);
    assert.ok(j.jd >= 1 && j.jd <= jalaliMonthLength(j.jy, j.jm));
    iso = addDaysISO(iso, 1);
  }
});

test('روز هفته ایرانی', () => {
  // ۲۰ مارس ۲۰۲۴ چهارشنبه بود → ایندکس ایرانی ۴
  assert.equal(new Date('2024-03-20T00:00:00Z').getUTCDay(), 3);
  assert.equal(iranWeekdayOfISO('2024-03-20'), 4);
  // ۲۱ مارس ۲۰۲۵ جمعه بود (ایندکس ایرانی ۶)
  assert.equal(new Date('2025-03-21T00:00:00Z').getUTCDay(), 5);
  assert.equal(iranWeekdayOfISO('2025-03-21'), 6);
  // ۴ دسامبر ۲۰۲۶ جمعه
  assert.equal(iranWeekdayOfISO('2026-12-04'), 6);
});

test('شبکه ماه شمسی با شروع شنبه', () => {
  const weeks = jalaliMonthGrid(1405, 9);
  assert.ok(weeks.every((w) => w.length === 7));
  const flat = weeks.flat().filter(Boolean);
  assert.equal(flat.length, 30); // آذر ۳۰ روز
  const first = weeks[0].indexOf(1);
  // ۱ آذر ۱۴۰۵ = ۲۲ نوامبر ۲۰۲۶ (یکشنبه)
  assert.equal(iranWeekdayOfISO('2026-11-22'), 1);
  assert.equal(first, 1);
});

test('کمکی‌های زمان و ارقام', () => {
  assert.equal(formatMinutes(960), '16:00');
  assert.equal(formatMinutes(1200), '20:00');
  assert.equal(parseTimeToMinutes('۱۶:۳۰'), 990);
  assert.equal(parseTimeToMinutes('24:00'), null);
  assert.equal(diffDaysISO('2026-11-22', '2026-12-02'), 10);
  assert.equal(toPersianDigits('2026'), '۲۰۲۶');
  assert.equal(toEnglishDigits('۱۴۰۵/۰۹/۱۲'), '1405/09/12');
  assert.deepEqual(parseJalaliString('۱۴۰۵/۰۹/۱۲'), { jy: 1405, jm: 9, jd: 12 });
  assert.equal(parseJalaliString('1405/13/01'), null);
  assert.equal(parseJalaliString('1404/12/30'), null); // ۱۴۰۴ کبیسه نیست
  assert.equal(formatJalaliShort('2026-12-04'), '۱۴۰۵/۰۹/۱۳');
});

test('jalCal محدوده سال‌ها', () => {
  assert.equal(jalCal(1404).leap !== 0, true);
  assert.equal(jalCal(1403).leap, 0);
});