/**
 * Guard synchronous و بدون اثر جانبی برای تست‌هایی که داده تغییر می‌دهند.
 * فراخوانی guard عمداً پیش از openPage انجام می‌شود؛ import ایستای cdp.mjs
 * به‌خودیِ خود اتصال مرورگر باز نمی‌کند.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureParent = path.join(projectRoot, '.runtime-redesign', 'test-runs');
const dataKeys = ['CLINIC_DB', 'UPLOAD_DIR', 'BACKUP_DIR', 'SMS_OUTBOX_PATH'];

function absolutePath(file, label) {
  if (typeof file !== 'string' || !file || !path.isAbsolute(file)) {
    throw new Error(`${label} must be an explicit absolute path`);
  }
  return path.resolve(file);
}

function canonicalPath(file, label) {
  const absolute = absolutePath(file, label);
  try {
    return fs.realpathSync(absolute);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
    return path.join(fs.realpathSync(path.dirname(absolute)), path.basename(absolute));
  }
}

function assertInsideRoot(file, root, label) {
  const relative = path.relative(root, file);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error(`${label} must resolve inside the isolated fixture root`);
  }
  return file;
}

export function requireIsolatedBrowserTarget(explicitBase, { adminPassword = false } = {}) {
  if (process.env.CLINIC_TEST_RUNNER !== 'isolated-browser-check-v1') {
    throw new Error('Mutation checks must run through tools/isolated-browser-check.mjs');
  }
  const token = process.env.CLINIC_ISOLATION_TOKEN || '';
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('A random 64-character isolation token is required');
  if (process.env.CLINIC_TEST_MODE !== '1' || process.env.SMS_PROVIDER !== 'console') {
    throw new Error('Mutation checks require test OTP mode and the console SMS provider');
  }
  if (adminPassword && !/^Ui-[A-Za-z0-9_-]{24}-9$/.test(process.env.ADMIN_PASSWORD || '')) {
    throw new Error('ADMIN_PASSWORD must be the random credential supplied by the isolated runner');
  }
  const configuredRoot = absolutePath(process.env.CLINIC_ISOLATED_ROOT, 'CLINIC_ISOLATED_ROOT');
  const root = fs.realpathSync(configuredRoot);
  if (configuredRoot !== root) throw new Error('CLINIC_ISOLATED_ROOT must be its canonical realpath');
  const canonicalParent = fs.realpathSync(fixtureParent);
  const relativeRoot = path.relative(canonicalParent, root);
  if (path.dirname(root) !== canonicalParent || !/^run-[A-Za-z0-9_-]{6,}$/.test(relativeRoot)) {
    throw new Error(`Fixture must be a random run directory under ${fixtureParent}`);
  }
  if (!fs.statSync(root).isDirectory()) throw new Error('Isolated fixture root does not exist');
  const configuredReadyFile = absolutePath(process.env.CLINIC_READY_FILE, 'CLINIC_READY_FILE');
  const readyFile = fs.realpathSync(configuredReadyFile);
  if (readyFile !== configuredReadyFile || path.dirname(readyFile) !== root || path.basename(readyFile) !== 'ready.json') {
    throw new Error('Readiness file must be the canonical ready.json directly inside the fixture root');
  }
  if (!fs.statSync(readyFile).isFile()) throw new Error('Readiness evidence must be a regular file');
  const evidence = JSON.parse(fs.readFileSync(readyFile, 'utf8'));
  if (evidence.token !== token || !Number.isSafeInteger(evidence.pid) || evidence.pid <= 0) {
    throw new Error('Readiness token/PID does not match this isolated run');
  }
  if (evidence.root !== root || process.env.CLINIC_SERVER_PID !== String(evidence.pid)) {
    throw new Error('Readiness root or runner-owned PID does not match this isolated run');
  }
  process.kill(evidence.pid, 0);
  if (!explicitBase) throw new Error('An explicit base URL from the isolated runner is required');
  const base = new URL(explicitBase);
  const origin = new URL(evidence.origin);
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password || !base.port) {
    throw new Error('Mutation checks only accept http://127.0.0.1:<actual-port>');
  }
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || origin.username || origin.password || !origin.port || evidence.origin !== origin.origin || evidence.url !== origin.origin) {
    throw new Error('Readiness origin is not the canonical isolated loopback origin');
  }
  if (base.href !== origin.href || base.pathname !== '/' || base.search || base.hash) {
    throw new Error('Base URL does not match the isolated server readiness evidence');
  }
  if (!Number.isSafeInteger(evidence.port) || evidence.port < 1 || evidence.port > 65535 || Number(base.port) !== evidence.port) {
    throw new Error('Readiness port does not match the base URL');
  }
  for (const key of dataKeys) {
    const envPath = absolutePath(process.env[key], key);
    const envRealpath = canonicalPath(envPath, key);
    const evidencePath = absolutePath(evidence.paths?.[key], `readiness ${key}`);
    const evidenceRealpath = absolutePath(evidence.realpaths?.[key], `readiness realpath ${key}`);
    assertInsideRoot(envRealpath, root, key);
    if (envPath !== evidencePath || envRealpath !== evidenceRealpath) {
      throw new Error(`${key} does not match isolated readiness evidence`);
    }
  }
  if (process.env.SHOTS_DIR) {
    const shots = canonicalPath(process.env.SHOTS_DIR, 'SHOTS_DIR');
    assertInsideRoot(shots, root, 'SHOTS_DIR');
    return { base: origin.origin, shots };
  }
  return { base: origin.origin, shots: '' };
}
