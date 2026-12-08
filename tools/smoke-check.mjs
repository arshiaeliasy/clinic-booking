/**
 * ماتریس سریع سلامت: همهٔ صفحه‌ها و نقطه‌های API را روی یک دیتابیس موقت بررسی می‌کند.
 *   node tools/smoke-check.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-smoke-'));
process.env.CLINIC_DB = path.join(tmp, 'smoke.db');
process.env.RATE_API_LIMIT = '100000';
process.env.RATE_BOOK_LIMIT = '1000';
process.env.RATE_TRACK_LIMIT = '1000';
process.env.OTP_RESEND_SECONDS = '0';
process.env.OTP_PHONE_MAX = '50';
process.env.OTP_IP_MAX = '50';

const { openDB, closeDB, setSetting, getSetting } = await import('../server/db.js');
openDB();
const { createServer } = await import('../server/index.js');

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const results = [];
async function check(label, pathname, { expect = 200, options = {}, contains = '' } = {}) {
  const res = await fetch(base + pathname, { redirect: 'manual', ...options });
  const text = await res.text();
  const statusOk = Array.isArray(expect) ? expect.includes(res.status) : res.status === expect;
  const containsOk = !contains || text.includes(contains);
  const ok = statusOk && containsOk;
  results.push({ label, pathname, status: res.status, ok, size: text.length });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(38)} ${String(res.status).padEnd(4)} ${String(text.length).padStart(7)}B`);
  return { res, text };
}

console.log('── صفحه‌های HTML ──');
await check('صفحهٔ اصلی', '/');
await check('فهرست خدمات', '/khadamat');
await check('صفحهٔ خدمت', '/khadamat/sinuzit');
await check('دربارهٔ پزشک', '/darbare');
await check('تماس و آدرس', '/tamas');
await check('پرسش‌های متداول', '/soalat-motadavval');
await check('فهرست مقالات', '/maghalat');
await check('مقاله', '/maghalat/goloodard-cherkh');
await check('وضعیت سرویس', '/status', { contains: 'وضعیت سرویس' });
await check('صفحهٔ آفلاین', '/offline.html');
await check('۴۰۴', '/inja-nist', { expect: 404, contains: 'این صفحه پیدا نشد' });
await check('هدایت index.html', '/index.html', { expect: 301 });
await check('هدایت اسلش انتهایی', '/khadamat/', { expect: 301 });

console.log('\n── فایل‌های سئو و PWA ──');
await check('sitemap.xml', '/sitemap.xml', { expect: 200 });
await check('robots.txt', '/robots.txt');
await check('manifest', '/manifest.webmanifest');
await check('تصویر OG', '/og-image.png');
await check('Service Worker', '/sw.js', { contains: "addEventListener('fetch'" });
await check('animations.css', '/css/animations.css', { contains: '@keyframes' });
await check('fx.js', '/js/core/fx.js', { contains: 'export' });

console.log('\n── API عمومی ──');
await check('اطلاعات مطب', '/api/clinic', { contains: '"reminders"' });
await check('دسترس‌پذیری', '/api/availability?from=2026-12-01&to=2026-12-20');
await check('نظرات', '/api/reviews');
await check('گالری', '/api/gallery');
await check('سلامت', '/api/health');
await check('لیست انتظار (اعتبارسنجی)', '/api/waitlist', {
  expect: 422,
  options: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x', mobile: '1' }) },
});

console.log('\n── API پنل (بدون ورود) ──');
for (const p of ['/api/admin/reports', '/api/admin/waitlist', '/api/admin/audit', '/api/admin/staff', '/api/admin/backups', '/api/admin/status']) {
  await check(`محافظت‌شده ${p}`, p, { expect: 401 });
}

console.log('\n── پنل با ورود ──');
const login = await fetch(`${base}/api/admin/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: process.env.ADMIN_PASSWORD || 'Arshia1385' }),
});
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
await check('ورود پنل', '/api/admin/session', { options: { headers: { Cookie: cookie } }, contains: '"authenticated":true' });
for (const p of ['/api/admin/reports', '/api/admin/waitlist', '/api/admin/audit', '/api/admin/staff', '/api/admin/backups', '/api/admin/status', '/api/admin/holidays', '/api/admin/attachments']) {
  await check(`پنل ${p}`, p, { options: { headers: { Cookie: cookie } } });
}

console.log('\n── صفحه‌های لینک پیامکی ──');
const booking = await fetch(`${base}/api/appointments`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    firstName: 'آزمون',
    lastName: 'دودی',
    mobile: '09121110000',
    age: 30,
    nationalCode: '0012345679',
    complaint: 'آزمون سریع',
    visitType: 'first',
    forSelf: true,
    date: '2026-12-15',
    startMinute: 1020,
  }),
});
const bj = await booking.json().catch(() => ({}));
console.log(`     رزرو آزمایشی: ${booking.status} ${bj.appointment?.trackingCode || ''}`);
if (bj.links) {
  await check('صفحهٔ تأیید حضور', bj.links.confirm, { contains: 'تأیید شد' });
  await check('صفحهٔ پرسش لغو', bj.links.cancel, { contains: 'لغو می‌کنید' });
  await check('فرم پیش از ویزیت', bj.links.intake, { contains: 'فرم پیش از ویزیت' });
  await check('فایل تقویم', bj.links.calendarIcs, { contains: 'BEGIN:VCALENDAR' });
}

/* حالت کردی (پیش‌فرض خاموش است) */
const before = getSetting('kurdish');
setSetting('kurdish', { enabled: true });
await check('صفحهٔ کردی (فعال)', '/ku', { contains: 'ناوەڕۆکی' });
setSetting('kurdish', before);

server.close();
closeDB();
fs.rmSync(tmp, { recursive: true, force: true });

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} بررسی موفق`);
if (failed.length) {
  console.log('ناموفق‌ها:');
  for (const f of failed) console.log(`  - ${f.label} (${f.pathname}) → ${f.status}`);
}
process.exit(failed.length ? 1 : 0);
