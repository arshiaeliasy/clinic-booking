/**
 * تست نفوذ و امنیت (Black-box روی سرور واقعی با دیتابیس موقت).
 *   node tests/security.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-sec-'));
process.env.CLINIC_DB = path.join(tmpDir, 'sec.db');
process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');
/** سقف فضای پیوست‌ها عمداً کوچک تا رد شدن آپلود قابل آزمون باشد (تست «سقف کل فضا») */
process.env.MAX_UPLOAD_TOTAL_BYTES = '10';
process.env.ADMIN_PASSWORD = 'SecretPass123';
// سقف‌های بالا تا تست‌های عادی به محدودیت نرخ نخورند؛ خودِ محدودیت جداگانه تست می‌شود
process.env.RATE_BOOK_LIMIT = '1000';
process.env.RATE_TRACK_LIMIT = '1000';
process.env.RATE_API_LIMIT = '100000';
process.env.CLINIC_TEST_MODE = '1';

const { createServer } = await import('../server/index.js');
const { closeDB } = await import('../server/db.js');
const { config } = await import('../server/config.js');
const { resetRateLimits } = await import('../server/lib/ratelimit.js');
const { clearFailures, recordFailure, sweepLoginAttempts, loginAttemptsCount } =
  await import('../server/lib/auth.js');

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let cookie = '';
const created = { appointments: [] };

