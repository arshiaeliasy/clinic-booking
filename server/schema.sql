/** اسکیمای دیتابیس — نسخهٔ ۲ (حساب بیمار، کد ورود، پیامک) */
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

/* ─── تنظیمات (کلید/مقدار JSON) ─────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

/* ─── بیماران ────────────────────────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS patients (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name    TEXT    NOT NULL,
  last_name     TEXT    NOT NULL,
  mobile        TEXT    NOT NULL,
  national_code TEXT    UNIQUE,                      -- خالی مجاز (رزرو تلفنی)
  age           INTEGER,                             -- سن (اختیاری برای بیماران قدیمی)
  notes         TEXT    NOT NULL DEFAULT '',
  created_at    TEXT    NOT NULL,
  updated_at    TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_patients_mobile ON patients(mobile);
CREATE INDEX IF NOT EXISTS idx_patients_name   ON patients(last_name, first_name);

/* ─── نوبت‌ها ────────────────────────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS appointments (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  tracking_code    TEXT    NOT NULL UNIQUE,
  patient_id       INTEGER NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
  appointment_date TEXT    NOT NULL,                -- تاریخ میلادی YYYY-MM-DD
  start_minute     INTEGER NOT NULL,                -- دقیقه از نیمه‌شب (960 = 16:00)
  duration_min     INTEGER NOT NULL,
  visit_type       TEXT    NOT NULL,
  status           TEXT    NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','confirmed','done','cancelled','no_show')),
  source           TEXT    NOT NULL DEFAULT 'online'
                   CHECK (source IN ('online','manual')),
  booked_for_self  INTEGER NOT NULL DEFAULT 1,
  booker_name      TEXT    NOT NULL DEFAULT '',
  booker_mobile    TEXT    NOT NULL DEFAULT '',
  complaint        TEXT    NOT NULL DEFAULT '',      -- مشکل به صورت خلاصه
  note             TEXT    NOT NULL DEFAULT '',
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appt_date   ON appointments(appointment_date);
CREATE INDEX IF NOT EXISTS idx_appt_status ON appointments(status);
CREATE INDEX IF NOT EXISTS idx_appt_patient ON appointments(patient_id);

/* قفل دیتابیسی روی یک اسلات: دو نوبت فعال با یک شروع ممکن نیست */
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_slot
  ON appointments(appointment_date, start_minute)
  WHERE status <> 'cancelled';

/* ─── تعطیلی‌ها و مرخصی‌ها ───────────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS closures (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  date         TEXT    NOT NULL,                    -- تاریخ میلادی YYYY-MM-DD
  start_minute INTEGER,                             -- NULL = کل روز
  end_minute   INTEGER,                             -- NULL = کل روز
  reason       TEXT    NOT NULL DEFAULT '',
  created_at   TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_closures_date ON closures(date);

/* ─── نشست‌های پنل مدیریت ───────────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
/* ─── کدهای یک‌بارمصرف ورود بیمار (OTP) ─────────────────────────────────── */
CREATE TABLE IF NOT EXISTS otp_codes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  phone       TEXT    NOT NULL,
  code_hash   TEXT    NOT NULL,
  purpose     TEXT    NOT NULL DEFAULT 'login',
  attempts    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL,
  expires_at  TEXT    NOT NULL,
  consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes(phone, created_at);

/* ─── نشست‌های بیمار ────────────────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS patient_sessions (
  token      TEXT PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_psessions_patient ON patient_sessions(patient_id);

/* ─── نظرات و امتیاز بیماران ───────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS reviews (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id     INTEGER REFERENCES patients(id)     ON DELETE SET NULL,
  appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
  author_name    TEXT    NOT NULL,
  mobile         TEXT    NOT NULL DEFAULT '',        -- هرگز عمومی نمایش داده نمی‌شود
  rating         INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body           TEXT    NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','approved','rejected')),
  verified       INTEGER NOT NULL DEFAULT 0,         -- شمارهٔ موبایل با یک نوبت مطب مطابقت داشت
  reply          TEXT    NOT NULL DEFAULT '',        -- پاسخ مطب که زیر نظر نمایش داده می‌شود
  reply_at       TEXT,
  created_at     TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reviews_status ON reviews(status, created_at);
CREATE INDEX IF NOT EXISTS idx_reviews_mobile ON reviews(mobile);

/* ─── لیست انتظار (وقتی نوبت روز پر است) ────────────────────────────────── */
CREATE TABLE IF NOT EXISTS waitlist (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_name  TEXT    NOT NULL,
  mobile        TEXT    NOT NULL,
  prefer_date   TEXT,                                  -- YYYY-MM-DD یا NULL = هر روز
  visit_type    TEXT    NOT NULL DEFAULT '',
  note          TEXT    NOT NULL DEFAULT '',
  status        TEXT    NOT NULL DEFAULT 'waiting'
                CHECK (status IN ('waiting','offered','claimed','expired','cancelled')),
  offered_date  TEXT,
  offered_start INTEGER,
  offered_at    TEXT,
  created_at    TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_waitlist_status ON waitlist(status, created_at);
CREATE INDEX IF NOT EXISTS idx_waitlist_mobile ON waitlist(mobile);

/* ─── کاربران پنل: پزشک و منشی ──────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS staff (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    NOT NULL UNIQUE,
  display_name  TEXT    NOT NULL DEFAULT '',
  role          TEXT    NOT NULL DEFAULT 'nurse' CHECK (role IN ('doctor','nurse')),
  password_hash TEXT    NOT NULL,
  totp_secret   TEXT    NOT NULL DEFAULT '',
  /* شمارهٔ آخرین بازهٔ زمانیِ کد دومرحله‌ای که مصرف شده — ضد استفادهٔ مجدد همان کد */
  totp_last_step INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at    TEXT    NOT NULL
);

