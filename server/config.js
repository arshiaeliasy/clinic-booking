import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');

export const config = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 4321),
  root: ROOT,
  publicDir: path.join(ROOT, 'public'),
  dbPath: process.env.CLINIC_DB || path.join(ROOT, 'data', 'clinic.db'),
  /** پوشهٔ پیوست‌ها (بیرون از public تا مستقیم قابل دانلود نباشد) */
  uploadDir: process.env.UPLOAD_DIR || path.join(ROOT, 'data', 'uploads'),
  /**
   * رمز اولیهٔ پنل مدیریت (فقط وقتی دیتابیس تازه ساخته می‌شود استفاده می‌شود).
   * ⚠️ این مقدار داخل سورس است؛ اگر مخزن عمومی است، حتماً آن را عوض کنید
   *    (پنل → تنظیمات مطب → تغییر رمز) یا با متغیر محیطی ADMIN_PASSWORD بدهید.
   */
  initialAdminPassword: process.env.ADMIN_PASSWORD || 'Arshia1385',
  sessionDays: 7,
  cookieName: 'clinic_sid',
  timezone: 'Asia/Tehran',
  /**
   * اگر پشت Nginx/پروکسی هستید مقدار TRUST_PROXY=1 بدهید تا IP واقعی
   * از هدر X-Forwarded-For خوانده شود؛ در غیر این صورت هدر جعلی قابل سوءاستفاده است.
   */
  trustProxy: process.env.TRUST_PROXY === '1',
  /**
   * فهرست میزبان‌های مجاز (با کاما جدا شوند). اگر خالی باشد، هر میزبانی که
   * قالب معتبری داشته باشد پذیرفته می‌شود. برای امنیت بیشتر در سرور واقعی
   * مقدار بدهید: ALLOWED_HOSTS=drellyasi.ir,www.drellyasi.ir
   */
  allowedHosts: String(process.env.ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
  /** آدرس پایهٔ جایگزین وقتی میزبان درخواست در فهرست مجاز نیست */
  publicOrigin: String(process.env.PUBLIC_ORIGIN || '').replace(/\/+$/, ''),
  /**
   * محدودسازی پنل مدیریت به چند IP (اختیاری):
   * ADMIN_IP_ALLOWLIST=127.0.0.1,192.168.1.10
   */
  adminIpAllowlist: String(process.env.ADMIN_IP_ALLOWLIST || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean),
  otp: {
    /** اعتبار کد ورود (ثانیه) */
    ttlSeconds: Number(process.env.OTP_TTL_SECONDS || 120),
    /** فاصلهٔ مجاز بین دو ارسال کد برای یک شماره (ثانیه) */
    resendSeconds: Number(process.env.OTP_RESEND_SECONDS ?? 60),
    /** سقف ارسال کد برای یک شماره */
    phoneMax: Number(process.env.OTP_PHONE_MAX || 5),
    phoneWindowMs: Number(process.env.OTP_PHONE_WINDOW_MS || 15 * 60 * 1000),
    /** سقف ارسال کد از یک IP در ساعت */
    ipMax: Number(process.env.OTP_IP_MAX || 12),
    ipWindowMs: Number(process.env.OTP_IP_WINDOW_MS || 60 * 60 * 1000),
    /** سقف تلاش برای بررسی کد از یک IP */
    verifyMax: Number(process.env.OTP_VERIFY_MAX || 30),
  },
  limits: {
    bodyBytes: Number(process.env.MAX_BODY_BYTES || 256 * 1024),
    login: { max: 6, windowMs: 10 * 60 * 1000, lockMs: 10 * 60 * 1000 },
    booking: { max: Number(process.env.RATE_BOOK_LIMIT || 8), windowMs: 30 * 60 * 1000 },
    track: { max: Number(process.env.RATE_TRACK_LIMIT || 30), windowMs: 10 * 60 * 1000 },
    review: { max: Number(process.env.RATE_REVIEW_LIMIT || 4), windowMs: 6 * 60 * 60 * 1000 },
    /** سقف کلی درخواست‌های API از هر IP در دقیقه */
    api: { max: Number(process.env.RATE_API_LIMIT || 900), windowMs: 60 * 1000 },
  },
};

export const STATUS_LABELS = {
  pending: 'در انتظار تأیید',
  confirmed: 'تأیید شده',
  done: 'انجام شد',
  cancelled: 'لغو شده',
  no_show: 'عدم مراجعه',
};

export const STATUS_ORDER = ['pending', 'confirmed', 'done', 'no_show', 'cancelled'];

/** وضعیت‌هایی که اسلات را اشغال می‌کنند */
export const ACTIVE_STATUSES = ['pending', 'confirmed', 'done', 'no_show'];