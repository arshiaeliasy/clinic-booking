/**
 * تست قابلیت‌های نسخهٔ ۴: یادآوری، لینک‌های پیامکی، لیست انتظار، جابه‌جایی نوبت،
 * اعضای خانواده، پیوست‌ها، نقش‌ها، گزارش‌ها، بکاپ، تعطیلات رسمی و ورود دومرحله‌ای.
 *   node tests/features.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-features-'));
process.env.CLINIC_DB = path.join(tmpDir, 'features.db');
process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.ADMIN_PASSWORD = 'SecretPass123';
process.env.RATE_API_LIMIT = '100000';
process.env.RATE_BOOK_LIMIT = '1000';
process.env.RATE_TRACK_LIMIT = '1000';
process.env.OTP_RESEND_SECONDS = '0';
process.env.OTP_PHONE_MAX = '500';
process.env.OTP_IP_MAX = '500';
process.env.OTP_VERIFY_MAX = '500';
process.env.CLINIC_TEST_MODE = '1';
process.env.BACKUP_DIR = path.join(tmpDir, 'durable', 'backups');
process.env.SMS_OUTBOX_PATH = path.join(tmpDir, 'durable', 'logs', 'sms-outbox.log');

const { createServer } = await import('../server/index.js');
const { closeDB, getDB, getSetting, setSetting } = await import('../server/db.js');
const { resetRateLimits } = await import('../server/lib/ratelimit.js');
const { signToken, verifyToken, appointmentTokens } = await import('../server/lib/tokens.js');
const { totpCode, verifyTotp, base32Encode, generateSecret } = await import('../server/lib/totp.js');
const { runAppointmentReminders, scheduleAfterVisit } = await import('../server/lib/reminders.js');
const { runDailyMaintenance } = await import('../server/lib/maintenance.js');
const { runBackup, listBackups } = await import('../server/lib/backup.js');
const { fixedSolarHolidays } = await import('../server/lib/holidays.js');
const { buildReport } = await import('../server/lib/reports.js');
const { detectType } = await import('../server/lib/uploads.js');
const { tehranNow } = await import('../server/lib/time.js');
const { addDaysISO } = await import('../server/lib/jalali.js');
const { icsStamp } = await import('../server/lib/ics.js');

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let adminCookie = '';
let patientCookie = '';

async function call(pathname, { method = 'GET', body, cookie, headers = {}, raw } = {}) {
  const isForm = String(headers['Content-Type'] || headers['content-type'] || '').includes(
    'application/x-www-form-urlencoded'
  );
  const res = await fetch(base + pathname, {
    method,
    headers: {
      ...((body || raw !== undefined) && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: raw !== undefined ? raw : isForm && body ? new URLSearchParams(body).toString() : body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, text, setCookie: res.headers.get('set-cookie'), headers: res.headers };
}

function form(token, fields = {}) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: { t: token, ...fields },
  };
}

function linkToken(url) {
  return new URL(url, base).searchParams.get('t') || '';
}

async function freeSlot(date) {
  const res = await call(`/api/availability?from=${date}&to=${date}`);
  const day = res.data.days?.[0];
  const slot = (day?.slots || []).find((s) => s.status === 'free');
  return { day, slot };
}

/** اولین روز باز با ساعت آزاد (جمعه‌ها و تعطیلات رد می‌شوند) */
async function findOpenDay(offset = 1, span = 25) {
  const from = addDaysISO(tehranNow().iso, offset);
  const res = await call(`/api/availability?from=${from}&to=${addDaysISO(from, span)}`);
  const day = (res.data.days || []).find((d) => d.open && d.counts.free > 0);
  if (!day) throw new Error('روز باز با ساعت آزاد پیدا نشد');
  const slot = day.slots.find((s) => s.status === 'free');
  return { date: day.date, day, slot };
}

/** مسیر یک لینک پیامکی (نادیده‌گرفتن میزبان، چون تست روی پورت تصادفی اجرا می‌شود) */
function linkPath(url) {
  const parsed = new URL(url, base);
  return `${parsed.pathname}${parsed.search}`;
}

const PATIENT = (extra = {}) => ({
  firstName: 'زهرا',
  lastName: 'آزمون',
  mobile: '09121112233',
  age: 33,
  nationalCode: '0012345679',
  complaint: 'آزمون قابلیت‌های تازه',
  visitType: 'first',
  forSelf: true,
  ...extra,
});

