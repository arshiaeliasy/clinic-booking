/**
 * Run browser checks against a disposable clinic server and fixture.
 *   node tools/isolated-browser-check.mjs pages-check
 *   node tools/isolated-browser-check.mjs ui-check flow-check
 *
 * The runner never discovers, stops or replaces an existing application server.
 * Browser checks use their existing explicit CDP endpoint (normally port 9222).
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureParent = path.join(projectRoot, '.runtime-redesign', 'test-runs');
const checks = process.argv.slice(2);
if (!checks.length) {
  console.error('Usage: node tools/isolated-browser-check.mjs <check-name> [...checks]');
  process.exitCode = 2;
} else {
  await run();
}

async function run() {
  const allowed = new Set([
    'pages-check', 'ui-check', 'flow-check', 'deep-check', 'hero3d-check',
    'standalone-check', 'composition-check', 'empty-state-check', 'palette-check', 'screenshots',
  ]);
  for (const check of checks) {
    if (!allowed.has(check)) throw new Error(`Unknown browser check: ${check}`);
  }
  fs.mkdirSync(fixtureParent, { recursive: true });
  const root = fs.mkdtempSync(path.join(fixtureParent, 'run-'));
  const canonicalRoot = fs.realpathSync(root);
  if (path.dirname(canonicalRoot) !== fs.realpathSync(fixtureParent) || !/^run-/.test(path.basename(canonicalRoot))) {
    throw new Error('Refusing a fixture outside .runtime-redesign/test-runs');
  }
  const token = crypto.randomBytes(32).toString('hex');
  const password = `Ui-${crypto.randomBytes(18).toString('base64url')}-9`;
  const readyFile = path.join(canonicalRoot, 'ready.json');
  const paths = {
    CLINIC_DB: path.join(canonicalRoot, 'data', 'clinic.db'),
    UPLOAD_DIR: path.join(canonicalRoot, 'data', 'uploads'),
    BACKUP_DIR: path.join(canonicalRoot, 'data', 'backups'),
    SMS_OUTBOX_PATH: path.join(canonicalRoot, 'data', 'sms-outbox.log'),
  };
  let child;
  let childExit;
  let result = 1;
  try {
    child = spawn(process.execPath, ['server/index.js'], {
      cwd: projectRoot,
      stdio: 'inherit',
      env: {
        ...process.env,
        ...paths,
        CLINIC_TEST_MODE: '1',
        SMS_PROVIDER: 'console',
        ADMIN_PASSWORD: password,
        HOST: '127.0.0.1',
        PORT: '0',
        CLINIC_READY_FILE: readyFile,
        CLINIC_ISOLATION_TOKEN: token,
      },
    });
    childExit = new Promise((resolve) => {
      child.once('error', (error) => resolve({ code: null, signal: null, error }));
      child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    let evidence;
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const earlyExit = await Promise.race([
        childExit.then((value) => ({ exited: value })),
        new Promise((resolve) => setTimeout(() => resolve(null), 100)),
      ]);
      if (earlyExit) throw new Error(`Isolated server exited before readiness: ${JSON.stringify(earlyExit.exited)}`);
      if (fs.existsSync(readyFile)) {
        evidence = JSON.parse(fs.readFileSync(readyFile, 'utf8'));
        break;
      }
    }
    if (!evidence) throw new Error('Timed out waiting for isolated server readiness');
    validateEvidence(evidence, { token, pid: child.pid, root: canonicalRoot, paths });
    const origin = new URL(evidence.origin).origin;
    console.log(`Isolated server ready: ${origin} (PID ${child.pid})`);
    for (const check of checks) {
      const shots = path.join(canonicalRoot, 'artifacts', check);
      fs.mkdirSync(shots, { recursive: true });
      result = await new Promise((resolve, reject) => {
        const checkChild = spawn(process.execPath, [path.join('tools', `${check}.mjs`), origin], {
          cwd: projectRoot,
          stdio: 'inherit',
          env: {
            ...process.env,
            ...paths,
            CLINIC_TEST_RUNNER: 'isolated-browser-check-v1',
            CLINIC_ISOLATED_ROOT: canonicalRoot,
            CLINIC_SERVER_PID: String(child.pid),
            CLINIC_READY_FILE: readyFile,
            CLINIC_ISOLATION_TOKEN: token,
            CLINIC_TEST_MODE: '1',
            SMS_PROVIDER: 'console',
            ADMIN_PASSWORD: password,
            SHOTS_DIR: shots,
          },
        });
        checkChild.once('error', reject);
        checkChild.once('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
      });
      if (result !== 0) break;
    }
  } finally {
    try {
      if (child && child.exitCode === null && child.signalCode === null) {
        await stopChild(child, childExit);
      }
    } finally {
      removeFixture(canonicalRoot);
    }
  }
  process.exitCode = result;
}

function removeFixture(root) {
  // Both paths are re-resolved and bounded immediately before deletion.
  const safeRoot = fs.realpathSync(root);
  const relative = path.relative(fs.realpathSync(fixtureParent), safeRoot);
  if (!/^run-[A-Za-z0-9_-]{6,}$/.test(relative)) throw new Error('Refusing to remove an unvalidated fixture');
  fs.rmSync(safeRoot, { recursive: true, force: true });
  console.log(`Removed isolated fixture: ${safeRoot}`);
}

function validateEvidence(evidence, { token, pid, root, paths }) {
  if (evidence.token !== token || evidence.pid !== pid) throw new Error('Readiness identity mismatch');
  if (evidence.root !== root) throw new Error('Readiness fixture root mismatch');
  const origin = new URL(evidence.origin || evidence.url);
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || origin.pathname !== '/' || origin.username || origin.password) {
    throw new Error('Readiness origin is not the requested loopback server');
  }
  if (!origin.port || Number(origin.port) !== evidence.port || !Number.isInteger(evidence.port) || evidence.port < 1 || evidence.port > 65535 || evidence.url !== origin.origin) {
    throw new Error('Readiness port mismatch');
  }
  for (const [key, expected] of Object.entries(paths)) {
    const actual = path.resolve(evidence.paths?.[key] || '');
    const relative = path.relative(root, actual);
    if (actual !== expected || !relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`Readiness path mismatch: ${key}`);
    }
    let canonical = actual;
    try {
      canonical = fs.realpathSync(actual);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
      canonical = path.join(fs.realpathSync(path.dirname(actual)), path.basename(actual));
    }
    if (evidence.realpaths?.[key] !== canonical) throw new Error(`Readiness realpath mismatch: ${key}`);
  }
}

async function stopChild(child, childExit) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  const graceful = await Promise.race([
    childExit.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 10000)),
  ]);
  if (!graceful) throw new Error(`Own isolated server PID ${child.pid} did not stop after SIGTERM`);
}
