import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { DEFAULT_SETTINGS, defaultSetting } from './seed.js';
import { hashPassword } from './lib/password.js';
import crypto from 'node:crypto';

let _db = null;
let _dbPath = null;

export function getDB() {
  if (!_db) openDB();
  return _db;
}

/**
 * باز کردن دیتابیس. اگر همان مسیر قبلاً باز بوده، همان اتصال برگردانده می‌شود
 * (تا اتصال‌های باز و قفل‌شدن فایل روی ویندوز ایجاد نشود).
 */
export function openDB(file = config.dbPath) {
  if (_db) {
    if (_dbPath === file) return _db;
    try {
      _db.close();
    } catch {
      /* noop */
    }
    _db = null;
  }

  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(fs.readFileSync(path.join(config.root, 'server', 'schema.sql'), 'utf8'));
  migrate(db);
  _db = db;
  _dbPath = file;
  seedSettings(db);
  return db;
}

function hasColumn(db, table, column) {
  try {
    return db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .some((c) => c.name === column);
  } catch {
    return false;
  }
}

/** مهاجرت دیتابیس‌های قبلی (افزودن ستون‌های جدید بدون از دست رفتن داده) */
function migrate(db) {
  if (!hasColumn(db, 'patients', 'age')) {
    db.exec('ALTER TABLE patients ADD COLUMN age INTEGER');
  }
  if (!hasColumn(db, 'staff', 'totp_last_step')) {
    db.exec('ALTER TABLE staff ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn(db, 'appointments', 'complaint')) {
    db.exec("ALTER TABLE appointments ADD COLUMN complaint TEXT NOT NULL DEFAULT ''");
  }

  /* ─── نسخهٔ ۴: یادآوری، تأیید حضور، فرم پیش از ویزیت، مالی و کنترل ─── */
  const appointmentColumns = [
    ['confirmed_at', 'TEXT'],
    ['reminder_stage', "TEXT NOT NULL DEFAULT ''"],
    ['intake_json', "TEXT NOT NULL DEFAULT ''"],
    ['fee', 'INTEGER NOT NULL DEFAULT 0'],
    ['insurance', "TEXT NOT NULL DEFAULT ''"],
    ['recall_on', 'TEXT'],
    ['reschedule_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['waitlist_id', 'INTEGER'],
  ];
  for (const [column, type] of appointmentColumns) {
    if (!hasColumn(db, 'appointments', column)) {
      db.exec(`ALTER TABLE appointments ADD COLUMN ${column} ${type}`);
    }
  }

  /* ─── نسخهٔ ۴: نشست‌ها می‌توانند به کاربر پنل (منشی/پزشک) وصل باشند ─── */
  if (!hasColumn(db, 'sessions', 'staff_id')) {
    db.exec('ALTER TABLE sessions ADD COLUMN staff_id INTEGER');
  }
  if (!hasColumn(db, 'sessions', 'label')) {
    db.exec("ALTER TABLE sessions ADD COLUMN label TEXT NOT NULL DEFAULT ''");
  }
}

export function closeDB() {
  if (_db) {
    try {
      _db.close();
    } catch {
      /* noop */
    }
    _db = null;
    _dbPath = null;
  }
}

export let adminPasswordJustGenerated = false;

function seedSettings(db) {
  const now = new Date().toISOString();
  const exists = db.prepare('SELECT 1 AS x FROM settings WHERE key = ?');
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)');

  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (exists.get(key)) continue;
    let value = defaultSetting(key);
    if (key === 'admin') {
      value = { ...value, passwordHash: hashPassword(config.initialAdminPassword), mustChangePassword: true };
      if (config.initialAdminPasswordGenerated) {
        adminPasswordJustGenerated = true;
        console.warn(
          '\x1b[33m⚠  رمز تصادفی اولیهٔ پنل مدیریت: \x1b[1m' +
            config.initialAdminPassword +
            '\x1b[0m\x1b[33m\n   این رمز فقط همین یک‌بار نمایش داده می‌شود؛ آن را ذخیره کنید.\n' +
            '   پس از اولین ورود، تغییر آن اجباری است.\x1b[0m'
        );
      }
    }
    if (key === 'security') {
      value = { ...value, otpSecret: crypto.randomBytes(24).toString('hex') };
    }
    insert.run(key, JSON.stringify(value), now);
  }
}

/* ─── خواندن/نوشتن تنظیمات ─────────────────────────────────────────────── */
export function getSetting(key) {
  const row = getDB().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  const fallback = defaultSetting(key);
  if (!row) return fallback;
  try {
    const parsed = JSON.parse(row.value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && fallback && typeof fallback === 'object' && !Array.isArray(fallback)) {
      return { ...fallback, ...parsed };
    }
    return parsed;
  } catch {
    return fallback;
  }
}

export function setSetting(key, value) {
  getDB()
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(key, JSON.stringify(value), new Date().toISOString());
}

/**
 * کلید امضای توکن‌های پیامکی و هش کدهای ورود.
 *
 * اگر در تنظیمات نبود یا خالی/کوتاه بود، همین‌جا یک کلید تصادفی ساخته و ذخیره
 * می‌شود. این کار جلوی «رازِ پیش‌فرضِ داخل سورس» را می‌گیرد: هیچ حالت خرابی‌ای
 * نباید توکن قابل‌جعل تولید کند.
 */
export function getOtpSecret() {
  const security = getSetting('security') || {};
  const current = typeof security.otpSecret === 'string' ? security.otpSecret : '';
  if (current.length >= 32) return current;
  const fresh = crypto.randomBytes(24).toString('hex');
  setSetting('security', { ...security, otpSecret: fresh });
  return fresh;
}

/** تنظیمات عمومی برای فرانت‌اند (بدون رمز مدیریت) */
export function publicSettings() {
  const admin = getSetting('admin');
  const seo = getSetting('seo');
  return {
    clinic: getSetting('clinic'),
    schedule: getSetting('schedule'),
    booking: getSetting('booking'),
    visitTypes: getSetting('visitTypes'),
    services: getSetting('services'),
    reviews: getSetting('reviews'),
    /** یادآوری و پیامک اطلاع‌رسانی (بدون کلید API) */
    reminders: getSetting('reminders'),
    /** نسخهٔ کردی سایت */
    kurdish: { enabled: getSetting('kurdish').enabled === true },
    /** فقط بخش‌های قابل نمایش سئو (کلیدهای محرمانه اینجا نیستند) */
    seo: {
      siteUrl: seo.siteUrl || '',
      keywords: seo.keywords || '',
      ogImage: seo.ogImage || '',
      indexable: seo.indexable !== false,
      faq: Array.isArray(seo.faq) ? seo.faq : [],
    },
    needsPasswordChange: Boolean(admin?.mustChangePassword),
  };
}

/* ─── تراکنش سریال (BEGIN IMMEDIATE) برای جلوگیری از رزرو هم‌زمان ─────── */
export function transaction(fn) {
  const db = getDB();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* noop */
    }
    throw err;
  }
}

export function isoNow() {
  return new Date().toISOString();
}