/* ─── لاگ فعالیت پنل (چه کسی چه کاری کرد) ───────────────────────────────── */
CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT    NOT NULL DEFAULT '',
  role       TEXT    NOT NULL DEFAULT '',
  action     TEXT    NOT NULL,
  entity     TEXT    NOT NULL DEFAULT '',
  entity_id  TEXT    NOT NULL DEFAULT '',
  detail     TEXT    NOT NULL DEFAULT '',
  ip         TEXT    NOT NULL DEFAULT '',
  created_at TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity, entity_id);

/* ─── پیوست‌های پروندهٔ بیمار و گالری ───────────────────────────────────── */
CREATE TABLE IF NOT EXISTS attachments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id    INTEGER REFERENCES patients(id) ON DELETE CASCADE,
  appointment_id INTEGER,
  kind          TEXT    NOT NULL DEFAULT 'document',   -- document | gallery
  title         TEXT    NOT NULL DEFAULT '',
  filename      TEXT    NOT NULL,                      -- نام ذخیره‌شده روی دیسک
  original_name TEXT    NOT NULL DEFAULT '',
  mime          TEXT    NOT NULL DEFAULT '',
  size          INTEGER NOT NULL DEFAULT 0,
  consent       INTEGER NOT NULL DEFAULT 0,            -- رضایت کتبی بیمار (برای گالری)
  published     INTEGER NOT NULL DEFAULT 0,            -- نمایش عمومی در گالری
  created_at    TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attach_patient ON attachments(patient_id);
CREATE INDEX IF NOT EXISTS idx_attach_kind ON attachments(kind, published);

/* ─── پیام‌های زمان‌بندی‌شده (یادآوری، پس از عمل، کنترل، لیست انتظار) ───── */
CREATE TABLE IF NOT EXISTS scheduled_messages (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER,
  patient_id     INTEGER,
  kind           TEXT    NOT NULL
                 CHECK (kind IN ('reminder_24h','reminder_3h','postop','recall','waitlist','intake')),
  send_at        TEXT    NOT NULL,                     -- ISO (UTC)
  text           TEXT    NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','sent','failed','cancelled')),
  sent_at        TEXT,
  error          TEXT    NOT NULL DEFAULT '',
  created_at     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sched_status ON scheduled_messages(status, send_at);
CREATE INDEX IF NOT EXISTS idx_sched_appt ON scheduled_messages(appointment_id);

/* ─── اعضای خانواده (یک حساب برای چند بیمار) ───────────────────────────── */
CREATE TABLE IF NOT EXISTS family_links (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_patient_id  INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  member_patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  relation          TEXT    NOT NULL DEFAULT '',
  created_at        TEXT    NOT NULL,
  UNIQUE (owner_patient_id, member_patient_id)
);

/* ─── تاریخچهٔ پیامک‌ها ─────────────────────────────────────────────────── */
CREATE TABLE IF NOT EXISTS sms_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  phone          TEXT    NOT NULL,
  text           TEXT    NOT NULL,
  purpose        TEXT    NOT NULL DEFAULT '',
  provider       TEXT    NOT NULL DEFAULT '',
  status         TEXT    NOT NULL DEFAULT 'pending',
  error          TEXT    NOT NULL DEFAULT '',
  appointment_id INTEGER,
  created_at     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sms_created ON sms_log(created_at);
