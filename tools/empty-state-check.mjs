/**
 * بررسی تجربهٔ اولین اجرا (دیتابیس خالی) در مرورگر واقعی:
 *   npm run check:empty
 *   node tools/empty-state-check.mjs [http://127.0.0.1:4321]
 *
 * پیش‌نیاز: سروری که روی دیتابیس خالی/تازه بالا آمده باشد و Chrome با پورت
 * اشکال‌زدایی ۹۲۲۲. اگر روی همین دیتابیس `npm run demo` اجرا شده باشد، این
 * بررسی شکست می‌خورد (چون داده دارد)؛ پس روی یک سرور جداگانه اجرا کنید.
 */
import { openPage, sleep } from './cdp.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:4321';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const page = await openPage(9222, { width: 1440, height: 1000 });

try {
  /* سایت بیماران روی دیتابیس خالی */
  await page.goto(`${BASE}/`, { settle: 2000 });
  const site = await page.eval(`({
    services: document.querySelectorAll('.service').length,
    nextDays: document.querySelectorAll('.next-day').length,
    nextDaysEmpty: !!document.querySelector('#nextDays .empty'),
    calDays: document.querySelectorAll('.calendar-day[data-date]').length,
    creds: document.querySelectorAll('.cred').length,
    hasError: !!document.querySelector('.toast-error'),
  })`);
  check('سایت روی دیتابیس خالی بدون خطا بالا می‌آید', !site.hasError, JSON.stringify(site));
  check('خدمات و تقویم و سوابق رندر می‌شوند', site.services === 8 && site.calDays >= 28 && site.creds === 3);

  /* نظرات روی دیتابیس خالی */
  const reviewsEmpty = await page.eval(`({
    average: document.querySelector('#ratingAverage')?.textContent || '',
    empty: !!document.querySelector('#reviewsList .empty'),
    bars: document.querySelectorAll('.rating-bar').length,
    heroHidden: document.querySelector('#heroRating')?.classList.contains('hidden'),
    faq: document.querySelectorAll('#faqList .faq-item').length,
  })`);
  check(
    'بخش نظرات روی دیتابیس خالی حالت خالی دارد',
    reviewsEmpty.empty && reviewsEmpty.average === '—' && reviewsEmpty.bars === 0 && reviewsEmpty.heroHidden,
    JSON.stringify(reviewsEmpty)
  );
  check('پرسش‌های متداول پیش‌فرض نمایش داده می‌شوند', reviewsEmpty.faq >= 3, `${reviewsEmpty.faq} پرسش`);

  await page.click('#writeReview');
  await sleep(300);
  await page.click('#starPicker .star[data-star="5"]');
  await page.type('#rvName', 'اولین بیمار');
  await page.type('#rvBody', 'اولین نظر روی دیتابیس خالی برای بررسی حالت شروع.');
  await page.click('#submitReview');
  await sleep(1500);
  const firstReview = await page.eval(`({
    pending: !!document.querySelector('.review-pending'),
    items: document.querySelectorAll('#reviewsList .review-item').length,
  })`);
  check('اولین نظر ثبت و در انتظار تأیید می‌ماند', firstReview.pending && firstReview.items === 0, JSON.stringify(firstReview));

  await page.type('#firstName', 'تست');
  await page.type('#mobile', '09120000001');
  await page.type('#age', '40');
  await page.type('#complaint', 'بررسی حالت خالی');
  await page.type('#nationalCode', '0012345679');
  await page.click('#toStep2');
  await sleep(500);
  await page.click('.calendar-day[data-date]:not(.is-disabled):not(.is-closed)');
  await page.waitFor(`document.querySelectorAll('#slotsHost .slot').length > 0`, 6000);
  const slots = await page.eval(`document.querySelectorAll('#slotsHost .slot').length`);
  check('ساعت‌های آزاد روز اول نمایش داده می‌شود', slots === 12, `${slots} اسلات`);

  /* پنل مدیریت روی دیتابیس خالی */
  await page.send('Network.clearBrowserCookies');
  await page.goto(`${BASE}/admin`, { settle: 800 });
  await page.type('#password', process.env.ADMIN_PASSWORD || 'Arshia1385');
  await page.click('#loginBtn');
  await page.waitFor(`document.querySelectorAll('#statHost .stat').length === 4`, 8000);
  await sleep(800);

  const stats = await page.eval(`[...document.querySelectorAll('#statHost .stat-value')].map(e => e.textContent.trim())`);
  check('آمار روی صفر است', stats.every((v) => v === '۰'), stats.join(','));

  const dayEmpty = await page.eval(`({
    rows: document.querySelectorAll('#dashBody .timeline .tl-row').length,
    freeRows: document.querySelectorAll('#dashBody .tl-free').length,
    hasError: !!document.querySelector('#dashBody .empty'),
  })`);
  check(
    'داشبورد روز بدون نوبت را با اسلات‌های آزاد نشان می‌دهد',
    dayEmpty.rows > 0 && dayEmpty.freeRows > 0 && !dayEmpty.hasError,
    JSON.stringify(dayEmpty)
  );

  await page.click('[data-view="appointments"]');
  await page.waitFor(`!!document.querySelector('#qInput')`, 6000);
  await sleep(900);
  const apptEmpty = await page.eval(`[...document.querySelectorAll('#tableHost *')].map(e => e.textContent).join(' ')`);
  check('فهرست نوبت‌ها حالت خالی دارد', /پیدا نشد/.test(apptEmpty), apptEmpty.slice(0, 60));

  await page.click('[data-view="patients"]');
  await page.waitFor(`!!document.querySelector('#pq')`, 6000);
  await sleep(900);
  const patEmpty = await page.eval(`document.querySelector('#pList')?.textContent || ''`);
  check('فهرست بیماران حالت خالی دارد', /پیدا نشد/.test(patEmpty), patEmpty.slice(0, 50));

  await page.click('[data-view="closures"]');
  await page.waitFor(`!!document.querySelector('#saveClosure')`, 6000);
  await sleep(900);
  const cloEmpty = await page.eval(`document.querySelector('#closuresList')?.textContent || ''`);
  check('فهرست تعطیلی‌ها حالت خالی دارد', /تعطیلی ثبت نشده/.test(cloEmpty), cloEmpty.slice(0, 50));

  await page.click('[data-view="reviews"]');
  await page.waitFor(`!!document.querySelector('#reviewTabs')`, 6000);
  await sleep(900);
  const reviewAdminEmpty = await page.eval(`({
    rows: document.querySelectorAll('#reviewsList .review-row').length,
    pendingCount: document.querySelector('#reviewTabs [data-status="pending"] .tab-count')?.textContent || '',
    stats: [...document.querySelectorAll('#reviewStats .stat-value')].map((e) => e.textContent.trim()),
  })`);
  check(
    'نظر جدید در پنل زیر «در انتظار تأیید» دیده می‌شود',
    reviewAdminEmpty.rows === 1 && reviewAdminEmpty.pendingCount === '۱',
    JSON.stringify(reviewAdminEmpty)
  );

  await page.click('[data-view="settings"]');
  await page.waitFor(`!!document.querySelector('#cName')`, 6000);
  await sleep(500);
  const settings = await page.eval(`({
    name: document.querySelector('#cName').value,
    types: document.querySelectorAll('.vt-row').length,
    services: document.querySelectorAll('.svc-row').length,
    banner: !!document.querySelector('[style*="245,181,68"]'),
  })`);
  check('تنظیمات کامل است و هشدار رمز پیش‌فرض دیده می‌شود', settings.name.includes('الیاسی') && settings.types === 3 && settings.services === 8 && settings.banner, JSON.stringify(settings));

  /* پنل در موبایل */
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await page.goto(`${BASE}/admin`, { settle: 1200 });
  const mobileAdmin = await page.eval(`({
    overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    toggleVisible: getComputedStyle(document.querySelector('#drawerToggle')).display !== 'none',
  })`);
  check('پنل در موبایل بدون سرریز و با دکمهٔ منو', mobileAdmin.overflow && mobileAdmin.toggleVisible, JSON.stringify(mobileAdmin));

  const drawer = await page.eval(`(() => { document.querySelector('#drawerToggle').click(); return document.querySelector('#sidebar').classList.contains('is-open'); })()`);
  check('کشوی منو در موبایل باز می‌شود', drawer === true);

  const errors = [...page.errors, ...page.logs].filter((e) => e && !e.includes('favicon'));
  check('بدون خطای جاوااسکریپت', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (err) {
  check('اجرای تست بدون خطا', false, err.message);
} finally {
  await page.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} بررسی موفق`);
process.exit(failed.length ? 1 : 0);