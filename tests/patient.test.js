/**
 * تست حساب بیمار: ورود با کد پیامکی، رزرو، نوبت‌های من و پیامک اطلاع‌رسانی.
 *   node tests/patient.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-patient-'));
process.env.CLINIC_DB = path.join(tmpDir, 'patient.db');
process.env.ADMIN_PASSWORD = 'SecretPass123';
process.env.RATE_BOOK_LIMIT = '1000';
process.env.RATE_TRACK_LIMIT = '1000';
process.env.RATE_API_LIMIT = '100000';
// در تست‌ها محدودیت ارسال مجدد کد و سقف‌ها بالا می‌رود تا ترتیب تست‌ها نشکند
process.env.OTP_RESEND_SECONDS = '0';
process.env.OTP_PHONE_MAX = '500';
process.env.OTP_IP_MAX = '500';
process.env.OTP_VERIFY_MAX = '500';
process.env.CLINIC_TEST_MODE = '1';

const { createServer } = await import('../server/index.js');
const { closeDB, getDB, setSetting, getSetting } = await import('../server/db.js');
const { resetRateLimits } = await import('../server/lib/ratelimit.js');

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const MOBILE = '09121112233';
let patientCookie = '';
let adminCookie = '';

async function call(pathname, { method = 'GET', body, cookie, raw } = {}) {
  const res = await fetch(base + pathname, {
    method,
    headers: {
      ...(body || raw ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, setCookie };
}

function tehranISO(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(date);
}

async function firstFreeSlot(offsetMinutes = 0) {
  const now = new Date();
  const from = tehranISO(now);
  const to = tehranISO(new Date(now.getTime() + 25 * 86400000));
  const res = await call(`/api/availability?from=${from}&to=${to}`);
  for (const day of res.data.days) {
    if (!day.open) continue;
    for (const slot of day.slots) {
      if (!slot.available) continue;
      // اگر قرار است چند دقیقه بعد از این اسلات رزرو شود، آن اسلات هم باید در
      // همان روز موجود و آزاد باشد (وگرنه ساعت در انتهای روز کاری بیرون می‌افتد).
      if (offsetMinutes > 0) {
        const shifted = day.slots.find((s) => s.start === slot.start + offsetMinutes);
        if (!shifted || !shifted.available) continue;
      }
      return { date: day.date, startMinute: slot.start };
    }
  }
  throw new Error('هیچ اسلات آزادی در بازهٔ جست‌وجو پیدا نشد');
}

/* ═══ ۱. درخواست کد ═══ */
test('درخواست کد ورود با شمارهٔ نامعتبر رد می‌شود', async () => {
  for (const mobile of ['12345', '08123456789', '', '۰۹۱۲']) {
    const res = await call('/api/patient/request-code', { method: 'POST', body: { mobile } });
    assert.equal(res.status, 422, mobile);
  }
});

