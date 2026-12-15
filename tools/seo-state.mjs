// خواندن وضعیت فعلی تنظیمات سئو از دیتابیس (فقط خواندن — هیچ تغییری نمی‌دهد)
// اجرا:  node tools/seo-state.mjs
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dbPath = process.env.CLINIC_DB || path.join(root, 'data', 'clinic.db');

const db = new DatabaseSync(dbPath, { readOnly: true });
const get = (key) => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
};

const clinic = get('clinic') || {};
const seo = get('seo') || {};
const reviews = get('reviews') || {};

const show = (label, value) => {
  const v = value === undefined || value === null || value === '' ? '«خالی»' : String(value);
  console.log(`  ${label.padEnd(22)} : ${v}`);
};

console.log(`\nدیتابیس: ${dbPath}\n`);

console.log('— مطب —');
show('نام پزشک', clinic.doctorName);
show('تخصص', clinic.specialty);
show('شهر', clinic.city);
show('آدرس', clinic.address);
show('تلفن', clinic.phone);
show('واتساپ', clinic.whatsapp);
show('اینستاگرام', clinic.instagram);
show('عرض جغرافیایی', clinic.latitude);
show('طول جغرافیایی', clinic.longitude);

console.log('\n— سئو —');
show('دامنهٔ سایت', seo.siteUrl);
show('کد تأیید گوگل', seo.googleVerification);
show('تصویر پیش‌نمایش', seo.ogImage);
show('نمایه‌سازی', seo.indexable !== false ? 'فعال' : 'خاموش');
show('تعداد پرسش متداول', Array.isArray(seo.faq) ? seo.faq.length : 0);
show('کلمات کلیدی', (seo.keywords || '').split(',').filter(Boolean).length + ' مورد');

console.log('\n— نظرات —');
show('بخش نظرات', reviews.enabled !== false ? 'فعال' : 'خاموش');
const count = db.prepare("SELECT COUNT(*) AS c FROM reviews WHERE status = 'approved'").get();
show('نظرات تأییدشده', count?.c ?? 0);

const schedule = get('schedule') || {};
show('روزهای کاری', (schedule.workDays || []).length);

db.close();
