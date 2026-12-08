/**
 * بازنشانی رمز پنل مدیریت از خط فرمان:
 *   node server/reset-password.js "رمز-جدید"
 *
 * همهٔ نشست‌های فعال باطل می‌شوند تا اگر کسی قبلاً وارد شده بود، از پنل خارج شود.
 */
import { openDB, getDB, getSetting, setSetting } from './db.js';
import { hashPassword } from './lib/password.js';

const next = process.argv[2];

if (!next || next.length < 8) {
  console.error('رمز جدید باید حداقل ۸ کاراکتر باشد.\nمثال: node server/reset-password.js "MyNewPass123"');
  process.exit(1);
}
if (/^[a-zA-Zآ-ی]+$/.test(next)) {
  console.error('رمز جدید باید ترکیبی از حرف و رقم باشد (رمز فقط‌حرفی امن نیست).');
  process.exit(1);
}

openDB();
setSetting('admin', {
  ...getSetting('admin'),
  passwordHash: hashPassword(next),
  mustChangePassword: false,
  updatedAt: new Date().toISOString(),
});

// باطل‌کردن همهٔ نشست‌های پنل (اگر کسی با رمز قبلی وارد شده بود)
const revoked = getDB().prepare('DELETE FROM sessions').run().changes;

console.log('✅ رمز عبور پنل مدیریت با موفقیت بازنشانی شد.');
if (revoked) console.log(`   ${revoked} نشست فعال باطل شد؛ همه باید دوباره وارد شوند.`);