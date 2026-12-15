/** بررسی فایل index.html مستقل (اجرا با file:// بدون سرور) */
import { openPage, sleep } from './cdp.mjs';
import path from 'node:path';

const fileUrl = 'file:///' + path.resolve('index.html').replace(/\\/g, '/');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const page = await openPage(9222, { width: 1440, height: 1000 });

try {
  await page.goto(fileUrl, { settle: 1800 });
  const base = await page.eval(`({
    title: document.title,
    doctor: document.body.innerText.includes('کامران الیاسی'),
    services: document.querySelectorAll('.service, .svc, [class*="service"]').length,
    scripts: document.querySelectorAll('script').length,
    theme: document.documentElement.getAttribute('data-theme'),
  })`);
  check('فایل مستقل باز می‌شود و محتوای پزشک را نشان می‌دهد', base.doctor, JSON.stringify(base).slice(0, 140));
  check('بدون خطای جاوااسکریپت در file://', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));

  /* رابط کاربری: وجود عناصر کلیدی */
  const ui = await page.eval(`({
    nav: document.querySelectorAll('a[href^="#"]').length,
    themeBtn: !!document.querySelector('[data-theme-toggle], #themeToggle, .theme-toggle'),
    sections: document.querySelectorAll('section').length,
    inputs: document.querySelectorAll('input').length,
    calendarCells: document.querySelectorAll('[data-date], .day, .cal-day').length,
  })`);
  check('عناصر اصلی رندر شده‌اند', ui.sections >= 4 && ui.inputs >= 3 && ui.themeBtn, JSON.stringify(ui));

  /* تم */
  if (ui.themeBtn) {
    const before = await page.eval(`document.documentElement.getAttribute('data-theme')`);
    await page.click('[data-theme-toggle], #themeToggle, .theme-toggle');
    await sleep(400);
    const after = await page.eval(`document.documentElement.getAttribute('data-theme')`);
    check('تغییر تم در فایل مستقل کار می‌کند', before !== after, `${before} → ${after}`);
  }

  /* جریان رزرو (کلیک روی روز → ساعت → فرم → ثبت)
     روزِ «امروز» ممکن است ساعت کاری‌اش گذشته باشد؛ پس اولین روزی را می‌گیریم
     که واقعاً ساعت آزاد تولید می‌کند، نه صرفاً اولین روزِ فعال. */
  let clicked = false;
  let slots = 0;
  let usedDay = '';
  const dayCount = await page.eval(`document.querySelectorAll('[data-date]:not([disabled]), .cal-day:not(.disabled)').length`);
  for (let i = 0; i < dayCount && slots === 0; i += 1) {
    const picked = await page.eval(`(() => {
      const days = [...document.querySelectorAll('[data-date]:not([disabled]), .cal-day:not(.disabled)')];
      const day = days[${i}];
      if (!day) return null;
      day.scrollIntoView({ block: 'center' });
      day.click();
      return day.dataset.date || day.textContent.trim();
    })()`);
    if (!picked) break;
    await sleep(500);
    clicked = true;
    usedDay = picked;
    slots = await page.eval(`document.querySelectorAll('[data-slot], .slot, .time-slot').length`);
  }
  check('تقویم و ساعت‌ها در فایل مستقل کار می‌کنند', clicked && slots > 0, `روز=${usedDay} ساعت=${slots} (از ${dayCount} روز فعال)`);

  /* حساب بیمار: ورود نمایشی */
  const account = await page.eval(`({
    loginInput: !!document.querySelector('input[type="tel"], #phone, #mobile, #loginPhone'),
    hasAccountSection: document.body.innerText.includes('نوبت‌های من'),
  })`);
  check('بخش «نوبت‌های من» وجود دارد', account.hasAccountSection, JSON.stringify(account));

  /* نظرات و ستاره‌دهی */
  const reviewUi = await page.eval(`({
    section: !!document.getElementById('reviews'),
    stars: document.querySelectorAll('#rvPicker .rv-star').length,
    form: !!document.getElementById('rvForm'),
  })`);
  check('بخش نظرات و ستاره‌دهی در فایل مستقل هست', reviewUi.section && reviewUi.stars === 5 && reviewUi.form, JSON.stringify(reviewUi));

  const submitted = await page.eval(`(() => {
    const star = document.querySelector('#rvPicker .rv-star[data-star="5"]');
    if (star) star.click();
    const name = document.getElementById('rvName');
    const body = document.getElementById('rvBody');
    if (!name || !body) return 'missing';
    name.value = 'کاربر آزمایشی';
    body.value = 'تست ثبت نظر در نسخهٔ نمایشی بدون سرور.';
    document.getElementById('rvForm').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    return 'sent';
  })()`);
  await sleep(600);
  const reviewState = await page.eval(`({
    average: document.getElementById('rvAverage') ? document.getElementById('rvAverage').textContent : '',
    items: document.querySelectorAll('#rvList .rv-item').length,
    stored: !!localStorage.getItem('elyasi_reviews_v1'),
  })`);
  check(
    'ثبت نظر نمایشی امتیاز و فهرست را به‌روز می‌کند',
    submitted === 'sent' && reviewState.items >= 1 && reviewState.average.includes('۵') && reviewState.stored,
    JSON.stringify({ submitted, ...reviewState })
  );
} catch (err) {
  check('اجرای بررسی بدون خطا', false, err.message);
} finally {
  await page.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} بررسی موفق`);
process.exit(failed ? 1 : 0);