test('درخواست کد معتبر + ارسال پیامک (حالت تست)', async () => {
  resetRateLimits();
  const res = await call('/api/patient/request-code', { method: 'POST', body: { mobile: MOBILE } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.sent, true);
  assert.match(String(res.data.devCode || ''), /^\d{6}$/, 'در حالت تست کد باید برگردد');
  assert.equal(res.data.smsSent, false, 'سرویس پیامک غیرفعال است');

  // شماره با فرمت‌های مختلف یکسان‌سازی می‌شود (۹۸+ و ۰۰۹۸)
  const alt = await call('/api/patient/request-code', { method: 'POST', body: { mobile: '+989121112233' } });
  assert.equal(alt.status, 200, 'شماره با پیش‌شمارهٔ بین‌المللی باید یکسان‌سازی شود');
});

test('محدودیت ارسال مجدد کد و سقف شماره اعمال می‌شود', async () => {
  const { config } = await import('../server/config.js');
  const oldResend = config.otp.resendSeconds;
  const oldMax = config.otp.phoneMax;
  try {
    config.otp.resendSeconds = 120;
    const first = await call('/api/patient/request-code', { method: 'POST', body: { mobile: '09127770001' } });
    assert.equal(first.status, 200);
    const again = await call('/api/patient/request-code', { method: 'POST', body: { mobile: '09127770001' } });
    assert.equal(again.status, 429, 'ارسال مجدد فوری باید محدود شود');

    config.otp.resendSeconds = 0;
    config.otp.phoneMax = 2;
    resetRateLimits();
    const phone = '09127770002';
    const a = await call('/api/patient/request-code', { method: 'POST', body: { mobile: phone } });
    const b = await call('/api/patient/request-code', { method: 'POST', body: { mobile: phone } });
    const c = await call('/api/patient/request-code', { method: 'POST', body: { mobile: phone } });
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(c.status, 429, 'سقف ارسال برای یک شماره');
  } finally {
    config.otp.resendSeconds = oldResend;
    config.otp.phoneMax = oldMax;
    resetRateLimits();
  }
});

/* ═══ ۲. بررسی کد ═══ */
test('کد اشتباه پذیرفته نمی‌شود و تعداد تلاش کم می‌شود', async () => {
  const res = await call('/api/patient/verify-code', {
    method: 'POST',
    body: { mobile: MOBILE, code: '000000' },
  });
  assert.equal(res.status, 422);
  assert.match(res.data.error, /درست نیست/);
  assert.ok(res.data.details?.code, 'تعداد تلاش باقی‌مانده باید اعلام شود');
});

test('ورود با کد درست، حساب بیمار را می‌سازد', async () => {
  resetRateLimits();
  const req = await call('/api/patient/request-code', { method: 'POST', body: { mobile: MOBILE } });
  const code = req.data.devCode;
  const res = await call('/api/patient/verify-code', {
    method: 'POST',
    body: { mobile: MOBILE, code, firstName: 'زهرا', age: 34 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.isNew, true);
  assert.equal(res.data.patient.firstName, 'زهرا');
  assert.equal(res.data.patient.age, 34);
  assert.match(res.setCookie || '', /clinic_patient=/);
  assert.match(res.setCookie || '', /HttpOnly/);
  patientCookie = (res.setCookie || '').split(';')[0];
});

test('کد یک‌بارمصرف است', async () => {
  const req = await call('/api/patient/request-code', { method: 'POST', body: { mobile: MOBILE } });
  const code = req.data.devCode;
  const first = await call('/api/patient/verify-code', { method: 'POST', body: { mobile: MOBILE, code } });
  assert.equal(first.status, 200);
  const second = await call('/api/patient/verify-code', { method: 'POST', body: { mobile: MOBILE, code } });
  assert.equal(second.status, 422, 'کد مصرف‌شده نباید دوباره کار کند');
});

test('پروفایل من برگردانده می‌شود', async () => {
  const res = await call('/api/patient/me', { cookie: patientCookie });
  assert.equal(res.status, 200);
  assert.equal(res.data.patient.mobile, MOBILE);
  assert.equal(res.data.patient.firstName, 'زهرا');

  const anon = await call('/api/patient/me');
  assert.equal(anon.status, 200);
  assert.equal(anon.data.patient, null);
});

/* ═══ ۳. رزرو با حساب بیمار ═══ */
test('رزرو با فیلدهای نام/موبایل/سن/مشکل/کد ملی', async () => {
  const slot = await firstFreeSlot();
  const res = await call('/api/appointments', {
    method: 'POST',
    cookie: patientCookie,
    body: {
      firstName: 'زهرا',
      mobile: MOBILE,
      age: 34,
      nationalCode: '0012345679',
      complaint: 'گلودرد و تب از دو روز پیش',
      visitType: 'first',
      forSelf: true,
      ...slot,
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.appointment.complaint, 'گلودرد و تب از دو روز پیش');
  assert.match(res.data.appointment.trackingCode, /^[A-Z0-9]{8}$/);
  globalThis.__tracking = res.data.appointment.trackingCode;
});

test('فیلدهای اجباری جدید اعتبارسنجی می‌شوند', async () => {
  const slot = await firstFreeSlot(20);
  const base = { firstName: 'زهرا', mobile: MOBILE, visitType: 'first', forSelf: true, nationalCode: '0012345679', ...slot };

  const noAge = await call('/api/appointments', { method: 'POST', body: { ...base, complaint: 'سردرد' } });
  assert.equal(noAge.status, 422);
  assert.ok(noAge.data.details.age);

  const badAge = await call('/api/appointments', {
    method: 'POST',
    body: { ...base, age: 200, complaint: 'سردرد' },
  });
  assert.equal(badAge.status, 422);
  assert.ok(badAge.data.details.age);

  const noComplaint = await call('/api/appointments', { method: 'POST', body: { ...base, age: 30 } });
  assert.equal(noComplaint.status, 422);
  assert.ok(noComplaint.data.details.complaint);

  // کد ملی الزامی است
  const noNc = await call('/api/appointments', {
    method: 'POST',
    body: { ...base, nationalCode: '', age: 30, complaint: 'درد گوش' },
  });
  assert.equal(noNc.status, 422);
  assert.ok(noNc.data.details.nationalCode, 'نبود کد ملی باید خطا بدهد');

  const badNc = await call('/api/appointments', {
    method: 'POST',
    body: { ...base, nationalCode: '1234567890', age: 30, complaint: 'درد گوش' },
  });
  assert.equal(badNc.status, 422);
  assert.ok(badNc.data.details.nationalCode);

  const ok = await call('/api/appointments', {
    method: 'POST',
    cookie: patientCookie,
    body: { ...base, age: 30, complaint: 'درد گوش', startMinute: slot.startMinute + 20 },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
});

test('نوبت‌های من شامل رزروهای خودم و رزروهای به‌نام دیگری است', async () => {
  const slot = await firstFreeSlot();
  const bookedForOther = await call('/api/appointments', {
    method: 'POST',
    cookie: patientCookie,
    body: {
      firstName: 'حسین',
      mobile: '09129998877',
      age: 7,
      nationalCode: '4400000001',
      complaint: 'درد گوش کودک',
      visitType: 'first',
      forSelf: false,
      ...slot,
    },
  });
  // رزروکننده از حساب کاربر پر می‌شود
  assert.equal(bookedForOther.status, 200);
  assert.equal(bookedForOther.data.appointment.patientName, 'حسین');

  const mine = await call('/api/patient/appointments', { cookie: patientCookie });
  assert.equal(mine.status, 200);
  const codes = mine.data.appointments.map((a) => a.trackingCode);
  assert.ok(codes.includes(globalThis.__tracking), 'رزرو خودم باید دیده شود');
  assert.ok(codes.includes(bookedForOther.data.appointment.trackingCode), 'رزرو به‌نام دیگری هم باید دیده شود');

  const anon = await call('/api/patient/appointments');
  assert.equal(anon.status, 401);
});

test('ویرایش پروفایل', async () => {
  const bad = await call('/api/patient/profile', {
    method: 'PATCH',
    cookie: patientCookie,
    body: { firstName: 'A', age: 40 },
  });
  assert.equal(bad.status, 422);

  const ok = await call('/api/patient/profile', {
    method: 'PATCH',
    cookie: patientCookie,
    body: { firstName: 'زهرا', lastName: 'محمدی', age: 35 },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.patient.lastName, 'محمدی');
  assert.equal(ok.data.patient.age, 35);
  assert.equal(ok.data.patient.profileComplete, true);
});

/* ═══ ۴. پیامک ═══ */
test('رزرو، پیامک تأیید برای بیمار ثبت می‌کند', async () => {
  const rows = getDB().prepare("SELECT * FROM sms_log WHERE purpose = 'booking' ORDER BY id DESC").all();
  assert.ok(rows.length >= 1, 'پیامک تأیید باید در تاریخچه باشد');
  assert.match(rows[0].text, /ثبت شد/);
  assert.equal(rows[0].status, 'logged');
});

test('پنل مدیریت: تنظیم شمارهٔ مطب و دریافت پیامک رزرو', async () => {
  const login = await call('/api/admin/login', { method: 'POST', body: { password: 'SecretPass123' } });
  assert.equal(login.status, 200);
  adminCookie = (login.setCookie || '').split(';')[0];

  const settings = await call('/api/admin/settings', { cookie: adminCookie });
  assert.equal(settings.status, 200);
  assert.ok(settings.data.sms, 'تنظیمات پیامک باید برگردد');
  assert.equal(settings.data.sms.provider, 'console');

  const saved = await call('/api/admin/settings', {
    method: 'PUT',
    cookie: adminCookie,
    body: { sms: { notifyMobile: '09121234567', enabled: false, sendConfirmation: true } },
  });
  assert.equal(saved.status, 200);
  assert.ok(saved.data.saved.includes('sms'));

  const store = await call('/api/admin/settings', { cookie: adminCookie });
  assert.equal(store.data.sms.notifyMobile, '09121234567');

  // رزرو جدید → پیامک برای مطب
  const slot = await firstFreeSlot();
  const booking = await call('/api/appointments', {
    method: 'POST',
    body: {
      firstName: 'علی',
      mobile: '09123334455',
      age: 45,
      nationalCode: '0000000019',
      complaint: 'وزوز گوش',
      visitType: 'followup',
      forSelf: true,
      ...slot,
    },
  });
  assert.equal(booking.status, 200);

  await new Promise((r) => setTimeout(r, 400));
  const clinicSms = getDB().prepare("SELECT * FROM sms_log WHERE purpose = 'clinic' ORDER BY id DESC").all();
  assert.ok(clinicSms.length >= 1, 'پیامک اطلاع‌رسانی مطب باید ثبت شود');
  assert.match(clinicSms[0].text, /09123334455/);
  assert.match(clinicSms[0].text, /وزوز گوش/);
  assert.equal(clinicSms[0].phone, '09121234567');
});

test('ارسال پیامک آزمایشی از پنل', async () => {
  const bad = await call('/api/admin/sms/test', { method: 'POST', cookie: adminCookie, body: { to: '123' } });
  assert.equal(bad.status, 422);

  const ok = await call('/api/admin/sms/test', {
    method: 'POST',
    cookie: adminCookie,
    body: { to: '09121110000', text: 'تست {time}' },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.result.ok, true);
  assert.equal(ok.data.result.provider, 'console');

  const log = await call('/api/admin/sms/log', { cookie: adminCookie });
  assert.equal(log.status, 200);
  assert.ok(log.data.log.length >= 1);
  assert.equal(log.data.log[0].purpose, 'test');
});

test('سن و مشکل بیمار در APIهای پنل هم برمی‌گردد (نمای روز)', async () => {
  const list = await call('/api/admin/appointments?limit=10', { cookie: adminCookie });
  assert.equal(list.status, 200);
  const withAge = list.data.items.find((a) => a.patient.age);
  assert.ok(withAge, 'باید نوبتی با سن ثبت‌شده باشد');

  const overview = await call('/api/admin/overview?date=' + withAge.date, { cookie: adminCookie });
  assert.equal(overview.status, 200);
  const dayAppt = overview.data.day.appointments.find((a) => a.id === withAge.id);
  assert.ok(dayAppt, 'نوبت باید در نمای روز هم باشد');
  assert.equal(dayAppt.patient.age, withAge.patient.age, 'سن در نمای روز گم شده است');
  assert.ok(dayAppt.complaint !== undefined, 'مشکل بیمار هم باید برگردد');
});

test('پیامک بدون ورود مدیر قابل استفاده نیست', async () => {
  const res = await call('/api/admin/sms/test', { method: 'POST', body: { to: '09121110000' } });
  assert.equal(res.status, 401);
  const log = await call('/api/admin/sms/log');
  assert.equal(log.status, 401);
});

/* ═══ ۵. خروج ═══ */
test('خروج، نشست بیمار را باطل می‌کند', async () => {
  const out = await call('/api/patient/logout', { method: 'POST', cookie: patientCookie });
  assert.equal(out.status, 200);
  const after = await call('/api/patient/me', { cookie: patientCookie });
  assert.equal(after.data.patient, null);
  const list = await call('/api/patient/appointments', { cookie: patientCookie });
  assert.equal(list.status, 401);
});

test('دیتابیس ستون‌های جدید را دارد (مهاجرت)', () => {
  const cols = (t) => getDB().prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  assert.ok(cols('patients').includes('age'));
  assert.ok(cols('appointments').includes('complaint'));
  for (const table of ['otp_codes', 'patient_sessions', 'sms_log']) {
    assert.ok(cols(table).length > 0, `جدول ${table} ساخته نشده`);
  }
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  closeDB();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