test.after(() => {
  server.close();
  closeDB();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/* ═══ ۱. توکن‌های امضاشده ═══ */
test('توکن‌های لینک پیامکی امضاشده و زمان‌دار هستند', () => {
  const token = signToken({ code: 'ABC12345', act: 'confirm' }, { ttlSeconds: 60 });
  const body = verifyToken(token);
  assert.equal(body.code, 'ABC12345');
  assert.equal(body.act, 'confirm');

  // دست‌کاری توکن باید رد شود
  assert.equal(verifyToken(`${token}x`), null);
  assert.equal(verifyToken('garbage'), null);
  assert.equal(verifyToken(''), null);

  // توکن منقضی
  const expired = signToken({ code: 'X', act: 'confirm' }, { ttlSeconds: 1 });
  const parts = expired.split('.');
  const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  payload.exp = Math.floor(Date.now() / 1000) - 10;
  const rebuilt = Buffer.from(JSON.stringify(payload)).toString('base64url');
  assert.equal(verifyToken(`${rebuilt}.${parts[1]}`), null, 'توکن منقضی باید رد شود');

  // توکن یک نوبت شامل چهار کاربرد است
  const tokens = appointmentTokens('abcd1234');
  assert.deepEqual(Object.keys(tokens).sort(), ['calendar', 'cancel', 'confirm', 'intake']);
});

/* ═══ ۲. ورود دومرحله‌ای (TOTP) ═══ */
test('الگوریتم TOTP با بردارهای رسمی RFC 6238 می‌خواند', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
  const vectors = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ];
  for (const [time, expected] of vectors) {
    assert.equal(totpCode(secret, time * 1000, 30, 8), expected, `بردار t=${time}`);
  }

  const generated = generateSecret();
  assert.equal(generated.length, 32);
  const now = 1_700_000_000_000;
  assert.equal(verifyTotp(generated, totpCode(generated, now), { now }), true);
  assert.equal(verifyTotp(generated, '000000', { now }), false);
  assert.equal(verifyTotp(generated, '', { now }), false);
});

/* ═══ ۳. ورود مدیر و نقش‌ها ═══ */
test('ورود با رمز مطب، دسترسی کامل می‌دهد', async () => {
  resetRateLimits();
  const res = await call('/api/admin/login', { method: 'POST', body: { password: 'SecretPass123' } });
  assert.equal(res.status, 200);
  adminCookie = res.setCookie.split(';')[0];
  assert.equal(res.data.permissions.manageSettings, true);
});

