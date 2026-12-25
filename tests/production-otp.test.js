/**
 * Isolated OTP production regressions. No application module is imported into
 * this process: every server has its own import-time config and temporary DB.
 *
 * Run directly (node tests/production-otp.test.js): some sandboxed Windows
 * runners deny the child process created by `node --test` itself.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const REQUEST_OTP = '/api/patient/request-code';
const VERIFY_OTP = '/api/patient/verify-code';
const TEST_PASSWORD = 'otp-isolated-test-password';
const running = new Set();

/** A secret local to one test process, never logged or returned to a patient. */
const SHUTDOWN_KEY = randomBytes(32).toString('hex');

function temporaryFiles(prefix) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    directory,
    dbPath: path.join(directory, 'clinic.db'),
    backupDir: path.join(directory, 'backups'),
    outboxPath: path.join(directory, 'logs', 'sms-outbox.log'),
  };
}

function startChild(script, env, label, diagnosticFile) {
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: process.cwd(),
    env,
    stdio: 'ignore',
  });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  const exit = new Promise((resolve) => {
    child.once('error', (error) => resolve({ code: null, signal: null, error }));
    child.once('exit', (code, signal) => resolve({ code, signal, error: spawnError }));
  });
  return {
    child,
    exit,
    diagnosticFile,
    async cleanup() {
      try { fs.rmSync(diagnosticFile, { force: true }); } catch { /* best effort */ }
    },
    errors: () => {
      let errors = '';
      try {
        // Only startup errors are inspected; never expose captured request
        // bodies, SMS messages, cookies or OTPs in test diagnostics.
        errors = fs.readFileSync(diagnosticFile, 'utf8')
          .replace(/\b\d{4,}\b/g, '[digits]')
          .replace(/([?&][^\s=]+=)[^\s&]+/g, '$1[redacted]')
          .slice(-2000);
      } catch { /* Process may not have opened the file yet. */ }
      return errors;
    },
    label,
  };
}

