import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-links-'));
process.env.CLINIC_DB = path.join(tmpDir, 'links.db');
process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.SMS_OUTBOX_PATH = path.join(tmpDir, 'sms-outbox.log');
process.env.ADMIN_PASSWORD = 'SecretPass123';
process.env.CLINIC_TEST_MODE = '1';
process.env.RATE_API_LIMIT = '100000';
process.env.RATE_BOOK_LIMIT = '1000';
process.env.RATE_TRACK_LIMIT = '1000';

// Mock SMS and application diagnostics must not print patient fixtures or tokenized URLs.
// The node:test reporter writes its sanitized results directly to stdout.
const consoleMethods = Object.fromEntries(
  ['log', 'info', 'warn', 'error'].map((method) => [method, console[method]])
);
for (const method of Object.keys(consoleMethods)) console[method] = () => {};

const { createServer } = await import('../server/index.js');
const { closeDB, getDB } = await import('../server/db.js');
const { appointmentTokens } = await import('../server/lib/tokens.js');
const { createAppointment } = await import('../server/lib/booking.js');

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const ACTIONS = ['confirm', 'cancel', 'intake'];
const fixtures = {};
let fixtureCount = 0;

function assertStatus(actual, expected, label) {
  assert.equal(actual, expected, `${label}: expected HTTP ${expected}, received HTTP ${actual}`);
}

function assertHeading(html, heading, label) {
  assert.ok(html.includes(`<h1>${heading}</h1>`), `${label}: expected result heading`);
}

function assertSameSnapshot(actual, expected, label) {
  // Compare internally without attaching appointment data to an assertion failure.
  assert.ok(JSON.stringify(actual) === JSON.stringify(expected), `${label}: appointment snapshot changed`);
}

function snapshot(appointment) {
  const row = getDB()
    .prepare('SELECT status, confirmed_at, intake_json, updated_at FROM appointments WHERE id = ?')
    .get(appointment.id);
  assert.ok(row, 'fixture appointment must remain readable');
  return {
    status: row.status,
    confirmedAt: row.confirmed_at,
    intakeJson: row.intake_json,
    updatedAt: row.updated_at,
  };
}

function assertNoTargetDisclosure(html, target, label) {
  const patient = target.patient;
  const privateValues = [
    patient.fullName,
    patient.firstName,
    patient.lastName,
    patient.mobile,
    patient.nationalCode,
    target.code,
    target.date,
    target.complaint,
    ...Object.values(target.tokens),
  ].filter((value) => typeof value === 'string' && value.length > 0);
  assert.ok(
    privateValues.every((value) => !html.includes(value)),
    `${label}: response disclosed target appointment data or a token`
  );
}

function linkPath(appointment, action, token = appointment.tokens[action]) {
  return `/api/appointments/${encodeURIComponent(appointment.code)}/${action}?${new URLSearchParams({ t: token })}`;
}

function formPath(appointment, action) {
  return `/api/appointments/${encodeURIComponent(appointment.code)}/${action}-form`;
}

async function getHtml(appointment, action, token) {
  const response = await fetch(`${base}${linkPath(appointment, action, token)}`);
  return { status: response.status, html: await response.text() };
}

async function postForm(appointment, action, fields, headers = {}) {
  const response = await fetch(`${base}${formPath(appointment, action)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields).toString(),
  });
  return { status: response.status, html: await response.text() };
}

async function postMobileCancel(appointment, mobile) {
  const response = await fetch(`${base}/api/appointments/${encodeURIComponent(appointment.code)}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mobile }),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