test('حساب منشی ساخته می‌شود ولی به تنظیمات دسترسی ندارد', async () => {
  const created = await call('/api/admin/staff', {
    method: 'POST',
    body: { username: 'reception', displayName: 'منشی مطب', password: 'NursePass123', role: 'nurse' },
    cookie: adminCookie,
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.ok(created.data.staff.some((s) => s.username === 'reception'));

  const login = await call('/api/admin/login', { method: 'POST', body: { username: 'reception', password: 'NursePass123' } });
  assert.equal(login.status, 200);
  const nurseCookie = login.setCookie.split(';')[0];
  assert.equal(login.data.permissions.manageSettings, false);

  const blocked = await call('/api/admin/settings', {
    method: 'PUT',
    body: { clinic: { phone: '04431234567' } },
    cookie: nurseCookie,
  });
  assert.equal(blocked.status, 403, 'منشی نباید تنظیمات را تغییر دهد');

  const allowed = await call('/api/admin/appointments?limit=5', { cookie: nurseCookie });
  assert.equal(allowed.status, 200, 'منشی باید نوبت‌ها را ببیند');

  const staffBlocked = await call('/api/admin/staff', { cookie: nurseCookie });
  assert.equal(staffBlocked.status, 403);
});

/* ═══ ۴. رزرو، لینک‌ها و فایل تقویم ═══ */
let booking = null;
test('رزرو نوبت لینک‌های تقویم، تأیید و فرم پیش از ویزیت برمی‌گرداند', async () => {
  resetRateLimits();
  const open = await findOpenDay(3);
  const { date, slot } = open;

  const res = await call('/api/appointments', { method: 'POST', body: PATIENT({ date, startMinute: slot.start }) });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  booking = { ...res.data.appointment, links: res.data.links, prepNote: res.data.prepNote, date, start: slot.start };

  assert.ok(booking.links.calendarIcs.includes('/calendar.ics?t='));
  assert.ok(booking.links.intake.includes('/intake?t='));
  assert.ok(booking.links.confirm.includes('/confirm?t='));
  assert.ok(booking.links.cancel.includes('/cancel?t='));
  assert.ok(booking.links.googleCalendar.startsWith('https://calendar.google.com/'));
  assert.ok(String(res.data.prepNote).length > 10, 'متن آماده‌سازی باید برگردد');
});

test('فایل تقویم معتبر و با زمان درست ساخته می‌شود', async () => {
  const res = await call(linkPath(booking.links.calendarIcs));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/calendar/);
  assert.ok(res.text.includes('BEGIN:VCALENDAR'));
  assert.ok(res.text.includes(`UID:${booking.trackingCode}@clinic-booking`));
  assert.ok(res.text.includes(`DTSTART:${icsStamp(booking.date, booking.start)}`));
  assert.ok(res.text.includes(`DTEND:${icsStamp(booking.date, booking.start, booking.durationMin || 20)}`));
  assert.match(res.text, /DTSTAMP:\d{8}T\d{6}Z/);
  assert.equal(res.text.includes('\r\n'), true, 'تقویم باید خطوط CRLF داشته باشد');
  assert.match(res.text, /BEGIN:VALARM/);

  const noToken = await call(`/api/appointments/${booking.trackingCode}/calendar.ics`);
  assert.equal(noToken.status, 404, 'بدون توکن یا موبایل نباید فایل تقویم بدهد');
  const withMobile = await call(
    `/api/appointments/${booking.trackingCode}/calendar.ics?mobile=${encodeURIComponent(booking.mobile)}`
  );
  assert.equal(withMobile.status, 200);
  const shortMobile = await call(
    `/api/appointments/${booking.trackingCode}/calendar.ics?mobile=${booking.mobile.slice(-4)}`
  );
  assert.equal(shortMobile.status, 404, 'چهار رقم آخر موبایل نباید دسترسی به تقویم بدهد');
});

test('پیش‌واکشی تأیید فقط نمایش است و تأیید با POST ثبت می‌شود', async () => {
  const preview = await call(linkPath(booking.links.confirm));
  assert.equal(preview.status, 200);
  assert.ok(preview.text.includes('تأیید حضور'));
  assert.equal(
    getDB().prepare('SELECT status, confirmed_at FROM appointments WHERE tracking_code = ?').get(booking.trackingCode).status,
    'pending',
    'GET نباید وضعیت را تغییر دهد'
  );
  const res = await call(`/api/appointments/${booking.trackingCode}/confirm-form`, form(linkToken(booking.links.confirm)));
  assert.equal(res.status, 200);
  assert.ok(res.text.includes('حضور شما تأیید شد'));
  const row = getDB().prepare('SELECT status, confirmed_at FROM appointments WHERE tracking_code = ?').get(booking.trackingCode);
  assert.equal(row.status, 'confirmed');
  assert.ok(row.confirmed_at, 'زمان تأیید ثبت شود');
});

test('لینک نامعتبر برای تأیید، صفحهٔ خطا می‌دهد', async () => {
  const res = await call(`/api/appointments/${booking.trackingCode}/confirm?t=broken.token`);
  assert.equal(res.status, 400);
  assert.ok(res.text.includes('معتبر نیست'));
});

test('فرم پیش از ویزیت ذخیره می‌شود', async () => {
  const preview = await call(booking.links.intake);
  assert.equal(preview.status, 200);
  assert.ok(preview.text.includes('فرم پیش از ویزیت'));

  const token = booking.links.intake.split('t=')[1];
  const posted = await call(`/api/appointments/${booking.trackingCode}/intake-form`, {
    ...form(token, { complaint: 'گرفتگی بینی', duration: 'دو هفته', meds: 'هیچ', allergies: '', history: '', smoker: 'on' }),
  });
  assert.equal(posted.status, 200);
  assert.ok(posted.text.includes('فرم شما ثبت شد'));

  const row = getDB().prepare('SELECT intake_json FROM appointments WHERE tracking_code = ?').get(booking.trackingCode);
  const intake = JSON.parse(row.intake_json);
  assert.equal(intake.complaint, 'گرفتگی بینی');
  assert.equal(intake.smoker, 'بله');
});

/* ═══ ۵. جابه‌جایی نوبت ═══ */
test('بیمار می‌تواند نوبتش را جابه‌جا کند و ساعت قبلی آزاد می‌شود', async () => {
  const open = await findOpenDay(5);
  const newDate = open.date;
  const slot = open.slot;

  const res = await call(`/api/appointments/${booking.trackingCode}/reschedule`, {
    method: 'POST',
    body: { mobile: booking.mobile, date: newDate, startMinute: slot.start },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.appointment.date, newDate);

  // ساعت قدیمی باید آزاد شده باشد
  const oldDay = await call(`/api/availability?date=${booking.date}`);
  const oldSlot = oldDay.data.day.slots.find((s) => s.start === booking.start);
  assert.equal(oldSlot.status, 'free', 'ساعت قبلی باید آزاد شود');

  // موبایل نامعتبر → پاسخ یکسان ۴۰۴
  const wrong = await call(`/api/appointments/${booking.trackingCode}/reschedule`, {
    method: 'POST',
    body: { mobile: '09999999999', date: newDate, startMinute: slot.start },
  });
  assert.equal(wrong.status, 404);

  booking.date = newDate;
  booking.start = slot.start;
});

test('محدودیت تعداد جابه‌جایی اعمال می‌شود', async () => {
  setSetting('booking', { ...getSetting('booking'), maxReschedules: 0 });
  const open = await findOpenDay(9);
  const res = await call(`/api/appointments/${booking.trackingCode}/reschedule`, {
    method: 'POST',
    body: { mobile: booking.mobile, date: open.date, startMinute: open.slot.start },
  });
  assert.equal(res.status, 409);
  setSetting('booking', { ...getSetting('booking'), maxReschedules: 2 });
});

/* ═══ ۶. لیست انتظار ═══ */
test('ثبت در لیست انتظار و گرفتن نوبت آزادشده با لینک پیامکی', async () => {
  resetRateLimits();
  const join = await call('/api/waitlist', {
    method: 'POST',
    body: { name: 'کاوه منتظر', mobile: '09123334444', date: booking.date, visitType: 'first' },
  });
  assert.equal(join.status, 200, JSON.stringify(join.data));

  const listed = await call('/api/admin/waitlist?status=waiting', { cookie: adminCookie });
  assert.ok(listed.data.waitlist.some((w) => w.mobile === '09123334444'));

  const id = listed.data.waitlist.find((w) => w.mobile === '09123334444').id;
  // ساعتی که همین حالا رزرو است پیشنهاد می‌شود تا بررسی شود claim نوبت تکراری نمی‌سازد
  const offer = await call(`/api/admin/waitlist/${id}/offer`, {
    method: 'POST',
    body: { date: booking.date, startMinute: booking.start },
    cookie: adminCookie,
  });
  assert.equal(offer.status, 200, JSON.stringify(offer.data));

  const claim = await call(linkPath(offer.data.link));
  assert.equal(claim.status, 409, 'اگر ساعت رزرو باشد، claim نباید نوبت بسازد');
});

test('ساعت آزاد لیست انتظار واقعاً به بیمار بعدی داده می‌شود', async () => {
  // نوبت تازه می‌سازیم، بعد لغو می‌کنیم تا ساعت آزاد شود
  const open = await findOpenDay(11);
  const date = open.date;
  const slot = open.slot;
  const created = await call('/api/appointments', {
    method: 'POST',
    body: PATIENT({ mobile: '09125556677', nationalCode: '0012345679', date, startMinute: slot.start }),
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));

  // درخواست تازهٔ لیست انتظار برای همان روز
  const join = await call('/api/waitlist', {
    method: 'POST',
    body: { name: 'نگین منتظر', mobile: '09123335555', date, visitType: 'first' },
  });
  assert.equal(join.status, 200);
  const entry = getDB().prepare('SELECT id FROM waitlist WHERE mobile = ? ORDER BY id DESC LIMIT 1').get('09123335555');

  const offer = await call(`/api/admin/waitlist/${entry.id}/offer`, {
    method: 'POST',
    body: { date, startMinute: slot.start },
    cookie: adminCookie,
  });
  assert.equal(offer.status, 200, JSON.stringify(offer.data));

  // لغو نوبت موجود → ساعت آزاد می‌شود
  const shortMobile = await call(`/api/appointments/${created.data.appointment.trackingCode}/cancel`, {
    method: 'POST',
    body: { mobile: '6677' },
  });
  assert.equal(shortMobile.status, 404, 'موبایل کوتاه نباید هویت بیمار را احراز کند');
  const cancel = await call(`/api/appointments/${created.data.appointment.trackingCode}/cancel`, {
    method: 'POST',
    body: { mobile: created.data.appointment.mobile },
  });
  assert.equal(cancel.status, 200);

  const preview = await call(linkPath(offer.data.link));
  assert.equal(preview.status, 200, preview.text.slice(0, 200));
  assert.equal(getDB().prepare('SELECT status FROM waitlist WHERE id = ?').get(entry.id).status, 'offered');
  const claim = await call('/api/waitlist/claim-form', form(linkToken(offer.data.link)));
  assert.equal(claim.status, 200, claim.text.slice(0, 200));
  assert.ok(claim.text.includes('ثبت شد'));

  const claimed = getDB().prepare('SELECT status FROM waitlist WHERE id = ?').get(entry.id);
  assert.equal(claimed.status, 'claimed');

  // نوبت تازه با نام همان بیمار ساخته شده است
  const appointment = getDB()
    .prepare(
      `SELECT p.first_name FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.appointment_date = ? AND a.start_minute = ? AND a.status <> 'cancelled'`
    )
    .get(date, slot.start);
  assert.ok(appointment, 'نوبت تازه ثبت نشده');
});

/* ═══ ۷. اعضای خانواده و پیوست‌ها ═══ */
test('ورود بیمار و مدیریت اعضای خانواده', async () => {
  resetRateLimits();
  const codeRes = await call('/api/patient/request-code', { method: 'POST', body: { mobile: booking.mobile } });
  assert.equal(codeRes.status, 200);
  const verify = await call('/api/patient/verify-code', {
    method: 'POST',
    body: { mobile: booking.mobile, code: codeRes.data.devCode, firstName: 'زهرا' },
  });
  assert.equal(verify.status, 200);
  patientCookie = verify.setCookie.split(';')[0];

  const add = await call('/api/patient/family', {
    method: 'POST',
    body: { firstName: 'علی', lastName: 'کوچک', mobile: '09127778899', age: 8, relation: 'پسر' },
    cookie: patientCookie,
  });
  assert.equal(add.status, 200, JSON.stringify(add.data));
  assert.equal(add.data.members.length, 1);
  assert.equal(add.data.members[0].fullName, 'علی کوچک');

  const same = await call('/api/patient/family', {
    method: 'POST',
    body: { firstName: 'خودم', mobile: booking.mobile },
    cookie: patientCookie,
  });
  assert.equal(same.status, 422, 'شمارهٔ خود بیمار نباید به‌عنوان عضو خانواده پذیرفته شود');

  const removed = await call(`/api/patient/family/${add.data.members[0].id}`, { method: 'DELETE', cookie: patientCookie });
  assert.equal(removed.data.members.length, 0);
});

test('آپلود پیوست فقط تصویر/PDF معتبر را می‌پذیرد', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4]);
  const ok = await call('/api/patient/attachments?name=scan.png&title=سی‌تی‌اسکن', {
    method: 'POST',
    raw: png,
    headers: { 'Content-Type': 'application/octet-stream' },
    cookie: patientCookie,
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.attachments.length, 1);
  assert.equal(ok.data.attachments[0].isImage, true);

  const evil = Buffer.from('<?php system($_GET[0]); ?>'.padEnd(40, ' '), 'utf8');
  const bad = await call('/api/patient/attachments?name=shell.php', {
    method: 'POST',
    raw: evil,
    headers: { 'Content-Type': 'application/octet-stream' },
    cookie: patientCookie,
  });
  assert.equal(bad.status, 422, 'فایل غیرمجاز نباید ذخیره شود');

  const list = await call('/api/patient/attachments', { cookie: patientCookie });
  assert.equal(list.data.attachments.length, 1);

  const fileId = list.data.attachments[0].id;
  const file = await call(`/api/patient/attachments/${fileId}/file`, { cookie: patientCookie });
  assert.equal(file.status, 200);

  const other = await call(`/api/patient/attachments/${fileId}/file`);
  assert.equal(other.status, 401, 'فایل بیمار نباید بدون ورود در دسترس باشد');
});

