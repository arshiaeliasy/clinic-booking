/**
 * ذخیره‌سازی فایل‌های پیوست (پروندهٔ بیمار و گالری مطب).
 *
 * امنیت:
 *  • نوع فایل با «امضای فایل» (magic bytes) تشخیص داده می‌شود، نه با پسوند یا هدر مرورگر.
 *  • فقط تصویر (JPEG/PNG/WebP) و PDF پذیرفته می‌شود.
 *  • نام فایل روی دیسک تصادفی است و هرگز از نام کاربر ساخته نمی‌شود (ضد path traversal).
 *  • فایل‌ها بیرون از پوشهٔ public ذخیره می‌شوند و فقط از مسیر کنترل‌شده قابل خواندن‌اند.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';

export const UPLOAD_DIR = config.uploadDir;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** سقف کل فضای پیوست‌ها تا دیسک سرور پر نشود */
export const MAX_TOTAL_BYTES = Number(process.env.MAX_UPLOAD_TOTAL_BYTES || 500 * 1024 * 1024);
export const SAFE_FILENAME = /^[a-z0-9-]{6,60}\.(jpg|png|webp|pdf)$/;

/** رمزگشایی امن رشتهٔ ورودی (ورودی خرابِ «%» نباید خطای ۵۰۰ بسازد) */
export function safeDecode(value, max = 160) {
  const raw = String(value ?? '').slice(0, max);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const startsWith = (buf, bytes) => bytes.every((b, i) => buf[i] === b);

const SIGNATURES = [
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    mime: 'image/png',
    ext: 'png',
    test: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    mime: 'image/webp',
    ext: 'webp',
    test: (b) => b.length > 12 && b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP',
  },
  {
    mime: 'application/pdf',
    ext: 'pdf',
    test: (b) => b.length > 4 && b.slice(0, 4).toString('latin1') === '%PDF',
  },
];

/** @returns {{mime:string, ext:string}|null} */
export function detectType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  for (const sig of SIGNATURES) {
    if (sig.test(buffer)) return { mime: sig.mime, ext: sig.ext };
  }
  return null;
}

export function ensureUploadDir() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  return UPLOAD_DIR;
}

/**
 * ذخیرهٔ فایل.
 * @param {Buffer} buffer
 * @returns {{ok:true, filename:string, mime:string, size:number}|{ok:false, error:string}}
 */
export function saveUpload(buffer) {
  if (!buffer || !buffer.length) return { ok: false, error: 'فایل خالی است.' };
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { ok: false, error: `حجم فایل باید کمتر از ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} مگابایت باشد.` };
  }
  const type = detectType(buffer);
  if (!type) return { ok: false, error: 'فقط تصویر (JPG/PNG/WebP) یا فایل PDF پذیرفته می‌شود.' };

  // سقف کل فضای مصرفی (ضد پرکردن دیسک با آپلود انبوه)
  const stats = uploadStats();
  if (stats.size + buffer.length > MAX_TOTAL_BYTES) {
    return { ok: false, error: 'فضای ذخیره‌سازی پیوست‌ها پر شده است؛ با پشتیبانی تماس بگیرید.' };
  }

  ensureUploadDir();
  const filename = `${Date.now().toString(36)}-${crypto.randomBytes(8).toString('hex')}.${type.ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer, { mode: 0o600 });
  return { ok: true, filename, mime: type.mime, size: buffer.length };
}

/** مسیر امن یک فایل ذخیره‌شده */
export function uploadPath(filename) {
  const name = path.basename(String(filename || ''));
  if (!SAFE_FILENAME.test(name)) return null;
  const full = path.join(UPLOAD_DIR, name);
  if (!full.startsWith(UPLOAD_DIR + path.sep)) return null;
  return fs.existsSync(full) ? full : null;
}

export function deleteUpload(filename) {
  const full = uploadPath(filename);
  if (!full) return false;
  try {
    fs.unlinkSync(full);
    return true;
  } catch {
    return false;
  }
}

export function uploadStats() {
  try {
    const files = fs.readdirSync(UPLOAD_DIR);
    let size = 0;
    for (const f of files) {
      try {
        size += fs.statSync(path.join(UPLOAD_DIR, f)).size;
      } catch {
        /* noop */
      }
    }
    return { count: files.length, size };
  } catch {
    return { count: 0, size: 0 };
  }
}
