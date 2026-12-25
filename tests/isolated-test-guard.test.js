import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireIsolatedBrowserTarget } from '../tools/isolated-test-guard.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureParent = path.join(projectRoot, '.runtime-redesign', 'test-runs');
const dataKeys = ['CLINIC_DB', 'UPLOAD_DIR', 'BACKUP_DIR', 'SMS_OUTBOX_PATH'];
const envKeys = [
  'CLINIC_TEST_RUNNER', 'CLINIC_ISOLATION_TOKEN', 'CLINIC_ISOLATED_ROOT',
  'CLINIC_SERVER_PID', 'CLINIC_READY_FILE', 'CLINIC_TEST_MODE', 'SMS_PROVIDER',
  'ADMIN_PASSWORD', 'SHOTS_DIR', ...dataKeys,
];

function saveEnvironment() {
  return new Map(envKeys.map((key) => [key, process.env[key]]));
}

function restoreEnvironment(saved) {
  for (const key of envKeys) {
    const value = saved.get(key);
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
  }
}

function makeFixture(t) {
  const saved = saveEnvironment();
  fs.mkdirSync(fixtureParent, { recursive: true });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(fixtureParent, 'run-')));
  t.after(() => {
    try {
      restoreEnvironment(saved);
    } finally {
      const safeRoot = fs.realpathSync(root);
      if (path.dirname(safeRoot) !== fs.realpathSync(fixtureParent) || !/^run-[A-Za-z0-9_-]{6,}$/.test(path.basename(safeRoot))) {
        throw new Error('Refusing to remove an invalid guard-test fixture');
      }
      fs.rmSync(safeRoot, { recursive: true, force: true });
    }
  });
  const data = path.join(root, 'data');
  const shots = path.join(root, 'artifacts', 'guard-test');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(shots, { recursive: true });
  const paths = {
    CLINIC_DB: path.join(data, 'clinic.db'),
    UPLOAD_DIR: path.join(data, 'uploads'),
    BACKUP_DIR: path.join(data, 'backups'),
    SMS_OUTBOX_PATH: path.join(data, 'sms-outbox.log'),
  };
  fs.mkdirSync(paths.UPLOAD_DIR);
  fs.mkdirSync(paths.BACKUP_DIR);
  fs.writeFileSync(paths.CLINIC_DB, '', { flag: 'wx' });
  const realpaths = Object.fromEntries(dataKeys.map((key) => [key,
    // Outbox is intentionally absent: readiness canonicalizes its existing parent.
    key === 'SMS_OUTBOX_PATH'
      ? path.join(fs.realpathSync(data), path.basename(paths[key]))
      : fs.realpathSync(paths[key]),
  ]));
  const token = crypto.randomBytes(32).toString('hex');
  const password = `Ui-${crypto.randomBytes(18).toString('base64url')}-9`;
  const port = 20000 + crypto.randomInt(20000, 40000);
  const origin = `http://127.0.0.1:${port}`;
  const readyFile = path.join(root, 'ready.json');
  const evidence = {
    token,
    pid: process.pid,
    root,
    origin,
    url: origin,
    port,
    paths,
    realpaths,
  };
  fs.writeFileSync(readyFile, `${JSON.stringify(evidence)}\n`, { flag: 'wx' });
  Object.assign(process.env, {
    CLINIC_TEST_RUNNER: 'isolated-browser-check-v1',
    CLINIC_ISOLATION_TOKEN: token,
    CLINIC_ISOLATED_ROOT: root,
    CLINIC_SERVER_PID: String(process.pid),
    CLINIC_READY_FILE: readyFile,
    CLINIC_TEST_MODE: '1',
    SMS_PROVIDER: 'console',
    ADMIN_PASSWORD: password,
    SHOTS_DIR: shots,
    ...paths,
  });
  return {
    root,
    origin,
    readyFile,
    paths,
    realpaths,
    password,
    writeEvidence() {
      fs.writeFileSync(readyFile, `${JSON.stringify(evidence)}\n`);
    },
    evidence,
  };
}

test('accepts only a complete matching isolated fixture', (t) => {
  const fixture = makeFixture(t);
  const result = requireIsolatedBrowserTarget(fixture.origin, { adminPassword: true });
  assert.equal(result.base, fixture.origin);
  assert.equal(result.shots, path.join(fixture.root, 'artifacts', 'guard-test'));
  Reflect.deleteProperty(process.env, 'SHOTS_DIR');
  assert.deepEqual(requireIsolatedBrowserTarget(`${fixture.origin}/`), { base: fixture.origin, shots: '' });
});

test('rejects a missing runner identity and malformed isolation token', (t) => {
  const fixture = makeFixture(t);
  process.env.CLINIC_TEST_RUNNER = '';
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /isolated-browser-check/);
  process.env.CLINIC_TEST_RUNNER = 'isolated-browser-check-v1';
  process.env.CLINIC_ISOLATION_TOKEN = 'a'.repeat(64);
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /token\/PID/);
  process.env.CLINIC_ISOLATION_TOKEN = fixture.evidence.token;
  fixture.evidence.token = 'not-a-random-token';
  fixture.writeEvidence();
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /token\/PID/);
});