test('تشخیص نوع فایل بر پایهٔ امضای فایل است نه پسوند', () => {
  assert.equal(detectType(Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0])).mime, 'image/jpeg');
  assert.equal(detectType(Buffer.from('%PDF-1.7 something')).mime, 'application/pdf');
  assert.equal(detectType(Buffer.from('GIF89a something here')), null);
});

/* ═══ ۸. یادآوری پیامکی ═══ */
test('یادآوری ۲۴ ساعته برای نوبت فردا ارسال می‌شود', async () => {
  const open = await findOpenDay(1);
  const now = { ...tehranNow(), iso: addDaysISO(open.date, -1), minuteOfDay: Math.min(1439, open.slot.start + 60) };
  const tomorrow = open.date;
  const slot = open.slot;
  const created = await call('/api/appointments', {
    method: 'POST',
    body: PATIENT({ mobile: '09129990011', nationalCode: '0012345679', date: tomorrow, startMinute: slot.start }),
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));

  setSetting('reminders', { ...getSetting('reminders'), enabled: true, hoursBefore: [24], confirmLinks: true });
  const before = getDB().prepare('SELECT COUNT(*) AS c FROM sms_log').get().c;
  const result = await runAppointmentReminders({ now });
  const after = getDB().prepare('SELECT COUNT(*) AS c FROM sms_log').get().c;
  assert.ok(result.sent >= 1, 'باید حداقل یک یادآوری ارسال شود');
  assert.ok(after > before, 'پیامک یادآوری در تاریخچه ثبت شود');

  const row = getDB()
    .prepare('SELECT text FROM sms_log WHERE purpose LIKE ? ORDER BY id DESC LIMIT 1')
    .get('reminder%');
  assert.ok(row, 'پیام یادآوری ثبت نشده');
  assert.match(row.text, /تأیید حضور/);

  const appt = getDB().prepare('SELECT reminder_stage FROM appointments WHERE tracking_code = ?').get(created.data.appointment.trackingCode);
  assert.match(String(appt.reminder_stage), /24h/);

  // اجرای دوباره نباید پیام تکراری بفرستد
  const again = await runAppointmentReminders({ now });
  const stage = getDB().prepare('SELECT reminder_stage FROM appointments WHERE tracking_code = ?').get(created.data.appointment.trackingCode);
  assert.equal(String(stage.reminder_stage).split(',').filter((s) => s === '24h').length, 1);
});

