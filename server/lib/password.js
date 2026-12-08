import crypto from 'node:crypto';

const KEYLEN = 64;
const OPTS = { N: 16384, r: 8, p: 1 };

/** تولید هش امن رمز عبور با scrypt — قالب: scrypt$salt$hash */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, KEYLEN, OPTS).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored) return false;
  const [algo, salt, hash] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  let expected;
  try {
    expected = Buffer.from(hash, 'hex');
  } catch {
    return false;
  }
  const actual = crypto.scryptSync(String(password), salt, expected.length, OPTS);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/** کد پیگیری ۸ کاراکتری بدون حروف مشابه (O/0, I/1) */
export function makeTrackingCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

export function makeToken() {
  return crypto.randomBytes(32).toString('hex');
}