async function finishChild(processState, timeoutMs = 10000) {
  const result = await Promise.race([
    processState.exit,
    new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
  if (!result) {
    processState.child.kill('SIGKILL');
    await processState.exit;
    assert.fail(`${processState.label} did not exit within ${timeoutMs}ms`);
  }
  if (result.error) assert.fail(`${processState.label} could not start (${result.error.code || 'spawn error'})`);
  return result;
}

function dbCounts(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return Object.fromEntries(
      ['otp_codes', 'patient_sessions', 'sms_log'].map((table) => [
        table,
        Number(db.prepare(`SELECT count(*) AS count FROM ${table}`).get().count),
      ])
    );
  } finally {
    db.close();
  }
}

/** Start the real server with console output suppressed before any import. */
async function startServer({ production, testMode, files, webhookUrl }) {
  const diagnosticFile = path.join(files.directory, 'startup-diagnostic.log');
  const readyPath = path.join(files.directory, 'server-ready');
  const smsPath = path.join(files.directory, 'sms-config.json');
  const smsConfiguredPath = path.join(files.directory, 'sms-configured');
  if (webhookUrl) {
    fs.writeFileSync(smsPath, JSON.stringify({ webhookUrl }), { mode: 0o600 });
  }
  const script = [
    'const discard = () => {};',
    'console.log = discard; console.info = discard;',
    'console.warn = () => {}; console.error = () => {};',
    'const fs = await import(\'node:fs\');',
    "const http = await import('node:http');",
    `const diagnosticFile = ${JSON.stringify(diagnosticFile)};`,
    'try {',
    "  const { createServer } = await import('./server/index.js');",
    "  const { getDB, setSetting } = await import('./server/db.js');",
    '  const server = createServer();',
    '  getDB();',
    `  if (${JSON.stringify(Boolean(webhookUrl))}) {`,
    `    const config = JSON.parse(fs.readFileSync(${JSON.stringify(smsPath)}, 'utf8'));`,
    "    setSetting('sms', { enabled: true, provider: 'webhook', webhookUrl: config.webhookUrl });",
    '    getDB().prepare("SELECT count(*) AS count FROM sms_log").get();',
    `    fs.writeFileSync(${JSON.stringify(smsConfiguredPath)}, '');`,
    '  }',
    '  // Loopback-only shutdown avoids Windows SIGTERM semantics and sandbox IPC.',
    `  const control = http.createServer((req, res) => {`,
    `    if (req.method !== 'POST' || req.headers['x-test-shutdown'] !== ${JSON.stringify(SHUTDOWN_KEY)}) {`,
    "      res.writeHead(403); res.end(); return;",
    '    }',
    "    res.writeHead(204, { Connection: 'close' });",
    "    res.end(() => { control.close(); server.close(() => process.exit(0)); });",
    '  });',
    "  control.listen(0, '127.0.0.1', () => {",
    "    server.listen(0, '127.0.0.1', () => {",
    `      fs.writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify({ port: server.address().port, controlPort: control.address().port }));`,
    '    });',
    '  });',
    '} catch (error) {',
    '  // No stack, environment, request body or credential is persisted.',
    '  const detail = `${String(error?.code || error?.name || "StartupError")}: ${String(error?.message || "startup failed").slice(0, 300)}`;',
    '  fs.writeFileSync(diagnosticFile, detail, { mode: 0o600 });',
    '  process.exit(1);',
    '}',
  ].join('\n');
  const childProcess = startChild(script, {
      NODE_ENV: production ? 'production' : 'test',
      CLINIC_TEST_MODE: testMode ? '1' : '0',
      ADMIN_PASSWORD: TEST_PASSWORD,
      CLINIC_DB: files.dbPath,
      BACKUP_DIR: files.backupDir,
      SMS_OUTBOX_PATH: files.outboxPath,
      UPLOAD_DIR: path.join(files.directory, 'uploads'),
      HOST: '127.0.0.1',
      PORT: '0',
      OTP_RESEND_SECONDS: '0',
      OTP_PHONE_MAX: '20',
      OTP_IP_MAX: '20',
      OTP_VERIFY_MAX: '20',
      RATE_API_LIMIT: '1000',
      TRUST_PROXY: '0',
      // Production webhook scenarios must exercise the real provider. The
      // nonproduction console scenario deliberately keeps the env at console.
      SMS_PROVIDER: production && webhookUrl ? 'webhook' : 'console',
    },
  'isolated server', diagnosticFile);
  const state = { ...childProcess, exited: false, base: '', controlBase: '' };
  state.exit.then(() => { state.exited = true; running.delete(state); });
  running.add(state);
  try {
    const ready = JSON.parse(await waitForFile(readyPath, state, 'Timed out starting isolated server', 15000));
    const port = Number(ready.port);
    assert.ok(Number.isInteger(port) && port > 0, 'server must bind an ephemeral port');
    if (webhookUrl) await waitForFile(smsConfiguredPath, state, 'Timed out configuring isolated SMS', 5000);
    state.base = `http://127.0.0.1:${port}`;
    state.controlBase = `http://127.0.0.1:${ready.controlPort}`;
    return state;
  } catch (error) {
    await stopServer(state).catch(() => {});
    throw error;
  }
}

async function waitForFile(file, state, timeoutMessage, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (await Promise.race([
      state.exit.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 50)),
    ])) {
      const result = await state.exit;
      throw new Error(
        `Isolated server exited before becoming ready (${result.code ?? result.signal}); ` +
        (state.errors() || 'startup diagnostics were not captured')
      );
    }
  }
  throw new Error(timeoutMessage);
}

async function stopServer(state) {
  if (!state || state.exited) {
    if (state?.exit) await state.exit;
    await state?.cleanup();
    return;
  }
  running.delete(state);
  try {
    if (!state.controlBase) {
      state.child.kill('SIGKILL');
      await finishChild(state, 5000);
      return;
    }
    await fetch(`${state.controlBase}/shutdown`, {
      method: 'POST',
      headers: { 'x-test-shutdown': SHUTDOWN_KEY, Connection: 'close' },
      signal: AbortSignal.timeout(5000),
    });
    const result = await finishChild(state, 5000);
    assert.equal(result.code, 0, `isolated server exited unexpectedly (${result.code ?? result.signal})`);
  } finally {
    if (!state.exited) {
      state.child.kill('SIGKILL');
      await state.exit;
    }
    await state.cleanup();
  }
}