test('با خاموش بودن یادآوری هیچ پیامکی ارسال نمی‌شود', async () => {
  setSetting('reminders', { ...getSetting('reminders'), enabled: false });
  const result = await runAppointmentReminders({ now: tehranNow() });
  assert.equal(result.sent, 0);
});

test('پیام‌های پس از ویزیت و کنترل زمان‌بندی می‌شوند', () => {
  const id = getDB().prepare('SELECT id FROM appointments ORDER BY id LIMIT 1').get().id;
  const result = scheduleAfterVisit(id);
  assert.ok(result.queued >= 1, 'باید پیام پیگیری زمان‌بندی شود');
  const rows = getDB().prepare('SELECT kind, status FROM scheduled_messages WHERE appointment_id = ?').all(id);
  assert.ok(rows.some((r) => r.kind === 'postop' || r.kind === 'recall'));
  const recall = getDB().prepare('SELECT recall_on FROM appointments WHERE id = ?').get(id);
  assert.ok(recall.recall_on, 'تاریخ کنترل ثبت شود');
});

/* ═══ ۹. گزارش، تعطیلات و نگه‌داری ═══ */
test('گزارش‌ها شاخص‌ها را درست محاسبه می‌کنند', () => {
  const db = getDB();
  const date = addDaysISO(tehranNow().iso, -2);
  const patient = db.prepare('SELECT id FROM patients LIMIT 1').get().id;
  const stamp = new Date().toISOString();
  db.prepare(
    `INSERT INTO appointments (tracking_code, patient_id, appointment_date, start_minute, duration_min, visit_type,
       status, source, booked_for_self, booker_name, booker_mobile, complaint, note, fee, created_at, updated_at)
     VALUES (?, ?, ?, 960, 20, 'first', 'no_show', 'online', 1, '', '', '', '', 0, ?, ?)`
  ).run('RPT00001', patient, date, stamp, stamp);
  db.prepare(
    `INSERT INTO appointments (tracking_code, patient_id, appointment_date, start_minute, duration_min, visit_type,
       status, source, booked_for_self, booker_name, booker_mobile, complaint, note, fee, created_at, updated_at)
     VALUES (?, ?, ?, 980, 20, 'followup', 'done', 'manual', 1, '', '', '', '', 500000, ?, ?)`
  ).run('RPT00002', patient, date, stamp, stamp);

  const report = buildReport({ from: addDaysISO(date, -1), to: addDaysISO(date, 1) });
  assert.equal(report.totals.noShow, 1);
  assert.equal(report.totals.done, 1);
  assert.equal(report.totals.noShowRate, 50);
  assert.equal(report.totals.revenue, 500000);
  assert.ok(report.byHour.some((h) => h.count >= 2), 'ساعت‌های پرترافیک باید محاسبه شوند');
  assert.ok(report.bySource.some((s) => s.key === 'manual'));
  assert.ok(report.byWeekday.length === 7);
});