const tehranISO = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(date);
const addDaysISO = (iso, days) => {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

async function loadOpenSlots() {
  const from = tehranISO(new Date());
  const query = new URLSearchParams({ from, to: addDaysISO(from, 15) });
  const response = await fetch(`${base}/api/availability?${query}`);
  assertStatus(response.status, 200, 'availability fixture');
  const result = await response.json();
  const slots = [];
  for (const day of result.days || []) {
    for (const slot of day.slots || []) {
      if (slot.available === true && slot.status === 'free') {
        slots.push({ date: day.date, start: slot.start });
      }
    }
  }
  assert.ok(slots.length >= 14, 'availability fixture must provide enough distinct slots');
  return slots;
}

const openSlots = await loadOpenSlots();

function makeAppointment(scenarioIndex, target, slot) {
  const suffix = String(1000000 + scenarioIndex * 2 + target).padStart(7, '0');
  const firstName = target === 0 ? `آزمون${scenarioIndex}الف` : `آزمون${scenarioIndex}ب`;
  const lastName = target === 0 ? 'مراجع مبدأ' : 'مراجع هدف';
  const created = createAppointment(
    {
      firstName,
      lastName,
      mobile: `0912${suffix}`,
      age: 30 + scenarioIndex + target,
      nationalCode: `9${String(100000000 + scenarioIndex * 2 + target)}`,
      visitType: 'first',
      forSelf: true,
      complaint: target === 0 ? 'شرح حال محرمانهٔ مبدأ' : 'شرح حال محرمانهٔ هدف',
      note: '',
    },
    { date: slot.date, startMinute: slot.start, source: 'online' }
  );
  return {
    id: created.id,
    code: created.trackingCode,
    patient: created.patient,
    date: created.date,
    start: created.start,
    complaint: created.complaint,
    tokens: appointmentTokens(created.trackingCode),
  };
}

function makeScenario(name) {
  const scenarioIndex = fixtureCount;
  fixtureCount += 1;
  const firstSlot = openSlots.shift();
  const secondSlot = openSlots.shift();
  assert.ok(firstSlot && secondSlot, `${name}: two free fixture slots are required`);
  fixtures[name] = {
    source: makeAppointment(scenarioIndex, 0, firstSlot),
    target: makeAppointment(scenarioIndex, 1, secondSlot),
  };
}

for (const name of ['cross', 'confirm', 'cancel', 'intakeValidation', 'intake', 'mobile', 'csrf']) {
  makeScenario(name);
}

test('توکن نامعتبر یا متعلق به نوبت دیگر در GET و POST رد می‌شود و داده‌ای تغییر یا افشا نمی‌کند', async () => {
  const { source, target } = fixtures.cross;
  const sourceBefore = snapshot(source);
  const targetBefore = snapshot(target);

  for (const action of ACTIONS) {
    for (const [kind, token] of [
      ['cross-appointment', source.tokens[action]],
      ['malformed', 'broken.token'],
    ]) {
      for (const method of ['GET', 'POST']) {
        const label = `${action} ${method} ${kind}`;
        const result =
          method === 'GET'
            ? await getHtml(target, action, token)
            : await postForm(target, action, {
                t: token,
                complaint: 'تلاش برای تغییر نوبت دیگر',
                duration: 'یک روز',
                meds: '',
                allergies: '',
                history: '',
                smoker: 'on',
              });
        assertStatus(result.status, 400, label);
        assertNoTargetDisclosure(result.html, target, label);
        if (action === 'confirm') assertHeading(result.html, 'این لینک معتبر نیست', label);
        assertSameSnapshot(snapshot(source), sourceBefore, `${label} source`);
        assertSameSnapshot(snapshot(target), targetBefore, `${label} target`);
      }
    }
  }
});

test('پیش‌واکشی تأیید فقط نمایش است و POST تأیید، نوبت را confirmed می‌کند', async () => {
  const { source } = fixtures.confirm;
  const before = snapshot(source);
  assert.ok(before.status === 'pending' && !before.confirmedAt, 'confirm fixture must start pending');

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const preview = await getHtml(source, 'confirm');
    assertStatus(preview.status, 200, `confirm preview ${attempt}`);
    assertHeading(preview.html, 'حضور خود را تأیید می‌کنید؟', `confirm preview ${attempt}`);
    assert.ok(preview.html.includes(`${formPath(source, 'confirm')}"`), `confirm preview ${attempt}: POST form missing`);
    assertSameSnapshot(snapshot(source), before, `confirm preview ${attempt}`);
  }

  const posted = await postForm(source, 'confirm', { t: source.tokens.confirm });
  assertStatus(posted.status, 200, 'confirm POST');
  assertHeading(posted.html, 'حضور شما تأیید شد', 'confirm POST');
  const after = snapshot(source);
  assert.ok(after.status === 'confirmed', 'confirm POST: status must become confirmed');
  assert.ok(typeof after.confirmedAt === 'string' && after.confirmedAt.length > 0, 'confirm POST: confirmed_at must be stored');

  const repeatPreview = await getHtml(source, 'confirm');
  assertStatus(repeatPreview.status, 200, 'confirmed GET');
  assertHeading(repeatPreview.html, 'حضور شما تأیید شد', 'confirmed GET');
  assertSameSnapshot(snapshot(source), after, 'confirmed GET');
});

