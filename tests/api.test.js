import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-test-'));
process.env.CLINIC_DB = path.join(tmpDir, 'test.db');
process.env.ADMIN_PASSWORD = 'SecretPass123';
process.env.RATE_BOOK_LIMIT = '1000';
process.env.RATE_TRACK_LIMIT = '1000';
process.env.RATE_API_LIMIT = '100000';
process.env.CLINIC_TEST_MODE = '1';

const { createServer } = await import('../server/index.js');
const { closeDB } = await import('../server/db.js');

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let cookie = '';

async function api(pathname, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(base + pathname, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, data: json, headers: res.headers };
}

const patient = {
  firstName: 'علی',
  lastName: 'محمدی',
  mobile: '09123456789',
  nationalCode: '0012345679',
  age: 42,
  complaint: 'گلودرد و گرفتگی صدا',
  visitType: 'first',
  forSelf: true,
};

let freeDay = null;
let freeSlot = null;
let secondOpenDay = null;
let manualAppointmentId = null;

test('سلامت سرور و اطلاعات مطب', async () => {
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');

  const clinic = await api('/api/clinic');
  assert.equal(clinic.status, 200);
  assert.match(clinic.data.clinic.doctorName, /الیاسی/);
  assert.ok(clinic.data.schedule.hoursLabel.includes('۱۶:۰۰'));
  assert.equal(clinic.data.visitTypes.length, 3);
});

test('دسترس‌پذیری روزها', async () => {
  const res = await api('/api/availability?date=' + new Date().toISOString().slice(0, 10));
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.day.slots));

  // بازهٔ پویا از امروز (به وقت تهران) تا ۱۵ روز بعد؛ تست نباید به تاریخ اجرا وابسته باشد.
  const tehranISO = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(date);
  const now = new Date();
  const from = tehranISO(now);
  const to = tehranISO(new Date(now.getTime() + 15 * 86400000));
  const range = await api(`/api/availability?from=${from}&to=${to}`);
  assert.equal(range.status, 200);
  assert.equal(range.data.days.length, 16);

  // روزی انتخاب می‌شود که دست‌کم دو اسلات آزاد داشته باشد (برای تست رزرو هم‌زمان).
  const open = range.data.days.find((d) => d.open && d.counts.free >= 2);
  assert.ok(open, 'باید حداقل یک روز باز با اسلات آزاد وجود داشته باشد');
  freeDay = open;
  freeSlot = open.slots.find((s) => s.available);
  secondOpenDay = range.data.days.find((d) => d.open && d.date !== open.date && d.counts.free > 0);
  assert.ok(freeSlot);
  assert.ok(secondOpenDay, 'روز باز دوم برای تست تعطیلی موقت لازم است');
});

test('جمعه تعطیل و شنبه باز است + ارقام فارسی در برچسب', async () => {
  const range = await api('/api/availability?from=2026-12-04&to=2026-12-12');
  const friday = range.data.days.find((d) => d.date === '2026-12-04');
  const saturday = range.data.days.find((d) => d.date === '2026-12-05');
  assert.equal(friday.weekdayLabel, 'جمعه');
  assert.equal(friday.open, false);
  assert.equal(friday.closedReason, 'تعطیل هفتگی');
  assert.equal(friday.slots.every((s) => s.status === 'closed'), true);
  assert.equal(saturday.open, true);
  assert.ok(friday.label.includes('۱۳'), `برچسب باید با ارقام فارسی باشد: ${friday.label}`);
});