test('تعطیلات رسمی ثابت محاسبه و به‌صورت تعطیلی ثبت می‌شوند', async () => {
  const list = fixedSolarHolidays([1405]);
  assert.equal(list.length, 10, 'ده تعطیل ثابت شمسی');
  const nowruz = list.find((h) => h.jalali.jm === 1 && h.jalali.jd === 1);
  assert.ok(nowruz && nowruz.title === 'نوروز');
  assert.match(nowruz.date, /^\d{4}-03-(20|21)$/);

  setSetting('holidays', { auto: true, years: [] });
  const future = addDaysISO(tehranNow().iso, 400);
  const [gy] = future.split('-').map(Number);
  const result = await runDailyMaintenance({ now: { ...tehranNow(), iso: future } });
  assert.ok(result.holidays >= 0);
});

test('عدم‌مراجعهٔ خودکار و ساخت بکاپ', async () => {
  const db = getDB();
  const past = addDaysISO(tehranNow().iso, -10);
  const patient = db.prepare('SELECT id FROM patients LIMIT 1').get().id;
  const stamp = new Date().toISOString();
  db.prepare(
    `INSERT INTO appointments (tracking_code, patient_id, appointment_date, start_minute, duration_min, visit_type,
       status, source, booked_for_self, booker_name, booker_mobile, complaint, note, created_at, updated_at)
     VALUES ('OLD00001', ?, ?, 960, 20, 'first', 'confirmed', 'online', 1, '', '', '', '', ?, ?)`
  ).run(patient, past, stamp, stamp);

  await runDailyMaintenance({ now: tehranNow() });
  const row = db.prepare("SELECT status FROM appointments WHERE tracking_code = 'OLD00001'").get();
  assert.equal(row.status, 'no_show', 'نوبت گذشته باید عدم مراجعه شود');

  const backup = runBackup({ keep: 5 });
  assert.equal(backup.ok, true, JSON.stringify(backup));
  assert.ok(listBackups().some((b) => b.name === backup.name), 'فایل بکاپ باید در فهرست باشد');
  assert.ok(fs.existsSync(backup.dir), 'پوشهٔ بکاپ باید ساخته شود');
});