test('پیش‌واکشی لغو فقط نمایش است و لغوی تکراری با همان فرم mutation تازه ایجاد نمی‌کند', async () => {
  const { source } = fixtures.cancel;
  const before = snapshot(source);
  assert.ok(before.status === 'pending', 'cancel fixture must start pending');

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const preview = await getHtml(source, 'cancel');
    assertStatus(preview.status, 200, `cancel preview ${attempt}`);
    assertHeading(preview.html, 'نوبت خود را لغو می‌کنید؟', `cancel preview ${attempt}`);
    assert.ok(preview.html.includes(`${formPath(source, 'cancel')}"`), `cancel preview ${attempt}: POST form missing`);
    assertSameSnapshot(snapshot(source), before, `cancel preview ${attempt}`);
  }

  const posted = await postForm(source, 'cancel', { t: source.tokens.cancel });
  assertStatus(posted.status, 200, 'cancel POST');
  assertHeading(posted.html, 'نوبت شما لغو شد', 'cancel POST');
  const after = snapshot(source);
  assert.ok(after.status === 'cancelled', 'cancel POST: status must become cancelled');

  const repeated = await postForm(source, 'cancel', { t: source.tokens.cancel });
  assertStatus(repeated.status, 200, 'repeated cancel POST');
  assertHeading(repeated.html, 'این نوبت قبلاً لغو شده است', 'repeated cancel POST');
  assertSameSnapshot(snapshot(source), after, 'repeated cancel POST');
});

test('فرم پیش از ویزیت بدون complaint پذیرفته نمی‌شود', async () => {
  const { source } = fixtures.intakeValidation;
  const before = snapshot(source);
  for (const [kind, complaint] of [['empty', ''], ['whitespace', ' \t\r\n\u0000 ']]) {
    const result = await postForm(source, 'intake', {
      t: source.tokens.intake,
      complaint,
      duration: 'دو روز',
      meds: '',
      allergies: '',
      history: '',
      smoker: 'on',
    });
    assertStatus(result.status, 400, `${kind} intake complaint`);
    assertHeading(result.html, 'فرم پیش از ویزیت ثبت نشد', `${kind} intake complaint`);
    assertNoTargetDisclosure(result.html, source, `${kind} intake complaint`);
    assertSameSnapshot(snapshot(source), before, `${kind} intake complaint`);
  }
});

test('فرم پیش از ویزیت با checkbox و بدون آن ذخیره می‌شود و GET آن mutation ندارد', async () => {
  const { source } = fixtures.intake;
  const before = snapshot(source);

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const preview = await getHtml(source, 'intake');
    assertStatus(preview.status, 200, `intake preview ${attempt}`);
    assertHeading(preview.html, 'فرم پیش از ویزیت', `intake preview ${attempt}`);
    assert.ok(preview.html.includes(`${formPath(source, 'intake')}"`), `intake preview ${attempt}: POST form missing`);
    assertSameSnapshot(snapshot(source), before, `intake preview ${attempt}`);
  }

  const fields = {
    t: source.tokens.intake,
    complaint: 'گرفتگی بینی آزمایشی',
    duration: 'دو هفته',
    meds: 'داروی آزمایشی',
    allergies: 'حساسیت آزمایشی',
    history: 'سابقهٔ آزمایشی',
    smoker: 'on',
  };
  const posted = await postForm(source, 'intake', fields);
  assertStatus(posted.status, 200, 'intake POST with smoker');
  assertHeading(posted.html, 'فرم شما ثبت شد', 'intake POST with smoker');

  let saved = null;
  try {
    saved = JSON.parse(snapshot(source).intakeJson);
  } catch {
    saved = null;
  }
  assert.ok(saved && typeof saved === 'object', 'intake POST: JSON must be stored');
  for (const key of ['complaint', 'duration', 'meds', 'allergies', 'history']) {
    assert.ok(saved?.[key] === fields[key], `intake POST: ${key} must round-trip`);
  }
  assert.ok(saved?.smoker === 'بله', 'intake POST: checked smoker must be stored as بله');
  for (const key of ['complaint', 'duration', 'meds', 'allergies', 'history', 'smoker']) {
    assert.ok(Object.hasOwn(saved || {}, key), `intake POST: ${key} key must be stored`);
  }
  const submittedAtPresent = Object.hasOwn(saved || {}, 'submittedAt');
  const submittedAtValid = Number.isFinite(Date.parse(saved?.submittedAt));

  const withoutSmoker = { ...fields };
  delete withoutSmoker.smoker;
  const reposted = await postForm(source, 'intake', withoutSmoker);
  assertStatus(reposted.status, 200, 'intake POST without smoker');
  assertHeading(reposted.html, 'فرم شما ثبت شد', 'intake POST without smoker');
  let updated = null;
  try {
    updated = JSON.parse(snapshot(source).intakeJson);
  } catch {
    updated = null;
  }
  assert.ok(updated?.smoker === 'خیر', 'intake POST: unchecked smoker must be stored as خیر');
  assert.ok(submittedAtPresent, 'intake POST: submittedAt key must be stored');
  assert.ok(submittedAtValid, 'intake POST: submittedAt must be a valid timestamp');
  assert.ok(Number.isFinite(Date.parse(updated?.submittedAt)), 'intake repost: submittedAt must remain a valid timestamp');
});

