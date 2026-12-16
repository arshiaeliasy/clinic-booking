/**
 * رمز یک‌بارمصرف زمانی (TOTP) طبق RFC 6238 — برای ورود دومرحله‌ای پنل.
 * سازگار با Google Authenticator، Authy و اپ‌های مشابه (SHA-1، ۶ رقم، بازهٔ ۳۰ ثانیه).
 */
import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input) {
  const clean = String(input || '')
    .toUpperCase()
    .replace(/[=\s-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** کلید مخفی جدید (۲۰ بایت → ۳۲ کاراکتر base32) */
export function generateSecret(bytes = 20) {
  return base32Encode(crypto.randomBytes(bytes));
}

/** کد ۶ رقمی برای یک زمان مشخص */
export function totpCode(secret, timeMs = Date.now(), step = 30, digits = 6) {
  const counter = Math.floor(timeMs / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 10 ** digits).padStart(digits, '0');
}

/**
 * کد واردشده با کدام بازهٔ زمانی مطابقت دارد؟ (تحمل یک بازه قبل/بعد)
 *
 * خروجی «شمارهٔ بازه» است نه فقط درست/غلط، تا فراخوان بتواند بازهٔ مصرف‌شده را
 * ثبت کند و همان کد دوباره به کار نرود (RFC 6238 §5.2).
 *
 * @returns {number|null} شمارهٔ بازه در صورت تطابق، وگرنه null
 */
export function matchTotpStep(secret, code, { window = 1, now = Date.now(), step = 30 } = {}) {
  const given = String(code || '').replace(/\D/g, '');
  if (!secret || given.length !== 6) return null;
  const current = Math.floor(now / 1000 / step);
  for (let i = -window; i <= window; i += 1) {
    const counter = current + i;
    const expected = totpCode(secret, counter * step * 1000, step);
    if (expected.length === given.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given))) {
      return counter;
    }
  }
  return null;
}

/**
 * بررسی کد واردشده با پنجرهٔ زمانی (تحمل یک بازه قبل/بعد).
 * @param {string} secret
 * @param {string} code
 * @param {{window?:number, now?:number}} [opts]
 */
export function verifyTotp(secret, code, opts = {}) {
  return matchTotpStep(secret, code, opts) !== null;
}

/** آدرس otpauth برای اسکن با اپ Authenticator */
export function otpauthUrl({ secret, label, issuer }) {
  const params = new URLSearchParams({
    secret: String(secret || ''),
    issuer: String(issuer || 'Clinic'),
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${encodeURIComponent(label || 'clinic')}?${params.toString()}`;
}
