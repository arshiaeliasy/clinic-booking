/**
 * فازینگ و تست پایداری زیر بار:
 * هیچ ورودی تصادفی نباید خطای ۵۰۰ یا کرش ایجاد کند.
 *   node tests/fuzz.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-fuzz-'));
process.env.CLINIC_DB = path.join(tmpDir, 'fuzz.db');
process.env.ADMIN_PASSWORD = 'SecretPass123';
process.env.RATE_BOOK_LIMIT = '100000';
process.env.RATE_TRACK_LIMIT = '100000';
process.env.RATE_API_LIMIT = '100000';

const { createServer } = await import('../server/index.js');
const { closeDB } = await import('../server/db.js');

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let cookie = '';
let seed = 12345;
/** مولد شبه‌تصادفی قطعی تا خطاها بازتولیدپذیر باشند */
function rnd() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const WEIRD_STRINGS = [
  '',
  ' ',
  '\u0000',
  "'",
  '"',
  '\\',
  'null',
  'undefined',
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '../../etc/passwd',
  'C:\\Windows\\System32',
  '٩٩٩',
  '﷽',
  'a'.repeat(3000),
  '{"a":1}',
  '-1',
  'NaN',
  'Infinity',
  '0',
  '9'.repeat(30),
  '\u202Eover',
  'a\u0000b',
  '%00',
  '//..//',
  '[]',
  '{}',
  'true',
  'null',
  '1e309',
];

const WEIRD_VALUES = [
  ...WEIRD_STRINGS,
  null,
  0,
  -1,
  1.5,
  true,
  false,
  [],
  [1, 2, 3],
  ['x'],
  {},
  { a: 1 },
  { a: { b: { c: 1 } } },
  [[[[1]]]],
];

function randomObject(depth = 0) {
  const obj = {};
  const keys = [
    'firstName',
    'lastName',
    'mobile',
    'nationalCode',
    'note',
    'complaint',
    'age',
    'visitType',
    'forSelf',
    'bookerName',
    'bookerMobile',
    'date',
    'startMinute',
    'time',
    'status',
    'website',
    'q',
    '__proto__',
    'constructor',
    'clinic',
    'schedule',
    'booking',
    'visitTypes',
    'services',
    'current',
    'next',
    'start',
    'end',
    'wholeDay',
    'reason',
    'limit',
  ];
  const count = 1 + Math.floor(rnd() * 5);
  for (let i = 0; i < count; i += 1) {
    const key = pick(keys);
    obj[key] = depth < 1 && rnd() > 0.85 ? randomObject(depth + 1) : pick(WEIRD_VALUES);
  }
  return obj;
}

async function send(pathname, { method = 'GET', body, headers = {} } = {}) {
  try {
    const res = await fetch(base + pathname, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    });
    await res.arrayBuffer();
    return res.status;
  } catch (err) {
    return `network:${err.code || err.message}`;
  }
}

test('ورود و آماده‌سازی', async () => {
  const res = await fetch(base + '/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'SecretPass123' }),
  });
  assert.equal(res.status, 200);
  cookie = (res.headers.get('set-cookie') || '').split(';')[0];
});

test('فازینگ بدنهٔ JSON روی همهٔ مسیرهای POST/PUT/PATCH', async () => {
  const targets = [
    ['POST', '/api/appointments'],
    ['POST', '/api/admin/appointments'],
    ['PATCH', '/api/admin/appointments/1'],
    ['POST', '/api/admin/closures'],
    ['PUT', '/api/admin/settings'],
    ['POST', '/api/admin/password'],
    ['POST', '/api/appointments/ABC12345/cancel'],
    ['POST', '/api/admin/login'],
  ];

  const failures = [];
  const statuses = {};
  for (const [method, url] of targets) {
    for (let i = 0; i < 45; i += 1) {
      const body = i % 11 === 0 ? pick(WEIRD_STRINGS) : randomObject();
      const status = await send(url, { method, body });
      statuses[status] = (statuses[status] || 0) + 1;
      if (typeof status === 'number' && status >= 500) failures.push(`${method} ${url} → ${status}`);
      if (typeof status === 'string') failures.push(`${method} ${url} → ${status}`);
    }
  }
  assert.equal(failures.length, 0, `خطاهای ۵۰۰/شبکه: ${failures.slice(0, 5).join(' | ')}`);
  assert.ok(Object.keys(statuses).every((s) => Number(s) < 500 || Number.isNaN(Number(s))), JSON.stringify(statuses));
});

