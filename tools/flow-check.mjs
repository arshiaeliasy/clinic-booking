/** بررسی سریع جریان‌های تازه: تم، نقشه، حساب بیمار، رزرو جدید */
import { openPage, sleep } from './cdp.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:4321';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const page = await openPage(9222, { width: 1440, height: 1000 });

try {
  await page.goto(`${BASE}/`, { settle: 2200 });

  /* ─── خطاهای اولیه ─── */
  check('صفحه بدون خطای JS بالا می‌آید', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));

  /* ─── فونت وزیرمتن ─── */
  const font = await page.eval(`(async () => {
    await document.fonts.ready;
    return {
      loaded: [...document.fonts].filter(f => f.family.includes('Vazirmatn')).map(f => f.status),
      body: getComputedStyle(document.body).fontFamily,
    };
  })()`);
  check('فونت وزیرمتن بارگذاری شد', font.loaded.includes('loaded'), JSON.stringify(font).slice(0, 120));

  /* ─── تم ─── */
  const before = await page.eval(`({
    attr: document.documentElement.getAttribute('data-theme'),
    bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
  })`);
  await page.click('[data-theme-toggle]');
  await sleep(450);
  const after = await page.eval(`({
    attr: document.documentElement.getAttribute('data-theme'),
    bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
    text: getComputedStyle(document.body).color,
    stored: localStorage.getItem('clinic-theme'),
  })`);
  check(
    'کلید تغییر تم کار می‌کند و در مرورگر ذخیره می‌شود',
    after.attr !== before.attr && after.bg !== before.bg && after.stored === after.attr,
    `${before.attr}(${before.bg}) → ${after.attr}(${after.bg})`
  );
  await page.click('[data-theme-toggle]');
  await sleep(350);
  const back = await page.eval(`document.documentElement.getAttribute('data-theme')`);
  check('بازگشت به تم قبلی', back === before.attr, `${back}`);

  /* ─── نقشه ─── */
  const map = await page.eval(`({
    svg: !!document.querySelector('#location .map-svg'),
    pin: !!document.querySelector('#location .map-clinic'),
    label: document.querySelector('.map-label-strong')?.textContent || '',
    neshan: document.querySelector('#routeNeshan')?.href?.includes('neshan.org'),
    balad: document.querySelector('#routeBalad')?.href?.includes('balad.ir'),
    google: document.querySelector('#routeGoogle')?.href?.includes('google.com/maps'),
    address: document.querySelector('#mapAddress')?.textContent || '',
  })`);
  check('نقشه و سه لینک مسیریابی (نشان/بلد/گوگل)', map.svg && map.pin && map.neshan && map.balad && map.google, JSON.stringify(map).slice(0, 160));
  check('آدرس مطب در بخش نقشه', map.address.includes('پیرانشهر'), map.address.slice(0, 40));

  /* ─── حساب بیمار: ورود با کد ─── */
  await page.type('#accMobile', '09121234000');
  await page.click('#requestCode');
  await page.waitFor(`!document.querySelector('#loginStep2').classList.contains('hidden')`, 8000);
  const devCode = await page.eval(`document.querySelector('#devCode')?.textContent?.trim() || ''`);
  check('دریافت کد ورود (حالت آزمایشی)', /^\d{6}$/.test(devCode), devCode);

  await page.type('#accCode', devCode);
  await page.click('#verifyCode');
  await page.waitFor(`!document.querySelector('#accountPanel').classList.contains('hidden')`, 8000);
  const account = await page.eval(`({
    name: document.querySelector('#accName')?.textContent || '',
    meta: document.querySelector('#accMeta')?.textContent || '',
    emptyState: !!document.querySelector('#upcomingList .empty'),
  })`);
  check('ورود به حساب و ساخت کاربر', account.meta.includes('۰۹۱۲'), JSON.stringify(account));

  /* ─── رزرو از مسیر جدید (اطلاعات → روز و ساعت) ─── */
  await page.type('#firstName', 'زهرا');
  await page.type('#mobile', '09121234000');
  await page.type('#age', '34');
  await page.type('#complaint', 'گلودرد از دو روز پیش');
await page.type('#nationalCode', '0012345679');
  await page.click('#toStep2');
  await sleep(600);
  const step2 = await page.eval(`({
    visible: !document.querySelector('#panel2').classList.contains('hidden'),
    name: document.querySelector('#pSumName')?.textContent || '',
    age: document.querySelector('#pSumAge')?.textContent || '',
  })`);
  check('مرحلهٔ ۲ با خلاصهٔ بیمار', step2.visible && step2.name.includes('زهرا') && step2.age.includes('۳۴'), JSON.stringify(step2));

  await page.click('.calendar-day[data-date]:not(.is-disabled):not(.is-closed)');
  await page.waitFor(`document.querySelectorAll('#slotsHost .slot:not(:disabled)').length > 0`, 8000);
  await page.click('#slotsHost .slot:not(:disabled)');
  await sleep(300);
  await page.click('#submitBooking');
  await page.waitFor(`!document.querySelector('#panel3').classList.contains('hidden')`, 10000);
  const code = await page.eval(`document.querySelector('#successCode').textContent.trim()`);
  check('ثبت نوبت و دریافت کد رزرو', /^[A-Z0-9]{8}$/.test(code), code);

  /* ─── کد رزرو در حساب بیمار ─── */
  await sleep(800);
  const inAccount = await page.eval(`document.querySelector('#upcomingList')?.textContent || ''`);
  check('کد رزرو در «نوبت‌های من» دیده می‌شود', inAccount.includes(code), inAccount.slice(0, 80));

  /* ─── لغو از حساب ─── */
  const cancelBtn = await page.eval(`!!document.querySelector('#upcomingList [data-cancel]')`);
  check('دکمهٔ لغو نوبت در حساب موجود است', cancelBtn);

  const lightSweepErrors = page.errors.length;
  check('بدون خطای جاوااسکریپت در کل جریان', lightSweepErrors === 0, page.errors.slice(0, 2).join(' | '));
} catch (err) {
  check('اجرای تست بدون خطا', false, err.message);
} finally {
  await page.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} بررسی موفق`);
process.exit(failed ? 1 : 0);