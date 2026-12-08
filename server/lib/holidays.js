/**
 * تعطیلات رسمی ایران.
 *
 * فقط تعطیلات **ثابت شمسی** اینجا فهرست شده‌اند (تاریخشان هر سال یکسان است).
 * تعطیلات قمری (تاسوعا، عاشورا، رمضان، عید فطر، قربان، غدیر، اربعین، مبعث، میلاد و…) هر سال
 * جابه‌جا می‌شوند و باید از تقویم رسمی همان سال به‌صورت دستی (از صفحهٔ «تعطیلات و مرخصی») اضافه شوند.
 */
import { toGregorian, toJalali, formatISO } from './jalali.js';

export const SOLAR_HOLIDAYS = [
  { jm: 1, jd: 1, title: 'نوروز' },
  { jm: 1, jd: 2, title: 'نوروز' },
  { jm: 1, jd: 3, title: 'نوروز' },
  { jm: 1, jd: 4, title: 'نوروز' },
  { jm: 1, jd: 12, title: 'روز جمهوری اسلامی' },
  { jm: 1, jd: 13, title: 'روز طبیعت' },
  { jm: 3, jd: 14, title: 'رحلت امام خمینی' },
  { jm: 3, jd: 15, title: 'قیام ۱۵ خرداد' },
  { jm: 11, jd: 22, title: 'پیروزی انقلاب اسلامی' },
  { jm: 12, jd: 29, title: 'روز ملی شدن صنعت نفت' },
];

/** تاریخ شمسی → ISO میلادی */
export function jalaliDateISO(jy, jm, jd) {
  try {
    const g = toGregorian(Number(jy), Number(jm), Number(jd));
    if (!g || !g.gy) return null;
    return formatISO(new Date(Date.UTC(g.gy, g.gm - 1, g.gd)));
  } catch {
    return null;
  }
}

/**
 * فهرست تعطیلات ثابت برای چند سال شمسی.
 * @param {number[]} years
 */
export function fixedSolarHolidays(years = []) {
  const out = [];
  for (const jy of years) {
    for (const item of SOLAR_HOLIDAYS) {
      const iso = jalaliDateISO(jy, item.jm, item.jd);
      if (iso) out.push({ date: iso, jalali: { jy, jm: item.jm, jd: item.jd }, title: item.title });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** اگر این تاریخ تعطیل رسمی ثابت باشد، عنوانش را برمی‌گرداند */
export function holidayTitleFor(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!match) return '';
  const j = toJalali(Number(match[1]), Number(match[2]), Number(match[3]));
  if (!j) return '';
  const found = SOLAR_HOLIDAYS.find((h) => h.jm === j.jm && h.jd === j.jd);
  return found ? found.title : '';
}