/** گرفتن اسکرین‌شات از صفحات اصلی: node tools/screenshots.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { openPage, sleep } from './cdp.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:4321';
const OUT = path.resolve('docs/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const page = await openPage(9222, { width: 1440, height: 1000 });

// صفحهٔ اصلی (دسکتاپ)
await page.goto(`${BASE}/`, { settle: 2400 });
await page.screenshot(path.join(OUT, 'home-desktop.png'), { fullPage: true });

// مسیر رزرو
await page.click('.calendar-day[data-date]:not(.is-disabled):not(.is-closed)');
await page.waitFor(`document.querySelectorAll('#slotsHost .slot:not(:disabled)').length > 0`, 6000);
await page.click('#slotsHost .slot:not(:disabled)');
await sleep(250);
await page.screenshot(path.join(OUT, 'booking-calendar.png'));

// بخش نقشه و حساب بیمار
await page.eval(`document.querySelector('#location')?.scrollIntoView({ block: 'start' })`);
await sleep(600);
// نقشه به‌صورت تنبل بارگذاری می‌شود؛ تا آماده‌شدن iframe صبر می‌کنیم تا اسکرین‌شات نقشهٔ واقعی باشد
try {
  await page.waitFor(`document.querySelector('#mapEmbed')?.classList.contains('is-loaded')`, 15000);
} catch {
  console.log('هشدار: نقشهٔ گوگل در زمان مقرر بارگذاری نشد (اسکرین‌شات با نقشهٔ شماتیک ثبت می‌شود).');
}
await sleep(1200);
await page.screenshot(path.join(OUT, 'map-section.png'));

await page.eval(`document.querySelector('#account')?.scrollIntoView({ block: 'start' })`);
await sleep(600);
await page.screenshot(path.join(OUT, 'account-section.png'));

// بخش نظرات بیماران و پرسش‌های متداول
await page.eval(`document.querySelector('#reviews')?.scrollIntoView({ block: 'start' })`);
await sleep(700);
await page.screenshot(path.join(OUT, 'reviews-section.png'));

await page.eval(`document.querySelector('#faq')?.scrollIntoView({ block: 'start' })`);
await sleep(600);
await page.screenshot(path.join(OUT, 'faq-section.png'));

// صفحه‌های محتوایی سئو
for (const [route, name] of [
  ['/khadamat', 'services-index.png'],
  ['/khadamat/sinuzit', 'service-page.png'],
  ['/maghalat', 'articles-index.png'],
  ['/maghalat/maraghebat-baad-az-jarahi-bini', 'article-page.png'],
  ['/tamas', 'contact-page.png'],
  ['/soalat-motadavval', 'faq-page.png'],
  ['/darbare', 'about-page.png'],
  ['/status', 'status-page.png'],
  ['/inja-nist', 'not-found.png'],
]) {
  await page.goto(`${BASE}${route}`, { settle: 1600 });
  await page.screenshot(path.join(OUT, name), { fullPage: true });
}

// بخش «راهنمای نوبت‌گیری» در صفحهٔ اصلی (ایموجی‌ها و انیمیشن‌ها)
await page.goto(`${BASE}/`, { settle: 2000 });
await page.eval(`document.querySelector('#howto')?.scrollIntoView({ block: 'start' })`);
await sleep(900);
await page.screenshot(path.join(OUT, 'howto-section.png'));

// برگشت به صفحهٔ اصلی برای ادامهٔ اسکرین‌شات‌ها
await page.goto(`${BASE}/`, { settle: 1800 });

// تم روشن سایت
await page.eval(`document.documentElement.setAttribute('data-theme', 'light')`);
await sleep(700);
await page.screenshot(path.join(OUT, 'home-light.png'), { fullPage: true });
await page.eval(`document.documentElement.setAttribute('data-theme', 'dark')`);
await sleep(400);

// موبایل
await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await page.goto(`${BASE}/`, { settle: 2000 });
await page.screenshot(path.join(OUT, 'home-mobile.png'), { fullPage: true });

// پنل مدیریت
await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await page.send('Network.clearBrowserCookies');
await page.goto(`${BASE}/admin`, { settle: 800 });
await page.screenshot(path.join(OUT, 'admin-login.png'));

await page.type('#password', process.env.ADMIN_PASSWORD || 'Arshia1385');
await page.click('#loginBtn');
await page.waitFor(`document.querySelectorAll('#statHost .stat').length === 4`, 8000);
await sleep(900);
// امروز ممکن است تعطیل باشد؛ یک روز جلو می‌رویم تا برنامهٔ واقعی دیده شود
for (let i = 0; i < 3; i += 1) {
  const hasRows = await page.eval(`document.querySelectorAll('#dashBody .tl-row.is-booked').length > 0`);
  if (hasRows) break;
  await page.click('#nextBtn');
  await sleep(900);
}
await page.screenshot(path.join(OUT, 'admin-dashboard.png'));

await page.click('.segmented [data-mode="week"]');
await page.waitFor(`document.querySelectorAll('.board-col').length === 7`, 6000);
await sleep(400);
await page.screenshot(path.join(OUT, 'admin-week.png'));

await page.click('.segmented [data-mode="month"]');
await page.waitFor(`document.querySelectorAll('[data-day]').length >= 28`, 6000);
await sleep(400);
await page.screenshot(path.join(OUT, 'admin-month.png'));

await page.click('[data-view="appointments"]');
await page.waitFor(`!!document.querySelector('#qInput')`, 5000);
await sleep(700);
await page.screenshot(path.join(OUT, 'admin-appointments.png'));

await page.click('[data-view="patients"]');
await page.waitFor(`!!document.querySelector('#pq')`, 5000);
await sleep(800);
await page.screenshot(path.join(OUT, 'admin-patients.png'));

// نماهای تازهٔ پنل
for (const [view, name] of [
  ['reviews', 'admin-reviews.png'],
  ['waitlist', 'admin-waitlist.png'],
  ['reports', 'admin-reports.png'],
  ['staff', 'admin-staff.png'],
  ['audit', 'admin-audit.png'],
  ['backups', 'admin-backups.png'],
]) {
  await page.click(`[data-view="${view}"]`);
  await sleep(1500);
  await page.screenshot(path.join(OUT, name));
}

await page.click('[data-view="closures"]');
await page.waitFor(`!!document.querySelector('#saveClosure')`, 5000);
await sleep(800);
await page.screenshot(path.join(OUT, 'admin-closures.png'));

await page.click('[data-view="settings"]');
await page.waitFor(`!!document.querySelector('#cName')`, 5000);
await sleep(500);
await page.screenshot(path.join(OUT, 'admin-settings.png'));

// بخش پیامک
await page.eval(`document.querySelector('#smsCard')?.scrollIntoView({ block: 'center' })`);
await sleep(400);
await page.screenshot(path.join(OUT, 'admin-sms.png'));

// کارت سئو
await page.eval(`document.querySelector('#seoCard')?.scrollIntoView({ block: 'start' })`);
await sleep(700);
await page.screenshot(path.join(OUT, 'admin-seo.png'));

// تم روشن پنل
await page.eval(`document.documentElement.setAttribute('data-theme', 'light')`);
await sleep(600);
await page.screenshot(path.join(OUT, 'admin-light.png'));
await page.eval(`document.documentElement.setAttribute('data-theme', 'dark')`);
await sleep(400);

await page.close();
console.log(`✔ اسکرین‌شات‌ها در ${OUT} ذخیره شد.`);