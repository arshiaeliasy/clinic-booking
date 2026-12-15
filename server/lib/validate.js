/** اعتبارسنجی ورودی‌ها و پاک‌سازی متن‌ها (سمت سرور، مستقل از فرانت‌اند) */

import { toEnglishDigits } from './jalali.js';

export function normalizeDigits(input) {
  return toEnglishDigits(String(input ?? '')).replace(/[\s\-()]/g, '');
}

/** تبدیل ایمن هر ورودی به رشته (برای فیلدهای حساس مثل رمز عبور) */
export function asString(value, maxLength = 500) {
  return typeof value === 'string' ? value.slice(0, maxLength) : '';
}

/**
 * عدد صحیح امن در بازهٔ [min, max] — برای limit/offset.
 * مقادیر غیرعددی، اعشاری، خارج از بازهٔ ایمن SQLite یا بی‌نهایت به min برمی‌گردند
 * تا هیچ‌وقت مقدار غیرقابل bind به درایور دیتابیس نرسد.
 */
export function clampInt(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  const int = Math.trunc(n);
  if (int < min) return min;
  if (int > max) return max;
  return int;
}

export function normalizeName(input) {
  return String(input ?? '')
    .replace(/[\u200b\u200e\u200f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isValidMobile(input) {
  const v = normalizeDigits(input);
  return /^09\d{9}$/.test(v);
}

/** الگوریتم رسمی اعتبارسنجی کد ملی ایران */
export function isValidNationalCode(input) {
  const code = normalizeDigits(input);
  if (!/^\d{10}$/.test(code)) return false;
  if (/^(\d)\1{9}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i += 1) sum += Number(code[i]) * (10 - i);
  const remainder = sum % 11;
  const check = Number(code[9]);
  return remainder < 2 ? check === remainder : check === 11 - remainder;
}

const NAME_RE = /^[\u0600-\u06FF\u200cA-Za-z][\u0600-\u06FF\u200cA-Za-z\s'.-]*$/;

export function isValidName(input) {
  const v = normalizeName(input);
  if (v.length < 2 || v.length > 40) return false;
  return NAME_RE.test(v);
}

export function cleanText(input, maxLength = 400) {
  return String(input ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/** مثل cleanText اما خطوط جدید (برای قالب پیامک) را نگه می‌دارد */
export function cleanMultiline(input, maxLength = 500) {
  return String(input ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength);
}

/**
 * اعتبارسنجی کامل فرم رزرو (عمومی و دستی).
 * @returns {{ok:boolean, errors:Record<string,string>, value:object}}
 */
export function validateBookingInput(
  body,
  { settings, requireNationalCode = false, requireAge = true, requireComplaint = true } = {}
) {
  const errors = {};

  const firstName = normalizeName(body?.firstName);
  const lastName = normalizeName(body?.lastName);
  const mobile = normalizeDigits(body?.mobile);
  const nationalCode = normalizeDigits(body?.nationalCode);
  const note = cleanText(body?.note, 300);
  const complaint = cleanText(body?.complaint, 240);
  const ageRaw = body?.age;
  const age = ageRaw === '' || ageRaw === null || ageRaw === undefined ? null : Number(ageRaw);
  const forSelfRaw = body?.forSelf;
  const forSelf = !(forSelfRaw === false || forSelfRaw === 0 || forSelfRaw === '0' || forSelfRaw === 'false');

  if (!isValidName(firstName)) errors.firstName = 'نام باید ۲ تا ۴۰ حرف فارسی باشد.';
  if (lastName && !isValidName(lastName)) errors.lastName = 'نام خانوادگی معتبر نیست.';
  if (!isValidMobile(mobile)) errors.mobile = 'شماره موبایل باید با ۰۹ شروع شود و ۱۱ رقم باشد.';

  if (requireAge) {
    if (!Number.isInteger(age) || age < 1 || age > 110) errors.age = 'سن را بین ۱ تا ۱۱۰ وارد کنید.';
  } else if (age !== null && (!Number.isInteger(age) || age < 1 || age > 110)) {
    errors.age = 'سن معتبر نیست.';
  }

  if (requireComplaint) {
    if (complaint.length < 3) errors.complaint = 'مشکل خود را کوتاه بنویسید (حداقل ۳ حرف).';
  }

  if (requireNationalCode) {
    if (!nationalCode) errors.nationalCode = 'کد ملی الزامی است.';
    else if (!isValidNationalCode(nationalCode)) errors.nationalCode = 'کد ملی وارد شده معتبر نیست.';
  } else if (nationalCode && !isValidNationalCode(nationalCode)) {
    errors.nationalCode = 'کد ملی وارد شده معتبر نیست.';
  }

  let bookerName = '';
  let bookerMobile = '';
  if (!forSelf) {
    bookerName = normalizeName(body?.bookerName);
    bookerMobile = normalizeDigits(body?.bookerMobile);
    if (!isValidName(bookerName)) errors.bookerName = 'نام رزروکننده را کامل وارد کنید.';
    if (!isValidMobile(bookerMobile)) errors.bookerMobile = 'موبایل رزروکننده معتبر نیست.';
  }

  const visitTypes = settings?.visitTypes || [];
  const visitType = String(body?.visitType || '').trim();
  if (!visitTypes.some((t) => t.key === visitType)) errors.visitType = 'نوع ویزیت را انتخاب کنید.';

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    value: {
      firstName,
      lastName,
      mobile,
      nationalCode,
      note,
      complaint,
      age: Number.isInteger(age) ? age : null,
      forSelf,
      bookerName,
      bookerMobile,
      visitType,
    },
  };
}