/** A webhook receiver which deliberately never records or logs the OTP body. */
async function startSmsReceiver(statusCode = 200) {
  let requests = 0;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      requests += 1;
      res.writeHead(statusCode, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end('{}');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}/sms`,
    requests: () => requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Never include response bodies or cookies in assertion messages. */
async function api(state, pathname, { method = 'GET', body, cookie } = {}) {
  const response = await fetch(state.base + pathname, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      Connection: 'close',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    // Status and headers remain assertable without reflecting arbitrary text.
  }
  return { status: response.status, data, setCookie: response.headers.get('set-cookie') };
}

function assertNoOtpOrSessionResponse(response, expectedStatus, { allowDevCode = false } = {}) {
  assert.equal(response.status, expectedStatus, 'unexpected HTTP status');
  assert.ok(response.data && typeof response.data === 'object', 'response must be JSON');
  if (!allowDevCode) assert.equal(Object.hasOwn(response.data, 'devCode'), false, 'devCode must be absent');
  assert.equal(response.setCookie, null, 'request-otp must not set a session cookie');
}

function smsLog(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare('SELECT provider, status, purpose FROM sms_log ORDER BY id').all()
      .map((row) => ({ ...row }));
  } finally {
    db.close();
  }
}

async function verifyTestLogin(state, mobile, devCode) {
  const verified = await api(state, VERIFY_OTP, {
    method: 'POST',
    body: { mobile, code: devCode, firstName: 'زهرا' },
  });
  assert.equal(verified.status, 200, 'verify-code must accept the isolated test OTP');
  assert.match(verified.setCookie || '', /^clinic_patient=[^;]+;/, 'verification must issue a patient session');
  assert.match(verified.setCookie || '', /;\s*HttpOnly(?:;|$)/i);
  const me = await api(state, '/api/patient/me', { cookie: verified.setCookie.split(';')[0] });
  assert.equal(me.status, 200);
  assert.equal(me.data?.patient?.mobile, mobile);
  assert.equal(me.data?.patient?.firstName, 'زهرا');
}

test('production + disabled SMS: 503 and no OTP/session/outbox mutation', async (t) => {
  const files = temporaryFiles('clinic-otp-prod-disabled-');
  const state = await startServer({ production: true, testMode: false, files });
  t.after(async () => {
    await stopServer(state);
    fs.rmSync(files.directory, { recursive: true, force: true });
  });
  const before = dbCounts(files.dbPath);
  assert.deepEqual(before, { otp_codes: 0, patient_sessions: 0, sms_log: 0 });
  const response = await api(state, REQUEST_OTP, {
    method: 'POST',
    body: { mobile: '09121112233' },
  });
  assertNoOtpOrSessionResponse(response, 503);
  assert.deepEqual(dbCounts(files.dbPath), before, 'disabled SMS must fail before OTP issuance');
  assert.equal(fs.existsSync(files.outboxPath), false, 'disabled SMS must not write an outbox');
  const anonymous = await api(state, '/api/patient/me');
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.data?.patient, null);
});

test('production + explicit test mode + successful webhook: 200, never devCode/session', async (t) => {
  const files = temporaryFiles('clinic-otp-prod-webhook-');
  const receiver = await startSmsReceiver();
  const state = await startServer({ production: true, testMode: true, files, webhookUrl: receiver.url });
  t.after(async () => {
    await stopServer(state);
    await receiver.close();
    fs.rmSync(files.directory, { recursive: true, force: true });
  });
  const response = await api(state, REQUEST_OTP, {
    method: 'POST',
    body: { mobile: '09121112234' },
  });
  assertNoOtpOrSessionResponse(response, 200);
  assert.equal(response.data.sent, true);
  assert.equal(response.data.smsSent, true);
  assert.equal(receiver.requests(), 1, 'successful loopback webhook must be called once');
  const counts = dbCounts(files.dbPath);
  assert.equal(counts.otp_codes, 1, 'successful production delivery should issue one OTP');
  assert.equal(counts.patient_sessions, 0, 'requesting OTP must not create a session');
  assert.equal(counts.sms_log, 1);
  assert.equal(fs.statSync(files.outboxPath).size > 0, true, 'outbox must stay under the temp directory');

  // Also exercise real backup creation against this isolated production DB.
  const script = [
    'console.log = () => {}; console.warn = () => {}; console.error = () => {};',
    "const { closeDB } = await import('./server/db.js');",
    "const { runBackup } = await import('./server/lib/backup.js');",
    "const result = runBackup({ tag: 'otp-isolated' });",
    'closeDB();',
    'process.exit(result.ok ? 0 : 1);',
  ].join('\n');
  const backup = startChild(script, {
      NODE_ENV: 'production',
      ADMIN_PASSWORD: TEST_PASSWORD,
      CLINIC_DB: files.dbPath,
      BACKUP_DIR: files.backupDir,
      SMS_OUTBOX_PATH: files.outboxPath,
    },
  'isolated backup', path.join(files.directory, 'backup-diagnostic.log'));
  try {
    const exit = await finishChild(backup);
    assert.equal(exit.code, 0, 'runBackup failed');
    const backupPath = path.join(files.backupDir, 'clinic-otp-isolated.db');
    assert.equal(fs.statSync(backupPath).size > 0, true, 'backup must be a nonempty temp file');
  } finally {
    await backup.cleanup();
  }
});

test('production + failed webhook delivery: 503 without code disclosure or session', async (t) => {
  const files = temporaryFiles('clinic-otp-prod-failed-');
  const receiver = await startSmsReceiver(500);
  const state = await startServer({ production: true, testMode: true, files, webhookUrl: receiver.url });
  t.after(async () => {
    await stopServer(state);
    await receiver.close();
    fs.rmSync(files.directory, { recursive: true, force: true });
  });
  const response = await api(state, REQUEST_OTP, {
    method: 'POST',
    body: { mobile: '09121112235' },
  });
  assertNoOtpOrSessionResponse(response, 503);
  assert.equal(receiver.requests(), 1);
  assert.deepEqual(dbCounts(files.dbPath), { otp_codes: 1, patient_sessions: 0, sms_log: 1 });
});

test('nonproduction + explicit test mode: devCode login authenticates /me', async (t) => {
  const files = temporaryFiles('clinic-otp-nonprod-');
  const state = await startServer({ production: false, testMode: true, files });
  t.after(async () => {
    await stopServer(state);
    fs.rmSync(files.directory, { recursive: true, force: true });
  });
  const mobile = '09121112236';
  const requested = await api(state, REQUEST_OTP, { method: 'POST', body: { mobile } });
  assertNoOtpOrSessionResponse(requested, 200, { allowDevCode: true });
  assert.equal(requested.data.sent, true);
  assert.equal(requested.data.smsSent, false);
  assert.match(String(requested.data.devCode || ''), /^\d{6}$/, 'test mode must return a six-digit devCode');
  await verifyTestLogin(state, mobile, requested.data.devCode);
  assert.equal(dbCounts(files.dbPath).patient_sessions, 1);
});

test('nonproduction console test cannot call an enabled DB webhook; devCode login works', async (t) => {
  const files = temporaryFiles('clinic-otp-forced-console-');
  const receiver = await startSmsReceiver();
  const state = await startServer({ production: false, testMode: true, files, webhookUrl: receiver.url });
  t.after(async () => {
    await stopServer(state);
    await receiver.close();
    fs.rmSync(files.directory, { recursive: true, force: true });
  });
  const mobile = '09121112237';
  const requested = await api(state, REQUEST_OTP, { method: 'POST', body: { mobile } });
  assertNoOtpOrSessionResponse(requested, 200, { allowDevCode: true });
  assert.equal(requested.data.sent, true);
  assert.equal(requested.data.smsSent, false);
  assert.match(String(requested.data.devCode || ''), /^\d{6}$/);
  assert.equal(receiver.requests(), 0, 'an enabled DB webhook must not receive a local test OTP');
  await verifyTestLogin(state, mobile, requested.data.devCode);
  assert.deepEqual(smsLog(files.dbPath), [{ provider: 'console', status: 'logged', purpose: 'otp' }]);
  assert.equal(dbCounts(files.dbPath).patient_sessions, 1);
});

test.after(async () => {
  for (const state of [...running]) await stopServer(state);
  assert.equal(running.size, 0, 'every spawned server must exit');
});