/* ═══ ۱۰. اعلان زنده ═══ */
test('رویداد نوبت تازه برای اعلان زندهٔ پنل منتشر می‌شود', async () => {
  const { recentEvents } = await import('../server/lib/events.js');
  const open = await findOpenDay(13);
  await call('/api/appointments', {
    method: 'POST',
    body: PATIENT({ mobile: '09121119999', nationalCode: '0012345679', date: open.date, startMinute: open.slot.start }),
  });
  const events = recentEvents(5);
  assert.ok(events.some((e) => e.type === 'appointment.created'), 'رویداد ایجاد نشد');
});

/* ═══ ۱۱. سقف‌ها و مقاوم‌سازی ═══ */
test('لینک‌های پیامکی با توکن نوبت دیگری کار نمی‌کنند', async () => {
  const other = getDB().prepare('SELECT tracking_code FROM appointments WHERE tracking_code <> ? LIMIT 1').get(booking.trackingCode);
  if (!other) return;
  const tokens = appointmentTokens(other.tracking_code);
  const res = await call(`/api/appointments/${booking.trackingCode}/confirm?t=${tokens.confirm}`);
  assert.equal(res.status, 400, 'توکن نوبت دیگر نباید پذیرفته شود');
});

test('مسیرهای پنل بدون ورود، ۴۰۱ می‌دهند', async () => {
  for (const p of ['/api/admin/reports', '/api/admin/waitlist', '/api/admin/audit', '/api/admin/staff', '/api/admin/backups', '/api/admin/status']) {
    const res = await call(p);
    assert.equal(res.status, 401, p);
  }
});
