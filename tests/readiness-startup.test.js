import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = '127.0.0.1';
const serverFile = fileURLToPath(new URL('../server/index.js', import.meta.url));
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-readiness-startup-'));
const dbFile = path.join(tempRoot, 'isolated', 'clinic.db');
const readyFile = path.join(tempRoot, 'readiness', 'ready.json');
let child;

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

async function reserveFreePort() {
  const reservation = net.createServer();
  try {
    await listen(reservation, 0);
    const address = reservation.address();
    assert(address && typeof address !== 'string');
    return address.port;
  } finally {
    if (reservation.listening) await close(reservation);
  }
}

async function verifyControlListener(port) {
  const control = net.createServer();
  try {
    await listen(control, port);
    assert.equal(control.listening, true);
    const address = control.address();
    assert(address && typeof address !== 'string');
    assert.equal(address.port, port);
  } finally {
    if (control.listening) await close(control);
  }
}

async function stopOwnedChild() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

try {
  // Reserve a genuinely free ephemeral port, then release it before the child runs.
  const reservedPort = await reserveFreePort();
  child = spawn(process.execPath, [serverFile], {
    cwd: tempRoot,
    env: {
      PATH: process.env.PATH || process.env.Path || '',
      SystemRoot: process.env.SystemRoot || process.env.SYSTEMROOT || '',
      HOME: tempRoot,
      USERPROFILE: tempRoot,
      TEMP: tempRoot,
      TMP: tempRoot,
      TMPDIR: tempRoot,
      NODE_ENV: 'test',
      ADMIN_PASSWORD: 'readiness-startup-test-only',
      CLINIC_TEST_MODE: '1',
      HOST,
      PORT: '0',
      CLINIC_DB: dbFile,
      UPLOAD_DIR: path.join(tempRoot, 'isolated', 'uploads'),
      BACKUP_DIR: path.join(tempRoot, 'isolated', 'backups'),
      SMS_OUTBOX_PATH: path.join(tempRoot, 'isolated', 'sms-outbox.log'),
      CLINIC_READY_FILE: readyFile,
    },
    stdio: 'inherit',
    windowsHide: true,
  });

  const [code, signal] = await Promise.race([
    once(child, 'exit'),
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error('child did not exit without an isolation token')), 10000);
      timer.unref();
    }),
  ]);

  assert.notEqual(code, 0, 'startup without CLINIC_ISOLATION_TOKEN must fail');
  assert.equal(signal, null, 'the child must reject the configuration itself');
  for (const artifact of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`, readyFile]) {
    assert.equal(fs.existsSync(artifact), false, `unexpected artifact: ${artifact}`);
  }
  assert.deepEqual(fs.readdirSync(tempRoot), [], 'startup must not create any files or directories');

  // A real, short-lived listener on the reserved free port is the network control.
  // The child has exited, so none of its listeners can remain alive.
  await verifyControlListener(reservedPort);
  console.log('PASS readiness startup rejects a missing token before DB/listen side effects');
} finally {
  await stopOwnedChild();
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
