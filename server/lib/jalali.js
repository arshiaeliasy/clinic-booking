/**
 * تبدیل تاریخ شمسی (جلالی) و میلادی — بدون هیچ وابستگی خارجی.
 * الگوریتم بر پایه محاسبات نجومی «jalaali-js» (MIT) است و هم در Node و هم در مرورگر کار می‌کند.
 */

const BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192,
  2262, 2324, 2394, 2456, 3178,
];

const div = (a, b) => ~~(a / b);
const mod = (a, b) => a - ~~(a / b) * b;

export const MONTHS = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];

/** روزهای هفته به ترتیب شنبه…جمعه (ایندکس ۰ = شنبه) */
export const WEEKDAYS = [
  'شنبه',
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنجشنبه',
  'جمعه',
];

export const WEEKDAYS_SHORT = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];

/** تبدیل روز هفته جاوااسکریپت (۰=یکشنبه) به ایندکس ایرانی (۰=شنبه) */
export function jsDayToIran(jsDay) {
  return (jsDay + 1) % 7;
}

export function iranDayToJs(iranDay) {
  return (iranDay + 6) % 7;
}

/**
 * اطلاعات سال جلالی: روز شروع (march) و سال کبیسه.
 * @param {number} jy
 * @param {boolean} [withoutLeap]
 */
export function jalCal(jy, withoutLeap = false) {
  const bl = BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0];
  let jump = 0;

  if (jy < jp || jy >= BREAKS[bl - 1]) {
    throw new RangeError(`سال جلالی نامعتبر است: ${jy}`);
  }

  for (let i = 1; i < bl; i += 1) {
    const jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }

  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (!withoutLeap) {
    if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
    let leap = mod(mod(n + 1, 33) - 1, 4);
    if (leap === -1) leap = 4;
    return { leap, gy, march };
  }

  return { gy, march };
}

export function isLeapJalaliYear(jy) {
  return jalCal(jy).leap === 0;
}

export function jalaliMonthLength(jy, jm) {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isLeapJalaliYear(jy) ? 30 : 29;
}

/** شماره روز مطلق از تاریخ میلادی (JDN) */
export function g2d(gy, gm, gd) {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

export function d2g(jdn) {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

export function j2d(jy, jm, jd) {
  const r = jalCal(jy, true);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

export function d2j(jdn) {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy, false);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;
  let jm;
  let jd;

  if (k >= 0) {
    if (k <= 185) {
      jm = 1 + div(k, 31);
      jd = mod(k, 31) + 1;
      return { jy, jm, jd };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }

  jm = 7 + div(k, 30);
  jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}

/** @returns {{jy:number, jm:number, jd:number}} */
export function toJalali(gy, gm, gd) {
  return d2j(g2d(gy, gm, gd));
}

/** @returns {{gy:number, gm:number, gd:number}} */
export function toGregorian(jy, jm, jd) {
  return d2g(j2d(jy, jm, jd));
}

const pad = (n) => String(n).padStart(2, '0');

/** «YYYY-MM-DD» میلادی → {y,m,d} (بدون وابستگی به منطقه زمانی) */
export function parseISODate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

export function formatISO(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** «YYYY-MM-DD» میلادی → آبجکت Date در UTC (برای محاسبات بدون خطای منطقه زمانی) */
export function isoToUTCDate(iso) {
  const p = parseISODate(iso);
  if (!p) return null;
  return new Date(Date.UTC(p.y, p.m - 1, p.d));
}

export function addDaysISO(iso, days) {
  const dt = isoToUTCDate(iso);
  if (!dt) return null;
  dt.setUTCDate(dt.getUTCDate() + days);
  return formatISO(dt);
}

export function diffDaysISO(a, b) {
  const da = isoToUTCDate(a);
  const db = isoToUTCDate(b);
  if (!da || !db) return 0;
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}

/** روز هفته ایرانی (۰=شنبه) برای یک تاریخ ISO میلادی */
export function iranWeekdayOfISO(iso) {
  const dt = isoToUTCDate(iso);
  return jsDayToIran(dt.getUTCDay());
}

/** نمایش فارسی تاریخ ISO میلادی: «۱۲ آذر ۱۴۰۵» */
export function formatJalaliLong(iso) {
  const p = parseISODate(iso);
  if (!p) return '';
  const j = toJalali(p.y, p.m, p.d);
  return `${toPersianDigits(j.jd)} ${MONTHS[j.jm - 1]} ${toPersianDigits(j.jy)}`;
}

/** نمایش کوتاه فارسی: «۱۴۰۵/۰۹/۱۲» */
export function formatJalaliShort(iso) {
  const p = parseISODate(iso);
  if (!p) return '';
  const j = toJalali(p.y, p.m, p.d);
  return formatJalaliNumeric(j.jy, j.jm, j.jd);
}

export function formatJalaliNumeric(jy, jm, jd) {
  return `${toPersianDigits(jy)}/${toPersianDigits(String(jm).padStart(2, '0'))}/${toPersianDigits(
    String(jd).padStart(2, '0')
  )}`;
}

export function toPersianDigits(input) {
  return String(input).replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

export function toEnglishDigits(input) {
  return String(input)
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

/** ساخت شمسی از رشته «۱۴۰۵/۰۹/۱۲» یا «1405-09-12» */
export function parseJalaliString(str) {
  const s = toEnglishDigits(String(str || '').trim());
  const m = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(s);
  if (!m) return null;
  const jy = Number(m[1]);
  const jm = Number(m[2]);
  const jd = Number(m[3]);
  if (jm < 1 || jm > 12) return null;
  if (jd < 1 || jd > jalaliMonthLength(jy, jm)) return null;
  return { jy, jm, jd };
}

/** شبکه ماه شمسی: آرایه‌ای از هفته‌ها، هر هفته ۷ خانه (شنبه…جمعه؛ خانه خالی = null) */
export function jalaliMonthGrid(jy, jm) {
  const firstIso = (() => {
    const g = toGregorian(jy, jm, 1);
    return `${g.gy}-${pad(g.gm)}-${pad(g.gd)}`;
  })();
  const daysInMonth = jalaliMonthLength(jy, jm);
  const offset = iranWeekdayOfISO(firstIso);

  const cells = [];
  for (let i = 0; i < offset; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** نمایش ساعت دقیقه‌ای: ۹۶۰ → «۱۶:۰۰» */
export function formatMinutes(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  return `${pad(div(m, 60))}:${pad(m % 60)}`;
}

export function parseTimeToMinutes(str) {
  const s = toEnglishDigits(String(str || '').trim());
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

export function todayISO(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function nowMinutes(now = new Date()) {
  return now.getHours() * 60 + now.getMinutes();
}