test('فازینگ پارامترهای پرس‌وجو', async () => {
  const urls = [
    '/api/availability',
    '/api/admin/availability',
    '/api/admin/appointments',
    '/api/admin/patients',
    '/api/admin/closures',
    '/api/appointments/XYZ?mobile=',
  ];
  const params = ['date', 'from', 'to', 'q', 'status', 'limit', 'offset', 'visitType', 'mobile'];
  const failures = [];

  for (const url of urls) {
    for (let i = 0; i < 40; i += 1) {
      const qs = new URLSearchParams();
      const n = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < n; k += 1) qs.set(pick(params), pick(WEIRD_STRINGS));
      const status = await send(`${url}?${qs.toString()}`);
      if (typeof status === 'string' || status >= 500) failures.push(`${url}?${qs} → ${status}`);
    }
  }
  assert.equal(failures.length, 0, failures.slice(0, 5).join(' | '));
});

test('فازینگ مسیرها و متدها', async () => {
  const failures = [];
  const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'];
  const fragments = ['', 'api', 'api/', 'admin', '..', '%2e%2e', 'js', 'css', 'data', 'appointments', 'x'.repeat(300)];

  for (let i = 0; i < 120; i += 1) {
    const frag = pick(fragments);
    const path = `/${frag}${rnd() > 0.5 ? '/' + pick(fragments) : ''}`;
    const method = pick(methods);
    const status = await send(path, { method });
    if (typeof status === 'string' || status >= 500) failures.push(`${method} ${path} → ${status}`);
  }
  assert.equal(failures.length, 0, failures.slice(0, 5).join(' | '));
});

test('سرور پس از فازینگ سالم است و داده‌ها دست‌نخورده', async () => {
  const health = await fetch(base + '/api/health');
  assert.equal(health.status, 200);

  const clinic = await fetch(base + '/api/clinic');
  assert.equal(clinic.status, 200);
  const json = await clinic.json();
  assert.match(json.clinic.doctorName, /الیاسی/);

  const appointments = await fetch(base + '/api/admin/appointments', { headers: { Cookie: cookie } });
  assert.equal(appointments.status, 200);
  const list = await appointments.json();
  assert.ok(typeof list.total === 'number');

  const settings = await fetch(base + '/api/admin/settings', { headers: { Cookie: cookie } });
  assert.equal(settings.status, 200);
  const s = await settings.json();
  assert.equal(s.schedule.slotMinutes, 20, 'تنظیمات باید سالم بماند');
  assert.ok(Array.isArray(s.visitTypes) && s.visitTypes.length >= 1, 'انواع ویزیت نباید خراب شود');
  assert.ok(Array.isArray(s.services), 'خدمات نباید خراب شود');
});

test('پایداری زیر بار هم‌زمان (۱۵۰ درخواست)', async () => {
  const tehranISO = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(date);
  const now = new Date();
  const from = tehranISO(now);
  const to = tehranISO(new Date(now.getTime() + 15 * 86400000));
  const slots = await (await fetch(`${base}/api/availability?from=${from}&to=${to}`)).json();
  const openDays = slots.days.filter((d) => d.open && d.counts.free > 0);

  const tasks = [];
  for (let i = 0; i < 60; i += 1) tasks.push(send(`/api/availability?date=${pick(openDays).date}`));
  for (let i = 0; i < 20; i += 1) tasks.push(send('/api/clinic'));
  for (let i = 0; i < 30; i += 1) tasks.push(send('/api/admin/appointments?limit=10'));
  for (let i = 0; i < 40; i += 1) {
    const day = pick(openDays);
    const slot = pick(day.slots.filter((s) => s.available));
    tasks.push(
      send('/api/appointments', {
        method: 'POST',
        body: {
          firstName: 'بار',
          lastName: 'همزمان',
          mobile: `0912${String(1000000 + i)}`.slice(0, 11),
          nationalCode: '0012345679',
          age: 40,
          complaint: 'تست بار هم‌زمان',
          visitType: 'followup',
          forSelf: true,
          date: day.date,
          startMinute: slot ? slot.start : 960,
        },
      })
    );
  }

  const results = await Promise.all(tasks);
  const bad = results.filter((s) => typeof s === 'string' || s >= 500);
  assert.equal(bad.length, 0, `پاسخ‌های ناموفق زیر بار: ${bad.slice(0, 5).join(', ')}`);
  const ok = results.filter((s) => s === 200).length;
  assert.ok(ok > 100, `تعداد پاسخ موفق کم است: ${ok}`);
});

test('بدون نشت حافظهٔ محسوس در تکرار زیاد', async () => {
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 200; i += 1) await send('/api/clinic');
  global.gc?.();
  const after = process.memoryUsage().heapUsed;
  const growthMb = (after - before) / (1024 * 1024);
  assert.ok(growthMb < 60, `رشد حافظه: ${growthMb.toFixed(1)}MB`);
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  closeDB();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});