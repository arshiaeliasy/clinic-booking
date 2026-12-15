/**
 * پشتیبان‌گیری خودکار از دیتابیس.
 *
 * از `VACUUM INTO` استفاده می‌کند که یک کپی سالم و فشرده از دیتابیس باز می‌سازد
 * (بدون نیاز به بستن سرور) و برخلاف کپی ساده، فایل‌های WAL را هم در خود دارد.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getDB, getSetting } from '../db.js';
import { config } from '../config.js';

export function backupDir() {
  return path.join(config.root, 'data', 'backups');
}

function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
}

function todayTag(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}`;
}

export function listBackups() {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^clinic-.*\.db$/.test(f))
    .map((f) => {
      const stat = fs.statSync(path.join(dir, f));
      return { name: f, size: stat.size, createdAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => (a.name < b.name ? 1 : -1));
}

/**
 * گرفتن یک بکاپ تازه.
 * @param {{keep?:number, tag?:string}} [opts]
 */
export function runBackup({ keep = null, tag = null } = {}) {
  const settings = getSetting('backup') || {};
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });

  // برچسب ورودی فقط با حروف/رقم/خط تیره مجاز است تا از خروج از پوشهٔ بکاپ جلوگیری شود
  const safeTag = tag ? String(tag).replace(/[^a-z0-9_-]/gi, '').slice(0, 60) : '';
  const name = `clinic-${safeTag || stamp()}.db`;
  const target = path.join(dir, name);
  if (fs.existsSync(target)) return { ok: true, name, reused: true, dir };

  // مسیر در دستور SQL داخل کوتیشن تک قرار می‌گیرد؛ کوتیشن را امن می‌کنیم
  const safePath = target.replace(/'/g, "''");
  try {
    getDB().exec(`VACUUM INTO '${safePath}'`);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }

  const pruned = pruneBackups(keep ?? (Number(settings.keep) || 30));
  return { ok: true, name, dir, pruned, size: fs.statSync(target).size };
}

/** نگه‌داشتن فقط N نسخهٔ آخر */
export function pruneBackups(keep = 30) {
  const list = listBackups();
  const max = Math.max(1, Number(keep) || 30);
  let removed = 0;
  for (const file of list.slice(max)) {
    try {
      fs.unlinkSync(path.join(backupDir(), file.name));
      removed += 1;
    } catch {
      /* noop */
    }
  }
  return removed;
}

/** آیا امروز بکاپ گرفته شده است؟ */
export function hasBackupToday(now = new Date()) {
  const tag = `clinic-${todayTag(now)}`;
  return listBackups().some((b) => b.name.startsWith(tag));
}

export function backupStats() {
  const list = listBackups();
  return {
    count: list.length,
    latest: list[0] || null,
    totalSize: list.reduce((sum, b) => sum + b.size, 0),
    dir: backupDir(),
  };
}