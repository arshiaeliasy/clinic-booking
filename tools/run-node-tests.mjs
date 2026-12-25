/**
 * اجرای آزمون‌های node --test با پرچم سازگار با نسخهٔ Node.
 *
 * چرا لازم است؟
 *   پرچم «اجرای همهٔ فایل‌ها در یک پردازش» در Node 22.8 با نام
 *   --experimental-test-isolation اضافه شد و از Node 23.6 به
 *   --test-isolation تغییر نام داد. CI روی Node 22 اجرا می‌شود و
 *   توسعهٔ محلی ممکن است Node جدیدتر باشد؛ این اسکریپت نام درست را
 *   بر اساس نسخهٔ در حال اجرا انتخاب می‌کند تا هر دو سبز بمانند.
 *
 *   node tools/run-node-tests.mjs [--vm-modules] [--concurrency=N] <files...>
 */
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
let vmModules = false;
let concurrency = null;
const files = [];
for (const arg of args) {
  if (arg === '--vm-modules') vmModules = true;
  else if (arg.startsWith('--concurrency=')) concurrency = arg.slice('--concurrency='.length);
  else files.push(arg);
}
if (!files.length) {
  console.error('usage: node tools/run-node-tests.mjs [--vm-modules] [--concurrency=N] <files...>');
  process.exit(2);
}

const [major, minor] = process.versions.node.split('.').map(Number);
const renamed = major > 23 || (major === 23 && minor >= 6);
const isolationFlag = renamed ? '--test-isolation=none' : '--experimental-test-isolation=none';

const nodeArgs = [];
if (vmModules) nodeArgs.push('--experimental-vm-modules');
nodeArgs.push('--test', isolationFlag);
if (concurrency) nodeArgs.push(`--test-concurrency=${concurrency}`);
nodeArgs.push(...files);

const result = spawnSync(process.execPath, nodeArgs, { stdio: 'inherit' });
process.exit(result.status ?? 1);