test('rejects an unowned, invalid or mismatched PID before probing it', (t) => {
  const fixture = makeFixture(t);
  process.env.CLINIC_SERVER_PID = String(process.pid + 1);
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /runner-owned PID/);
  process.env.CLINIC_SERVER_PID = String(process.pid);
  fixture.evidence.pid = -1;
  fixture.writeEvidence();
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /token\/PID/);
});

test('rejects localhost, other hosts, non-HTTP and non-origin base URLs', (t) => {
  const fixture = makeFixture(t);
  const { port } = fixture.evidence;
  for (const target of [
    `http://localhost:${port}`,
    `http://[::1]:${port}`,
    `http://127.0.0.2:${port}`,
    `https://127.0.0.1:${port}`,
    `${fixture.origin}/admin`,
    `${fixture.origin}/?next=admin`,
  ]) {
    assert.throws(() => requireIsolatedBrowserTarget(target), /Mutation checks|Base URL/);
  }
  fixture.evidence.origin = `http://localhost:${port}`;
  fixture.writeEvidence();
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /canonical isolated loopback origin/);
});

test('rejects a missing actual port and a port mismatch', (t) => {
  const fixture = makeFixture(t);
  assert.throws(() => requireIsolatedBrowserTarget('http://127.0.0.1'), /actual-port/);
  fixture.evidence.port += 1;
  fixture.evidence.origin = `http://127.0.0.1:${fixture.evidence.port}`;
  fixture.evidence.url = fixture.evidence.origin;
  fixture.writeEvidence();
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /port does not match|readiness evidence/);
  process.env.CLINIC_READY_FILE = fixture.readyFile.replace(/[A-Za-z0-9_-]{6}/, 'other1');
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin));
});

test('rejects a readiness root different from the canonical fixture root', (t) => {
  const fixture = makeFixture(t);
  fixture.evidence.root = fixtureParent;
  fixture.writeEvidence();
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /root or runner-owned PID/);
  fixture.evidence.root = fixture.root;
  fixture.writeEvidence();
  process.env.CLINIC_ISOLATED_ROOT = fixtureParent;
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /random run directory/);
});

test('rejects missing, raw-mismatched and realpath-mismatched data paths', (t) => {
  const fixture = makeFixture(t);
  const original = process.env.CLINIC_DB;
  Reflect.deleteProperty(process.env, 'CLINIC_DB');
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /CLINIC_DB.*absolute path/);
  process.env.CLINIC_DB = original;

  fixture.evidence.paths.CLINIC_DB = path.join(fixture.root, 'data', 'other.db');
  fixture.writeEvidence();
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /CLINIC_DB does not match/);
  fixture.evidence.paths.CLINIC_DB = original;
  fixture.evidence.realpaths.CLINIC_DB = path.join(fixture.root, 'data', 'other.db');
  fixture.writeEvidence();
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /CLINIC_DB does not match/);
  fixture.evidence.realpaths.CLINIC_DB = fixture.realpaths.CLINIC_DB;
  fixture.writeEvidence();
  process.env.CLINIC_DB = path.relative(projectRoot, original);
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /CLINIC_DB.*absolute path/);
});

test('rejects an isolated-looking path whose realpath escapes the fixture', (t) => {
  const fixture = makeFixture(t);
  const outside = path.join(fixtureParent, 'outside-guard-target.db');
  process.env.CLINIC_DB = outside;
  fixture.evidence.paths.CLINIC_DB = outside;
  fixture.evidence.realpaths.CLINIC_DB = path.join(fs.realpathSync(fixtureParent), path.basename(outside));
  fixture.writeEvidence();
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /inside the isolated fixture root/);
});

test('rejects default, empty and non-random admin credentials', (t) => {
  const fixture = makeFixture(t);
  for (const password of ['', 'Arshia1385', 'not-empty', 'Ui-short-9']) {
    process.env.ADMIN_PASSWORD = password;
    assert.throws(() => requireIsolatedBrowserTarget(fixture.origin, { adminPassword: true }), /random credential/);
  }
  process.env.ADMIN_PASSWORD = fixture.password;
  assert.doesNotThrow(() => requireIsolatedBrowserTarget(fixture.origin, { adminPassword: true }));
});

test('rejects readiness aliases and artifact paths outside the fixture', (t) => {
  const fixture = makeFixture(t);
  const alias = path.join(fixture.root, 'nested', '..', 'ready.json');
  process.env.CLINIC_READY_FILE = alias;
  assert.doesNotThrow(() => requireIsolatedBrowserTarget(fixture.origin));
  process.env.CLINIC_READY_FILE = fixture.readyFile;
  process.env.SHOTS_DIR = fixtureParent;
  assert.throws(() => requireIsolatedBrowserTarget(fixture.origin), /SHOTS_DIR.*inside/);
});