test('رزرو موفق و کد پیگیری', async () => {
  const res = await api('/api/appointments', {
    method: 'POST',
    body: { ...patient, date: freeDay.date, startMinute: freeSlot.start },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.appointment.status, 'pending');
  assert.equal(res.data.appointment.trackingCode.length, 8);
  freeDay.trackingCode = res.data.appointment.trackingCode;

  const shortTrack = await api(`/api/appointments/${res.data.appointment.trackingCode}?mobile=0912`);
  assert.equal(shortTrack.status, 404, 'چهار رقم آخر موبایل احراز هویت کافی نیست');
  assert.equal(shortTrack.data.appointment, undefined);

  const track = await api(`/api/appointments/${res.data.appointment.trackingCode}?mobile=${patient.mobile}`);
  assert.equal(track.status, 200);
  assert.equal(track.data.appointment.time, freeSlot.time);
});

test('جلوگیری از Overbooking روی یک اسلات', async () => {
  const res = await api('/api/appointments', {
    method: 'POST',
    body: {
      ...patient,
      firstName: 'رضا',
      nationalCode: '4400000001',
      mobile: '09351112233',
      visitType: 'consult',
      date: freeDay.date,
      startMinute: freeSlot.start,
    },
  });
  assert.equal(res.status, 409);
  assert.match(res.data.error, /رزرو شده/);
});

test('رزرو هم‌زمان دو درخواست — فقط یکی موفق', async () => {
  const target = freeDay.slots.find((s) => s.available && s.start !== freeSlot.start);
  assert.ok(target, 'اسلات دوم آزاد لازم است');
  const payload = {
    date: freeDay.date,
    startMinute: target.start,
    visitType: 'followup',
    age: 30,
    complaint: 'کنترل پس از درمان',
  };
  const p1 = api('/api/appointments', {
    method: 'POST',
    body: { ...payload, firstName: 'سارا', lastName: 'کریمی', mobile: '09121110000', nationalCode: '4400000001' },
  });
  const p2 = api('/api/appointments', {
    method: 'POST',
    body: { ...payload, firstName: 'مهدی', lastName: 'نوری', mobile: '09122220000', nationalCode: '0000000019' },
  });
  const results = await Promise.all([p1, p2]);
  const codes = results.map((r) => r.status).sort();
  assert.deepEqual(codes.filter((c) => c === 200).length, 1, `وضعیت‌ها: ${codes}`);
});

test('اعتبارسنجی: کد ملی و موبایل نامعتبر', async () => {
  const res = await api('/api/appointments', {
    method: 'POST',
    body: { ...patient, mobile: '12345', nationalCode: '1234567890', date: freeDay.date, startMinute: freeSlot.start },
  });
  assert.equal(res.status, 422);
  assert.ok(res.data.details.mobile);
  assert.ok(res.data.details.nationalCode);
});

test('لغو توسط بیمار', async () => {
  const res = await api(`/api/appointments/${freeDay.trackingCode}/cancel`, {
    method: 'POST',
    body: { mobile: '09123456789' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.appointment.status, 'cancelled');

  const after = await api(`/api/availability?date=${freeDay.date}`);
  const slot = after.data.day.slots.find((s) => s.start === freeSlot.start);
  assert.equal(slot.available, true, 'اسلات پس از لغو باید آزاد شود');
});

test('ورود پنل مدیریت: رمز نادرست', async () => {
  const res = await api('/api/admin/login', { method: 'POST', body: { password: 'wrong-password' } });
  assert.equal(res.status, 401);
});

test('ورود پنل مدیریت و دسترسی', async () => {
  const res = await api('/api/admin/login', { method: 'POST', body: { password: 'SecretPass123' } });
  assert.equal(res.status, 200);
  assert.ok(cookie.startsWith('clinic_sid='));

  const overview = await api('/api/admin/overview');
  assert.equal(overview.status, 200);
  assert.ok(overview.data.stats);
  assert.ok(Array.isArray(overview.data.day.appointments));
  assert.equal(overview.data.nextDays.length, 7);
  assert.ok(overview.data.nextDays[0].jalali.jd >= 1, 'nextDays باید اطلاعات شمسی داشته باشد');
});

test('دسترسی بدون ورود مسدود است', async () => {
  const res = await fetch(base + '/api/admin/appointments');
  assert.equal(res.status, 401);
});

test('ثبت دستی نوبت توسط منشی', async () => {
  const target = freeDay.slots.find((s) => s.available);
  const res = await api('/api/admin/appointments', {
    method: 'POST',
    body: {
      firstName: 'نگار',
      lastName: 'احمدی',
      mobile: '09144445555',
      nationalCode: '',
      visitType: 'followup',
      date: freeDay.date,
      startMinute: target.start,
      status: 'confirmed',
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.appointment.source, 'manual');
  assert.equal(res.data.appointment.status, 'confirmed');
  manualAppointmentId = res.data.appointment.id;
});

test('تغییر وضعیت نوبت', async () => {
  const res = await api(`/api/admin/appointments/${manualAppointmentId}`, {
    method: 'PATCH',
    body: { status: 'done' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.appointment.status, 'done');
  assert.equal(res.data.appointment.statusLabel, 'انجام شد');
});

test('تعطیل کردن یک روز و اثر آن روی اسلات‌ها', async () => {
  const date = freeDay.date;
  const created = await api('/api/admin/closures', {
    method: 'POST',
    body: { date, wholeDay: true, reason: 'مرخصی پزشک' },
  });
  assert.equal(created.status, 200);

  const day = await api(`/api/availability?date=${date}`);
  assert.equal(day.data.day.open, false);
  assert.equal(day.data.day.closedReason, 'مرخصی پزشک');
  assert.equal(day.data.day.slots.every((s) => !s.available), true);

  const booking = await api('/api/appointments', {
    method: 'POST',
    body: { ...patient, date, startMinute: freeSlot.start },
  });
  assert.equal(booking.status, 409);
});

test('بستن بازهٔ ساعتی (مرخصی موقت)', async () => {
  const date = secondOpenDay.date;
  const created = await api('/api/admin/closures', {
    method: 'POST',
    body: { date, start: '17:00', end: '18:00', reason: 'جلسه' },
  });
  assert.equal(created.status, 200);
  const after = await api(`/api/availability?date=${date}`);
  const closedSlots = after.data.day.slots.filter((s) => s.status === 'closed');
  assert.equal(closedSlots.length, 3, 'سه اسلات ۲۰ دقیقه‌ای باید بسته شود');
});

test('ذخیره تنظیمات مطب', async () => {
  const res = await api('/api/admin/settings', {
    method: 'PUT',
    body: { clinic: { phone: '044-31234567' }, schedule: { slotMinutes: 20 } },
  });
  assert.equal(res.status, 200);
  const settings = await api('/api/admin/settings');
  assert.equal(settings.data.clinic.phone, '044-31234567');
});

test('تنظیمات نامعتبر رد می‌شود', async () => {
  const res = await api('/api/admin/settings', {
    method: 'PUT',
    body: { schedule: { startMinute: 1200, endMinute: 960 } },
  });
  assert.equal(res.status, 422);
});

test('خروجی CSV', async () => {
  const res = await fetch(base + '/api/admin/export.csv', { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'BOM برای اکسل لازم است');
  const text = new TextDecoder().decode(bytes);
  assert.ok(text.includes('کد پیگیری'));
});

test('تغییر رمز عبور', async () => {
  const res = await api('/api/admin/password', {
    method: 'POST',
    body: { current: 'SecretPass123', next: 'NewSecret456' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.changed, true);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  closeDB();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