test('لغو JSON فقط با موبایل کامل همان نوبت انجام و لغوی تکراری 409 می‌شود', async () => {
  const { source, target } = fixtures.mobile;
  const sourceBefore = snapshot(source);
  const targetBefore = snapshot(target);
  const invalidMobiles = [
    ['wrong full mobile', '09121111111'],
    ['last four digits', source.patient.mobile.slice(-4)],
    ['incomplete prefix', source.patient.mobile.slice(0, 7)],
    ['other appointment mobile', target.patient.mobile],
    ['missing mobile', ''],
  ];

  for (const [kind, mobile] of invalidMobiles) {
    const result = await postMobileCancel(source, mobile);
    assertStatus(result.status, 404, `mobile cancel ${kind}`);
    assertSameSnapshot(snapshot(source), sourceBefore, `mobile cancel ${kind} source`);
    assertSameSnapshot(snapshot(target), targetBefore, `mobile cancel ${kind} target`);
  }

  const posted = await postMobileCancel(source, source.patient.mobile);
  assertStatus(posted.status, 200, 'mobile cancel valid');
  assert.ok(posted.json?.appointment?.status === 'cancelled', 'mobile cancel valid: response must be cancelled');
  const after = snapshot(source);
  assert.ok(after.status === 'cancelled', 'mobile cancel valid: stored status must be cancelled');
  assertSameSnapshot(snapshot(target), targetBefore, 'mobile cancel valid target');

  const repeated = await postMobileCancel(source, source.patient.mobile);
  assertStatus(repeated.status, 409, 'mobile cancel repeated');
  assert.ok(String(repeated.json?.error || '').includes('قبلاً لغو شده'), 'mobile cancel repeated: expected conflict message');
  assertSameSnapshot(snapshot(source), after, 'mobile cancel repeated');
});

test('هدرهای cross-site و Origin یا Referer نامعتبر 403 می‌دهند و client بدون آن‌ها موفق است', async () => {
  const { source } = fixtures.csrf;
  const before = snapshot(source);
  const attacks = [
    ['Sec-Fetch-Site cross-site', { 'Sec-Fetch-Site': 'cross-site', Origin: base }],
    ['foreign Origin', { Origin: 'https://attacker.invalid' }],
    ['malformed Origin', { Origin: 'http://[::1' }],
    ['foreign Referer', { Referer: 'https://attacker.invalid/form' }],
    ['malformed Referer', { Referer: 'http://[::1/form' }],
  ];

  for (const [kind, headers] of attacks) {
    const result = await postForm(source, 'confirm', { t: source.tokens.confirm }, headers);
    assertStatus(result.status, 403, `CSRF ${kind}`);
    assertSameSnapshot(snapshot(source), before, `CSRF ${kind}`);
  }

  const allowed = await postForm(source, 'confirm', { t: source.tokens.confirm });
  assertStatus(allowed.status, 200, 'CSRF non-browser client without Origin or Referer');
  assertHeading(allowed.html, 'حضور شما تأیید شد', 'CSRF non-browser client without Origin or Referer');
  const after = snapshot(source);
  assert.ok(after.status === 'confirmed' && after.confirmedAt, 'CSRF allowed client: confirmation must be stored');
});

test.after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  closeDB();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const [method, original] of Object.entries(consoleMethods)) console[method] = original;
});