async function req(pathname, { method = 'GET', body, headers = {}, raw, cookieOverride } = {}) {
  const res = await fetch(base + pathname, {
    method,
    headers: {
      ...(body || raw ? { 'Content-Type': 'application/json' } : {}),
      ...(cookieOverride !== undefined ? { Cookie: cookieOverride } : cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie && !cookieOverride) cookie = setCookie.split(';')[0];
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, headers: res.headers, text };
}

const validPatient = () => ({
  firstName: 'آزمون',
  lastName: 'امنیتی',
  mobile: `0912${String(Math.floor(Math.random() * 9000000) + 1000000)}`.slice(0, 11),
  nationalCode: '0012345679',
  age: 35,
  complaint: 'آزمون امنیتی سیستم رزرو',
  visitType: 'first',
  forSelf: true,
});

async function firstFreeSlot() {
  // بازهٔ پویا به وقت تهران؛ تاریخ ثابت با گذر زمان همهٔ روزها را گذشته می‌کند.
  const tehranISO = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(date);
  const now = new Date();
  const from = tehranISO(now);
  const to = tehranISO(new Date(now.getTime() + 15 * 86400000));
  const res = await req(`/api/availability?from=${from}&to=${to}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const day = res.data.days.find((d) => d.open && d.counts.free > 0);
  assert.ok(day, 'باید حداقل یک روز باز با اسلات آزاد وجود داشته باشد');
  const slot = day.slots.find((s) => s.available);
  assert.ok(slot, 'روز باز باید حداقل یک اسلات قابل رزرو داشته باشد');
  return { date: day.date, startMinute: slot.start };
}

/* ═══ ۱. هدرهای امنیتی ═══ */
test('هدرهای امنیتی روی صفحات و API', async () => {
  for (const p of ['/', '/admin', '/api/clinic']) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200, p);
    const csp = res.headers.get('content-security-policy') || '';
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);
    assert.ok(!/script-src[^;]*unsafe-inline/.test(csp), 'script-src نباید unsafe-inline داشته باشد');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('referrer-policy'));
    assert.ok(res.headers.get('permissions-policy'));
    assert.equal(res.headers.get('x-powered-by'), null);
  }
});

test('کوکی نشست با پرچم‌های امن', async () => {
  const res = await fetch(base + '/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'SecretPass123' }),
  });
  const raw = res.headers.get('set-cookie') || '';
  assert.match(raw, /HttpOnly/i);
  assert.match(raw, /SameSite=Lax/i);
  assert.match(raw, /Path=\//);
  cookie = raw.split(';')[0];
});

/* ═══ ۲. عبور از مسیر و فایل‌های محافظت‌نشده ═══ */
test('Path traversal و دسترسی به فایل‌های سرور مسدود است', async () => {
  const attacks = [
    '/../server/config.js',
    '/../../server/db.js',
    '/%2e%2e/server/config.js',
    '/%2e%2e%2fserver%2fconfig.js',
    '/css/../../server/db.js',
    '/js/lib/../../../server/index.js',
    '/..%5cserver%5cconfig.js',
    '/server/config.js',
    '/data/clinic.db',
    '/.env',
    '/package.json',
  ];
  for (const attack of attacks) {
    const res = await fetch(base + attack, { redirect: 'manual' });
    const body = await res.text();
    assert.ok(res.status === 403 || res.status === 404, `${attack} → ${res.status}`);
    assert.ok(!body.includes('initialAdminPassword'), `محتوای config لو رفت: ${attack}`);
    assert.ok(!body.includes('SQLITE'), `محتوای دیتابیس لو رفت: ${attack}`);
  }
});

test('آدرس‌های بدشکل باعث خطای ۴۰۰ می‌شوند (نه ۵۰۰)', async () => {
  for (const bad of ['/%E0%A4%A', '/%00', '/%zz', '/css/%2e%2e%2f']) {
    const res = await fetch(base + bad);
    assert.ok([400, 403, 404].includes(res.status), `${bad} → ${res.status}`);
  }
});

/* ═══ ۳. کنترل دسترسی ═══ */
test('همهٔ مسیرهای مدیریت بدون ورود، ۴۰۱ می‌دهند', async () => {
  const endpoints = [
    ['GET', '/api/admin/overview'],
    ['GET', '/api/admin/availability?from=2026-12-05&to=2026-12-06'],
    ['GET', '/api/admin/appointments'],
    ['POST', '/api/admin/appointments'],
    ['PATCH', '/api/admin/appointments/1'],
    ['DELETE', '/api/admin/appointments/1'],
    ['GET', '/api/admin/closures'],
    ['POST', '/api/admin/closures'],
    ['DELETE', '/api/admin/closures/1'],
    ['GET', '/api/admin/settings'],
    ['PUT', '/api/admin/settings'],
    ['POST', '/api/admin/password'],
    ['GET', '/api/admin/patients'],
    ['GET', '/api/admin/export.csv'],
  ];
  for (const [method, url] of endpoints) {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : '{}',
    });
    assert.equal(res.status, 401, `${method} ${url} → ${res.status}`);
  }
});

test('کوکی جعلی پذیرفته نمی‌شود', async () => {
  for (const forged of ['clinic_sid=deadbeef', 'clinic_sid=' + 'a'.repeat(64), 'clinic_sid[]=x']) {
    const res = await fetch(base + '/api/admin/appointments', { headers: { Cookie: forged } });
    assert.equal(res.status, 401, forged);
  }
});

/* ═══ ۴. ورود و نشست ═══ */
test('رمز نادرست، تزریق SQL و بدنهٔ عجیب در ورود', async () => {
  const cases = [
    { password: 'wrong' },
    { password: "' OR '1'='1" },
    { password: '{"$ne":null}' },
    { password: { $ne: null } },
    { password: ['a', 'b'] },
    { password: '' },
    { password: 'x'.repeat(5000) },
  ];
  for (const body of cases) {
    clearFailures('127.0.0.1');
    const res = await fetch(base + '/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 401, JSON.stringify(body).slice(0, 40));
    assert.equal(res.headers.get('set-cookie'), null);
  }
  clearFailures('127.0.0.1');
});

test('بدون افشای جزئیات داخلی در خطاها', async () => {
  const res = await req('/api/admin/appointments', { cookieOverride: 'clinic_sid=x' });
  const text = JSON.stringify(res.data);
  assert.ok(!/at .*\.js:\d+/.test(text), 'stack trace در پاسخ نباشد');
  assert.ok(!text.includes(tmpDir), 'مسیر فایل در پاسخ نباشد');
});

test('تثبیت نشست (Session Fixation) ممکن نیست', async () => {
  const login = async (extraHeaders = {}) => {
    const res = await fetch(base + '/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...extraHeaders },
      body: JSON.stringify({ password: 'SecretPass123' }),
    });
    return { status: res.status, token: (res.headers.get('set-cookie') || '').split(';')[0] };
  };

  const a = await login();
  const b = await login();
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.notEqual(a.token, b.token, 'توکن نشست باید در هر ورود تازه تولید شود');

  // اگر مهاجم کوکی دلخواهی از قبل ست کرده باشد، سرور نباید آن را بپذیرد
  const attackerValue = 'clinic_sid=attacker-controlled-token';
  const c = await login({ Cookie: attackerValue });
  assert.equal(c.status, 200);
  assert.notEqual(c.token, attackerValue, 'توکن انتخابی مهاجم پذیرفته شد');
  const res = await fetch(base + '/api/admin/appointments', { headers: { Cookie: attackerValue } });
  assert.equal(res.status, 401);

  cookie = c.token;
});

test('خروج، نشست را باطل می‌کند', async () => {
  const loginRes = await fetch(base + '/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'SecretPass123' }),
  });
  const tempCookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
  const before = await fetch(base + '/api/admin/appointments', { headers: { Cookie: tempCookie } });
  assert.equal(before.status, 200);
  await fetch(base + '/api/admin/logout', { method: 'POST', headers: { Cookie: tempCookie } });
  const after = await fetch(base + '/api/admin/appointments', { headers: { Cookie: tempCookie } });
  assert.equal(after.status, 401);
});

/* ═══ ۵. CSRF ═══ */
test('درخواست با مبدأ خارجی رد می‌شود', async () => {
  const evil = { Origin: 'https://evil.example' };
  const login = await fetch(base + '/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...evil },
    body: JSON.stringify({ password: 'SecretPass123' }),
  });
  assert.equal(login.status, 403);

  const res = await req('/api/admin/settings', {
    method: 'PUT',
    body: { clinic: { doctorName: 'هکر' } },
    headers: evil,
  });
  assert.equal(res.status, 403);

  const del = await req('/api/admin/appointments/1', { method: 'DELETE', headers: evil });
  assert.equal(del.status, 403);

  const book = await req('/api/appointments', { method: 'POST', body: validPatient(), headers: evil });
  assert.equal(book.status, 403);
});

/* ═══ ۶. تزریق SQL ═══ */
test('تزریق SQL در پارامترها بی‌اثر است', async () => {
  const injections = ["' OR 1=1 --", "'; DROP TABLE appointments; --", '" OR ""="', '1; SELECT * FROM patients'];

  for (const q of injections) {
    const res = await req(`/api/admin/appointments?q=${encodeURIComponent(q)}`);
    assert.equal(res.status, 200, q);
    assert.equal(res.data.total, 0, `پرس‌وجوی ${q} نباید رکورد برگرداند`);
  }

  const dateRes = await req(`/api/availability?date=${encodeURIComponent("2026-12-05' OR '1'='1")}`);
  assert.equal(dateRes.status, 400);

  const codeRes = await req(`/api/appointments/${encodeURIComponent("' OR '1'='1")}?mobile=0912`);
  assert.equal(codeRes.status, 404);

  // جدول‌ها سالم مانده‌اند
  const after = await req('/api/admin/appointments');
  assert.equal(after.status, 200);
  assert.ok(typeof after.data.total === 'number');
});

test('Prototype Pollution در بدنهٔ درخواست بی‌اثر است', async () => {
  const payload = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"prototype":{"x":1}},"firstName":"آزمون"}');
  await req('/api/appointments', { method: 'POST', body: payload });
  assert.equal({}.polluted, undefined, 'پروتوتایپ آلوده شد');
  assert.equal({}.x, undefined);
  const res = await req('/api/health');
  assert.equal(res.status, 200);
});

/* ═══ ۷. اعتبارسنجی ورودی ═══ */
test('ورودی‌های نامعتبر رد می‌شوند', async () => {
  const slot = await firstFreeSlot();
  const bad = [
    [{ ...validPatient(), mobile: '0912345678' }, 'mobile'],
    [{ ...validPatient(), mobile: '+989123456789' }, 'mobile'],
    [{ ...validPatient(), mobile: '12345' }, 'mobile'],
    [{ ...validPatient(), nationalCode: '1234567890' }, 'nationalCode'],
    [{ ...validPatient(), nationalCode: '1111111111' }, 'nationalCode'],
    [{ ...validPatient(), nationalCode: '0000000000' }, 'nationalCode'],
    [{ ...validPatient(), firstName: '<script>alert(1)</script>' }, 'firstName'],
    [{ ...validPatient(), lastName: 'A' }, 'lastName'],
    [{ ...validPatient(), firstName: 'علی123' }, 'firstName'],
    [{ ...validPatient(), visitType: 'unknown' }, 'visitType'],
    [{ ...validPatient(), visitType: '__proto__' }, 'visitType'],
  ];

  for (const [body, field] of bad) {
    const res = await req('/api/appointments', { method: 'POST', body: { ...body, ...slot } });
    assert.equal(res.status, 422, `${field}: ${JSON.stringify(body).slice(0, 60)} → ${res.status}`);
    if (field) assert.ok(res.data.details?.[field], `جزئیات خطا برای ${field} نباشد`);
  }

  const badDate = await req('/api/appointments', {
    method: 'POST',
    body: { ...validPatient(), date: '2026-02-30', startMinute: 960 },
  });
  assert.equal(badDate.status, 400);

  const badMinute = await req('/api/appointments', {
    method: 'POST',
    body: { ...validPatient(), date: slot.date, startMinute: 99999 },
  });
  assert.equal(badMinute.status, 400);

  const honeypot = await req('/api/appointments', {
    method: 'POST',
    body: { ...validPatient(), website: 'http://spam.example', ...slot },
  });
  assert.equal(honeypot.status, 422, 'تلهٔ ربات باید درخواست را رد کند');
});

test('بدنهٔ بزرگ و JSON نامعتبر', async () => {
  const huge = JSON.stringify({ firstName: 'x'.repeat(400 * 1024) });
  const res = await fetch(base + '/api/appointments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: huge,
  });
  assert.equal(res.status, 413);

  const malformed = await fetch(base + '/api/appointments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"firstName": ',
  });
  assert.equal(malformed.status, 400);
});

/* ═══ ۸. حریم خصوصی بیمار ═══ */
test('API عمومی اطلاعات بیمار را لو نمی‌دهد', async () => {
  const slot = await firstFreeSlot();
  const patient = validPatient();
  const created1 = await req('/api/appointments', { method: 'POST', body: { ...patient, ...slot } });
  assert.equal(created1.status, 200, JSON.stringify(created1.data));
  const code = created1.data.appointment.trackingCode;

  const avail = await req(`/api/availability?date=${slot.date}`);
  const text = JSON.stringify(avail.data);
  for (const secret of ['patient', 'mobile', 'nationalCode', patient.firstName, patient.lastName]) {
    assert.ok(!text.includes(secret), `فیلد «${secret}» در API عمومی لو رفته است`);
  }

  // پیگیری بدون موبایل → ۴۰۴ (نه ۲۰۰ و نه ۴۰۳)
  const noMobile = await req(`/api/appointments/${code}`);
  assert.equal(noMobile.status, 404);

  // موبایل اشتباه → همان پاسخ یکسان
  const wrongMobile = await req(`/api/appointments/${code}?mobile=0999`);
  assert.equal(wrongMobile.status, 404);
  assert.equal(noMobile.data.error, wrongMobile.data.error, 'پیام خطا نباید وجود کد را لو بدهد');

  // چهار رقم آخر به‌تنهایی احراز هویت نیست و نباید کد را قابل استخراج کند.
  const suffixMobile = await req(`/api/appointments/${code}?mobile=${patient.mobile.slice(-4)}`);
  assert.equal(suffixMobile.status, 404);
  assert.equal(noMobile.data.error, suffixMobile.data.error, 'چهار رقم آخر نباید پاسخ متفاوتی بسازد');

  // موبایل کامل صحیح → موفق
  const ok = await req(`/api/appointments/${code}?mobile=${patient.mobile}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.appointment.trackingCode, code);

  // لغو با موبایل اشتباه
  const badCancel = await req(`/api/appointments/${code}/cancel`, { method: 'POST', body: { mobile: '0999' } });
  assert.equal(badCancel.status, 404);

  created.appointments.push(code);
});

test('robots.txt مسیرهای مدیریتی را می‌بندد', async () => {
  const res = await fetch(base + '/robots.txt');
  const text = await res.text();
  assert.match(text, /Disallow: \/admin/);
  assert.match(text, /Disallow: \/api\//);
});

/* ═══ ۹. یکپارچگی داده ═══ */
test('رزرو هم‌زمان: فقط به تعداد اسلات‌ها موفقیت', async () => {
  const tehranISO = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(date);
  const now = new Date();
  const from = tehranISO(new Date(now.getTime() + 5 * 86400000));
  const to = tehranISO(new Date(now.getTime() + 14 * 86400000));
  const res = await req(`/api/availability?from=${from}&to=${to}`);
  const day = res.data.days.find((d) => d.open && d.counts.free >= 3);
  const slots = day.slots.filter((s) => s.available).slice(0, 3);

  const attempts = [];
  for (let i = 0; i < 6; i += 1) {
    const slot = slots[i % 3];
    attempts.push(
      req('/api/appointments', {
        method: 'POST',
        body: {
          ...validPatient(),
          mobile: `0912${String(2000000 + i)}`,
          date: day.date,
          startMinute: slot.start,
        },
      })
    );
  }
  const results = await Promise.all(attempts);
  const ok = results.filter((r) => r.status === 200).length;
  const conflict = results.filter((r) => r.status === 409).length;
  assert.equal(ok, 3, `تعداد موفق: ${ok}`);
  assert.equal(conflict, 3, `تعداد تضاد: ${conflict}`);
});

test('بازگردانی نوبت لغوشده وقتی اسلات پر شده، ۴۰۹ می‌دهد نه ۵۰۰', async () => {
  const slot = await firstFreeSlot();
  const patientA = { ...validPatient(), mobile: '09123000001' };
  const first = await req('/api/appointments', { method: 'POST', body: { ...patientA, ...slot } });
  assert.equal(first.status, 200);
  const { trackingCode } = first.data.appointment;

  // پیدا کردن شناسه از پنل مدیریت
  const list = await req(`/api/admin/appointments?q=${trackingCode}`);
  const appt = list.data.items.find((a) => a.trackingCode === trackingCode);
  assert.ok(appt);

  const cancelled = await req(`/api/admin/appointments/${appt.id}`, { method: 'PATCH', body: { status: 'cancelled' } });
  assert.equal(cancelled.status, 200);

  // بیمار دیگری همان ساعت را می‌گیرد
  const second = await req('/api/appointments', {
    method: 'POST',
    body: { ...validPatient(), mobile: '09123000002', ...slot },
  });
  assert.equal(second.status, 200);

  const reopen = await req(`/api/admin/appointments/${appt.id}`, { method: 'PATCH', body: { status: 'pending' } });
  assert.equal(reopen.status, 409, 'بازگردانی نباید ۵۰۰ بدهد');
});

test('شناسه‌های نامعتبر در پنل مدیریت', async () => {
  const abc = await req('/api/admin/appointments/abc', { method: 'PATCH', body: { status: 'done' } });
  assert.equal(abc.status, 400);
  const missing = await req('/api/admin/appointments/999999', { method: 'DELETE' });
  assert.equal(missing.status, 404);
  const closure = await req('/api/admin/closures/999999', { method: 'DELETE' });
  assert.equal(closure.status, 404);
});

/* ═══ ۱۰. خروجی اکسل ═══ */
test('CSV Injection در خروجی اکسل خنثی می‌شود', async () => {
  const slot = await firstFreeSlot();
  const payload = "=cmd|' /C calc'!A0";
  const res = await req('/api/admin/appointments', {
    method: 'POST',
    body: { ...validPatient(), mobile: '09124000001', note: payload, ...slot, status: 'confirmed' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));

  const csv = await fetch(base + '/api/admin/export.csv', { headers: { Cookie: cookie } });
  const text = await csv.text();
  assert.ok(text.includes(`"'${payload}"`) || text.includes(`'=cmd`), 'سلول خطرناک باید با آپاستروف خنثی شود');
  assert.ok(!/(^|\r\n)"=cmd/m.test(text), 'سلول نباید با = شروع شود');
});

/* ═══ ۱۱. رمز عبور ═══ */
test('سیاست رمز عبور ضعیف رد می‌شود', async () => {
  const weak = ['12345678', 'admin1234', 'password', 'aaaaaaaa', '11111111'];
  for (const next of weak) {
    const res = await req('/api/admin/password', {
      method: 'POST',
      body: { current: 'SecretPass123', next },
    });
    assert.equal(res.status, 422, `رمز ضعیف «${next}» پذیرفته شد`);
  }
  const short = await req('/api/admin/password', {
    method: 'POST',
    body: { current: 'SecretPass123', next: 'Ab1' },
  });
  assert.equal(short.status, 422);

  const wrongCurrent = await req('/api/admin/password', {
    method: 'POST',
    body: { current: 'nope', next: 'StrongPass123' },
  });
  assert.equal(wrongCurrent.status, 401);
});

/* ═══ ۱۲. محدودیت نرخ (در انتها، چون IP را قفل می‌کند) ═══ */
test('محدودیت نرخ رزرو و پیگیری', async () => {
  const originalBooking = { ...config.limits.booking };
  const originalTrack = { ...config.limits.track };
  resetRateLimits();

  // رزرو: سقف ۳ درخواست
  config.limits.booking.max = 3;
  const slot = await firstFreeSlot();
  let got429 = false;
  for (let i = 0; i < 5; i += 1) {
    const res = await req('/api/appointments', {
      method: 'POST',
      body: { ...validPatient(), mobile: `0912${String(3000000 + i)}`, date: slot.date, startMinute: slot.start },
    });
    if (res.status === 429) got429 = true;
  }
  assert.ok(got429, 'محدودیت رزرو اعمال نشد');

  // پیگیری: سقف ۴ درخواست
  resetRateLimits();
  config.limits.track.max = 4;
  let track429 = false;
  for (let i = 0; i < 7; i += 1) {
    const res = await req(`/api/appointments/NOPE${i}?mobile=0912`);
    if (res.status === 429) track429 = true;
  }
  assert.ok(track429, 'محدودیت پیگیری اعمال نشد');

  config.limits.booking = originalBooking;
  config.limits.track = originalTrack;
  resetRateLimits();
});

test('قفل موقت پس از تلاش‌های ناموفق ورود', async () => {
  resetRateLimits();
  clearFailures('127.0.0.1');
  let locked = false;
  for (let i = 0; i < 8; i += 1) {
    const res = await fetch(base + '/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: `wrong-${i}` }),
    });
    if (res.status === 429) {
      locked = true;
      break;
    }
  }
  assert.ok(locked, 'پس از تلاش‌های ناموفق، ورود قفل نشد');
  clearFailures('127.0.0.1');
});

test('محدودیت‌های حجم و بازه', async () => {
  const tooBig = await req('/api/availability?from=2026-01-01&to=2026-12-31');
  assert.equal(tooBig.status, 400);

  const badRange = await req('/api/availability?from=2026-12-31&to=2026-01-01');
  assert.equal(badRange.status, 400);

  const bigLimit = await req('/api/admin/appointments?limit=999999');
  assert.equal(bigLimit.status, 200);

  const negative = await req('/api/admin/appointments?offset=-5&limit=-1');
  assert.equal(negative.status, 200);

  const badDate = await req('/api/availability?date=not-a-date');
  assert.equal(badDate.status, 400);
});

test('متدهای پشتیبانی‌نشده', async () => {
  const res = await fetch(base + '/api/health', { method: 'DELETE' });
  assert.ok([404, 405].includes(res.status));
  const put = await fetch(base + '/api/appointments', { method: 'PUT', body: '{}' });
  assert.ok([404, 405].includes(put.status));
});

/* ═══ ۱۳. هدرهای امنیتی و کش (صفحه‌های تازه) ═══ */
test('هدرهای امنیتی روی همهٔ پاسخ‌ها اعمال می‌شوند', async () => {
  for (const pathname of ['/', '/khadamat', '/khadamat/sinuzit', '/tamas', '/admin', '/api/health']) {
    const res = await fetch(base + pathname, { redirect: 'manual' });
    const h = res.headers;
    assert.match(h.get('content-security-policy') || '', /default-src 'self'/, pathname);
    assert.equal(h.get('x-content-type-options'), 'nosniff', pathname);
    assert.equal(h.get('x-frame-options'), 'DENY', pathname);
    assert.equal(h.get('cross-origin-resource-policy'), 'same-origin', pathname);
    assert.equal(h.get('x-permitted-cross-domain-policies'), 'none', pathname);
    assert.match(h.get('referrer-policy') || '', /same-origin/, pathname);
    assert.equal(h.get('x-powered-by'), null, `${pathname}: نباید فناوری سرور را افشا کند`);
  }
});

test('کش استاتیک درست تنظیم شده است', async () => {
  const font = await fetch(base + '/fonts/vazirmatn/vazirmatn-arabic-400-normal.woff2');
  assert.match(font.headers.get('cache-control') || '', /immutable/);
  const image = await fetch(base + '/og-image.png');
  assert.match(image.headers.get('cache-control') || '', /max-age=2592000/);
  const page = await fetch(base + '/khadamat');
  assert.match(page.headers.get('cache-control') || '', /no-cache/);
});

test('یکسان‌سازی آدرس‌ها مانع محتوای تکراری می‌شود', async () => {
  const indexHtml = await fetch(base + '/index.html', { redirect: 'manual' });
  assert.equal(indexHtml.status, 301);
  assert.equal(indexHtml.headers.get('location'), '/');

  const trailing = await fetch(base + '/khadamat/sinuzit/', { redirect: 'manual' });
  assert.equal(trailing.status, 301);
  assert.equal(trailing.headers.get('location'), '/khadamat/sinuzit');

  const slash = await fetch(base + '/admin/', { redirect: 'manual' });
  assert.equal(slash.status, 301);
  assert.equal(slash.headers.get('location'), '/admin');

  // پارامترهای اضافی نباید canonical را تغییر دهند
  const withQuery = await fetch(base + '/khadamat?utm_source=x');
  const canonical = (await withQuery.text()).match(/rel="canonical" href="([^"]+)"/);
  assert.ok(canonical && !canonical[1].includes('utm_source'), 'canonical نباید پارامتر تبلیغاتی داشته باشد');
});

test('فایل‌های حساس و مسیرهای پنهان سرو نمی‌شوند', async () => {
  const targets = [
    '/server/config.js',
    '/server/db.js',
    '/server/schema.sql',
    '/data/clinic.db',
    '/.env',
    '/package.json',
    '/../server/config.js',
    '/%2e%2e/server/config.js',
    '/css/../../server/index.js',
  ];
  for (const p of targets) {
    const res = await fetch(base + p, { redirect: 'manual' });
    assert.ok([400, 403, 404].includes(res.status), `${p} → ${res.status}`);
    const text = await res.text();
    assert.ok(!text.includes('initialAdminPassword'), `${p}: محتوای فایل لو رفت`);
    assert.ok(!text.includes('scrypt$'), `${p}: هش رمز لو رفت`);
  }
});

test('صفحهٔ ۴۰۴ مسیر درخواستی را بازتاب نمی‌دهد (ضد XSS بازتابی)', async () => {
  const payload = '<script>alert(1)</script>';
  const res = await fetch(`${base}/khadamat/${encodeURIComponent(payload)}`);
  assert.equal(res.status, 404);
  const text = await res.text();
  assert.ok(!text.includes('<script>alert(1)</script>'), 'payload در صفحه بازتاب شد');
  assert.match(res.headers.get('content-type') || '', /text\/html/);

  const api = await fetch(`${base}/api/${encodeURIComponent(payload)}`);
  assert.equal(api.status, 404);
  assert.match(api.headers.get('content-type') || '', /application\/json/);
});

test('متدهای غیرمجاز روی صفحه‌های HTML رد می‌شوند', async () => {
  const post = await fetch(base + '/khadamat', { method: 'POST', body: 'x' });
  assert.ok([404, 405].includes(post.status), `POST → ${post.status}`);
  const del = await fetch(base + '/tamas', { method: 'DELETE' });
  assert.ok([404, 405].includes(del.status), `DELETE → ${del.status}`);
});

/* ═══ ۱۴. نظرات: اسپم و CSRF ═══ */
test('نظر پر از لینک تبلیغاتی رد می‌شود', async () => {
  resetRateLimits();
  const spam = await req('/api/reviews', {
    method: 'POST',
    body: {
      name: 'تبلیغ‌کننده',
      rating: 5,
      body: 'بهترین قیمت https://spam1.example و https://spam2.example و www.spam3.example حتماً ببینید و @spam_channel',
    },
  });
  assert.equal(spam.status, 422, JSON.stringify(spam.data));
  assert.ok(spam.data.details?.body, 'خطای متن نظر باید برگردد');

  const clean = await req('/api/reviews', {
    method: 'POST',
    body: { name: 'بیمار', rating: 5, body: 'برخورد خوب بود و توضیحات کامل. فقط کمی منتظر ماندم.' },
  });
  assert.equal(clean.status, 200);
});

test('درخواست نظر از مبدأ بیرونی رد می‌شود (CSRF)', async () => {
  resetRateLimits();
  const res = await fetch(base + '/api/reviews', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: JSON.stringify({ name: 'مهاجم', rating: 5, body: 'نظر ارسالی از سایت دیگر برای آزمون.' }),
  });
  assert.equal(res.status, 403);
});

test('آلودگی prototype از مسیر نظرات ممکن نیست', async () => {
  resetRateLimits();
  const res = await req('/api/reviews', {
    method: 'POST',
    raw: JSON.stringify({ name: 'آزمون', rating: 5, body: 'متن کافی برای بررسی آلودگی پروتوتایپ.', __proto__: { polluted: 'yes' } }),
  });
  assert.ok([200, 422].includes(res.status), String(res.status));
  assert.equal({}.polluted, undefined, 'prototype آلوده شد');
});

/* ═══ ۱۵. سقف کلی API ═══ */
test('سقف کلی درخواست‌های API اعمال می‌شود', async () => {
  resetRateLimits();
  const original = config.limits.api.max;
  config.limits.api.max = 5;
  try {
    let got429 = false;
    for (let i = 0; i < 8; i += 1) {
      const res = await fetch(`${base}/api/health?i=${i}`);
      if (res.status === 429) got429 = true;
    }
    assert.ok(got429, 'سقف کلی API اعمال نشد');
    // فایل‌های استاتیک نباید به سقف API بخورند
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
  } finally {
    config.limits.api.max = original;
    resetRateLimits();
  }
});

/* ═══ ۱۶. محافظت‌های نسخهٔ ۴ ═══ */
test('صفحهٔ وضعیت، جزئیات خطا را به بازدیدکنندهٔ ناشناس نشان نمی‌دهد', async () => {
  const anon = await fetch(base + '/status');
  const anonText = await anon.text();
  assert.equal(anon.status, 200);
  assert.ok(!anonText.includes('آخرین خطاها (۱)'), 'نباید فهرست خطا نشان داده شود');
  assert.ok(anonText.includes('برای دیدن جزئیات خطاها باید با حساب مدیر وارد شوید'));

  const admin = await fetch(base + '/status', { headers: { Cookie: cookie } });
  const adminText = await admin.text();
  assert.ok(adminText.includes('آخرین خطاها'), 'مدیر باید بخش خطاها را ببیند');
  assert.match(admin.headers.get('x-robots-tag') || '', /noindex/);
});

test('اتصال‌های زندهٔ پنل محدود هستند (ضد اشغال سرور)', async () => {
  const openStream = async () => {
    const controller = new AbortController();
    const res = await fetch(base + '/api/admin/events', {
      headers: { Cookie: cookie },
      signal: controller.signal,
    });
    // بخشی از بدنه را می‌خوانیم تا اتصال واقعاً برقرار شود و بسته نشود
    const reader = res.body.getReader();
    await reader.read();
    return { res, controller, reader };
  };

  const opened = [];
  let blocked = 0;
  for (let i = 0; i < 5; i += 1) {
    try {
      const stream = await openStream();
      if (stream.res.status === 429) {
        blocked += 1;
        stream.controller.abort();
      } else {
        opened.push(stream);
      }
    } catch {
      blocked += 1;
    }
  }
  assert.ok(opened.length <= 3, `حداکثر ۳ اتصال از هر IP: ${opened.length}`);
  assert.ok(blocked >= 1, 'اتصال چهارم باید محدود شود');

  for (const stream of opened) {
    try {
      stream.controller.abort();
      await stream.reader.cancel();
    } catch {
      /* noop */
    }
  }
});

test('نام فایل خراب در آپلود، خطای ۵۰۰ نمی‌سازد', async () => {
  const patientLogin = await fetch(base + '/api/patient/request-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mobile: '09121110009' }),
  });
  const codeData = await patientLogin.json();
  const verify = await fetch(base + '/api/patient/verify-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mobile: '09121110009', code: codeData.devCode, firstName: 'آزمون' }),
  });
  const patientCookie = (verify.headers.get('set-cookie') || '').split(';')[0];

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4]);
  const res = await fetch(`${base}/api/patient/attachments?name=%E0%A4%A&title=test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Cookie: patientCookie },
    body: png,
  });
  assert.ok([200, 422].includes(res.status), `نباید ۵۰۰ بدهد: ${res.status}`);
  const health = await fetch(base + '/api/health');
  assert.equal(health.status, 200, 'سرور باید سالم بماند');
});

test('سقف کل فضای پیوست‌ها اعمال می‌شود', async () => {
  // MAX_UPLOAD_TOTAL_BYTES در بالای همین فایل روی مقدار کوچک تنظیم شده است
  const { saveUpload } = await import('../server/lib/uploads.js');
  const buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4]);
  const result = saveUpload(buffer);
  assert.equal(result.ok, false, 'با پر بودن سقف، آپلود باید رد شود');
  assert.match(String(result.error), /فضا/);
});

test('آپلود در پنل بدون ورود ممکن نیست', async () => {
  const res = await fetch(`${base}/api/admin/attachments?kind=gallery`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png' },
    body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4]),
  });
  assert.equal(res.status, 401);
});

/* ─── اصلاحات امنیتی این دور ─────────────────────────────────────────────── */

test('توکن پیامکی با رازِ پیش‌فرض قدیمی جعل نمی‌شود (خودترمیمی راز)', async () => {
  const crypto = await import('node:crypto');
  const { getSetting, setSetting, getOtpSecret } = await import('../server/db.js');
  const { signToken, verifyToken } = await import('../server/lib/tokens.js');

  // بدترین حالت: ردیف تنظیمات وجود دارد ولی رازش خالی است (دیتابیس قدیمی/ناقص)
  setSetting('security', { ...(getSetting('security') || {}), otpSecret: '' });

  const healed = getOtpSecret();
  assert.ok(healed.length >= 32, 'راز باید خودترمیم شود');
  assert.equal(getSetting('security').otpSecret, healed, 'راز تازه باید ذخیره شود');

  const body = { code: 'ABCDEFGH', act: 'cancel', exp: Math.floor(Date.now() / 1000) + 3600 };
  const data = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const forgedSig = crypto.createHmac('sha256', 'clinic-fallback-secret').update(data).digest('base64url');

  assert.equal(verifyToken(`${data}.${forgedSig}`), null, 'توکن جعلی با راز پیش‌فرض نباید پذیرفته شود');
  assert.ok(verifyToken(signToken({ code: 'ABCDEFGH', act: 'cancel' })), 'توکن واقعی باید کار کند');
});

test('درخواست تغییردهنده با Sec-Fetch-Site: cross-site رد می‌شود', async () => {
  const res = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  assert.equal(res.status, 403);
});

test('توکن نشست پنل در دیتابیس هش می‌شود، نه خام', async () => {
  const { getDB } = await import('../server/db.js');
  const res = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  assert.equal(res.status, 200);

  const raw = (res.headers.get('set-cookie') || '').split(';')[0].split('=')[1];
  assert.ok(raw && raw.length >= 32, 'کوکی باید توکن داشته باشد');

  const stored = getDB().prepare('SELECT token FROM sessions').all().map((r) => r.token);
  assert.ok(stored.length > 0);
  assert.ok(!stored.includes(raw), 'توکن خام نباید در دیتابیس ذخیره شود');
  assert.ok(
    stored.some((t) => /^[0-9a-f]{64}$/.test(t)),
    'توکن نشست باید SHA-256 هش‌شده باشد'
  );
});

test('جدول تلاش‌های ورود هرس می‌شود (ضد پرکردن حافظه)', async () => {
  for (let i = 0; i < 50; i += 1) recordFailure(`10.9.9.${i}`);
  assert.ok(loginAttemptsCount() >= 50);

  sweepLoginAttempts(Date.now() + 60 * 60 * 1000); // یک ساعت بعد
  assert.equal(loginAttemptsCount(), 0, 'رکوردهای کهنه باید پاک شوند');
});

test('IP کلاینت از سمت جعلیِ X-Forwarded-For خوانده نمی‌شود', async () => {
  const { clientIp } = await import('../server/index.js');
  const makeReq = (headers, addr = '127.0.0.1') => ({ headers, socket: { remoteAddress: addr } });

  // Nginx مقدار واقعی را به انتهای زنجیره اضافه می‌کند؛ سمت چپ از خود کلاینت است
  assert.equal(
    clientIp(makeReq({ 'x-forwarded-for': '1.2.3.4, 9.9.9.9' }), true),
    '9.9.9.9',
    'باید آخرین مقدار زنجیره گرفته شود، نه مقدار جعلیِ ابتدای آن'
  );
  assert.equal(
    clientIp(makeReq({ 'x-forwarded-for': '1.2.3.4', 'x-real-ip': '8.8.8.8' }), true),
    '8.8.8.8',
    'X-Real-IP اولویت دارد'
  );
  assert.equal(clientIp(makeReq({ 'x-forwarded-for': '1.2.3.4' }), false), '127.0.0.1', 'بدون TRUST_PROXY هدر نادیده گرفته می‌شود');
  assert.equal(
    clientIp(makeReq({ 'x-forwarded-for': 'not-an-ip, also-bad' }), true),
    '127.0.0.1',
    'مقدار بی‌شکل نباید پذیرفته شود'
  );
});

test('کد دومرحله‌ای (TOTP) دوباره پذیرفته نمی‌شود', async () => {
  const { createStaff, findStaffByUsername, updateStaff } = await import('../server/lib/staff.js');
  const { generateSecret, totpCode } = await import('../server/lib/totp.js');

  clearFailures('127.0.0.1');
  const secret = generateSecret();
  const password = 'Replay-Test-1234';
  const created = createStaff({
    username: 'replayuser',
    displayName: 'کاربر تست',
    role: 'nurse',
    password,
  });
  assert.ok(created?.ok !== false, 'ساخت کاربر تست باید موفق باشد');
  const staff = findStaffByUsername('replayuser');
  updateStaff(staff.id, { totpSecret: secret });

  const code = totpCode(secret);
  const first = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'replayuser', password, code }),
  });
  assert.equal(first.status, 200, 'ورود با کد تازه باید موفق باشد');

  const replay = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'replayuser', password, code }),
  });
  assert.equal(replay.status, 401, 'همان کد نباید دوباره پذیرفته شود');
  const body = await replay.json().catch(() => ({}));
  assert.match(String(body.error || ''), /قبلاً استفاده/, String(body.error));
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  closeDB();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
