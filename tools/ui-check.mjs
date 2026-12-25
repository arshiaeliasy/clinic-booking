/**
 * تست واقعی رابط کاربری در Chrome headless:
 *   node tools/ui-check.mjs [baseUrl]
 * نیازمند کروم با --remote-debugging-port=9222
 */
import fs from 'node:fs';
import path from 'node:path';
import { openPage, sleep, pickDayWithSlots } from './cdp.mjs';
import { requireIsolatedBrowserTarget } from './isolated-test-guard.mjs';

const { base: BASE, shots: SHOTS } = requireIsolatedBrowserTarget(process.argv[2], { adminPassword: true });
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const home = await openPage(9222, { width: 1440, height: 1000 });

try {
  /* ─── صفحهٔ اصلی (دسکتاپ) ─── */
  await home.goto(`${BASE}/`, { settle: 2000 });

  const counts = await home.eval(`({
    services: document.querySelectorAll('.service').length,
    calendarDays: document.querySelectorAll('.calendar-day[data-date]').length,
    nextDays: document.querySelectorAll('.next-day').length,
    visitTypes: document.querySelectorAll('.visit-type').length,
    slots: document.querySelectorAll('#slotsHost .slot').length,
    creds: document.querySelectorAll('.cred').length,
    facts: document.querySelectorAll('.fact').length,
  })`);

  check('خدمات مطب رندر شد (۸ مورد)', counts.services === 8, JSON.stringify(counts));
  check('تقویم شمسی پر شد', counts.calendarDays >= 28, `${counts.calendarDays} روز`);
  check('کارت نوبت‌های آزاد پر شد', counts.nextDays === 3, `${counts.nextDays} روز`);
  check('انواع ویزیت ساخته شد', counts.visitTypes === 3);
  const hours = await home.eval(`document.querySelector('#factHours').textContent`);
  check('ارقام فارسی در ساعت کاری', /[۰-۹]/.test(hours) && !/[0-9]/.test(hours), hours);

  const firstLabel = await home.eval(`document.querySelector('.next-day-date')?.textContent || ''`);
  check('برچسب روز فارسی است', /[۰-۹]/.test(firstLabel) && !/[0-9]/.test(firstLabel), firstLabel);

  const overflowDesktop = await home.eval(
    `({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`
  );
  check(
    'بدون سرریز افقی در دسکتاپ',
    overflowDesktop.sw <= overflowDesktop.cw + 2,
    `${overflowDesktop.sw}/${overflowDesktop.cw}`
  );

  /* ─── المان‌های تازهٔ هیرو و بخش «چرا مطب ما» ─── */
  await sleep(900);
  const heroExtras = await home.eval(`({
    stats: document.querySelectorAll('#heroStats .hero-stat').length,
    freeSlots: document.getElementById('statFreeSlots')?.textContent?.trim() || '',
    rating: document.getElementById('statRating')?.textContent?.trim() || '',
    trust: document.querySelectorAll('.hero-trust .trust-chip').length,
    why: document.querySelectorAll('.why-grid .why-card').length,
    slip: !!document.querySelector('.hero .hero-card'),
    mobileCtaHidden: getComputedStyle(document.getElementById('mobileCta')).display === 'none',
  })`);
  check(
    'نوار آمار زندهٔ هیرو (۴ کارت) پر می‌شود',
    heroExtras.stats === 4 && /[۰-۹]/.test(heroExtras.freeSlots) && /[۰-۹]/.test(heroExtras.rating),
    JSON.stringify({ stats: heroExtras.stats, freeSlots: heroExtras.freeSlots, rating: heroExtras.rating })
  );
  check(
    'چیپ‌های اعتماد، کارت «برگهٔ نوبت» و بخش «چرا مطب ما» رندر شده‌اند',
    heroExtras.trust === 3 && heroExtras.why === 6 && heroExtras.slip && heroExtras.mobileCtaHidden,
    JSON.stringify({ trust: heroExtras.trust, why: heroExtras.why, slip: heroExtras.slip })
  );

  await home.screenshot(path.join(SHOTS, '01-home-desktop.png'), { fullPage: true });

  /* ─── مسیر رزرو کامل (اطلاعات → روز و ساعت → تأیید) ─── */
  const unique = String(Date.now()).slice(-9);
  const mobile = `09${unique}`;
  await home.type('#firstName', 'علی');
  await home.type('#lastName', 'آزمایشی');
  await home.type('#mobile', mobile);
  await home.type('#age', '42');
  await home.type('#complaint', 'گلودرد و گرفتگی صدا');
  await home.type('#nationalCode', '0012345679');
  await home.screenshot(path.join(SHOTS, '03-booking-form.png'));

  await home.click('#toStep2');
  await sleep(400);
  const step2Visible = await home.eval(`!document.querySelector('#panel2').classList.contains('hidden')`);
  check('رفتن به مرحلهٔ ۲ پس از اطلاعات', step2Visible);

  const dayPick = await pickDayWithSlots(home);
  const freeSlots = dayPick.slots;
  check('اسلات‌های آزاد نمایش داده شد', freeSlots > 0, `${freeSlots} اسلات در ${dayPick.date}`);

  await home.click('#slotsHost .slot:not(:disabled)');
  await sleep(250);
  const summaryTime = await home.eval(`document.querySelector('#sumTime').textContent`);
  check('خلاصهٔ انتخاب ساعت پر شد', summaryTime !== '—', summaryTime);
  await home.screenshot(path.join(SHOTS, '02-booking-calendar.png'));

  await home.click('#submitBooking');
  await home.waitFor(`!document.querySelector('#panel3').classList.contains('hidden')`, 8000);
  const code = await home.eval(`document.querySelector('#successCode').textContent.trim()`);
  check('ثبت نوبت و دریافت کد پیگیری', /^[A-Z0-9]{8}$/.test(code), code);
  await home.screenshot(path.join(SHOTS, '04-booking-success.png'));

  /* ─── پیگیری نوبت ─── */
  await home.type('#trackCode', code);
  await home.type('#trackMobile', mobile);
  await home.click('#trackForm button[type="submit"]');
  await sleep(200);
  const trackValidation = await home.eval(`({
    field: document.querySelector('#trackMobile')?.getAttribute('aria-invalid') === 'true',
    fieldMessage: document.querySelector('[data-error="trackMobile"]')?.textContent?.trim() || '',
    summary: document.querySelector('#trackError')?.classList.contains('hidden') === false,
  })`);
  check(
    'پیگیری با موبایل کامل بدون خطای اعتبارسنجی ارسال می‌شود',
    !trackValidation.field && !trackValidation.fieldMessage && !trackValidation.summary,
    trackValidation.summary ? 'خطای اعتبارسنجی فرم پیگیری' : trackValidation.fieldMessage
  );
  await home.waitFor(`document.querySelector('#trackResult').classList.contains('has-data')`, 6000);
  const trackText = await home.eval(`document.querySelector('#trackResult').textContent`);
  check('پیگیری نوبت با کد', trackText.includes('علی آزمایشی'), trackText.slice(0, 60));

  /* ─── ورود بیمار با کد پیامکی و دیدن کد رزرو ─── */
  await home.type('#accMobile', mobile);
  await home.click('#requestCode');
  await home.waitFor(`!document.querySelector('#loginStep2').classList.contains('hidden')`, 8000);
  const patientCode = await home.eval(`document.querySelector('#devCode')?.textContent?.trim() || ''`);
  check('دریافت کد ورود بیمار', /^\d{6}$/.test(patientCode), patientCode);
  await home.type('#accCode', patientCode);
  await home.click('#verifyCode');
  await home.waitFor(`!document.querySelector('#accountPanel').classList.contains('hidden')`, 8000);
  await sleep(700);
  const accountList = await home.eval(`document.querySelector('#upcomingList')?.textContent || ''`);
  check('کد رزرو در «نوبت‌های من» دیده می‌شود', accountList.includes(code), accountList.slice(0, 60));
  await home.screenshot(path.join(SHOTS, '16-account-my-appointments.png'));

  /* ─── نظرات و ستاره‌دهی ─── */
  await home.eval(`document.querySelector('#reviews').scrollIntoView()`);
  // فهرست نظرات غیرهمگام بارگذاری می‌شود؛ به‌جای انتظار ثابت، تا رندر شدنش صبر می‌کنیم
  // (با رشد تعداد نظرات، ۴۰۰ms ثابت شکننده می‌شد).
  try {
    await home.waitFor(`document.querySelectorAll('#reviewsList .review-item').length > 0`, 8000);
  } catch {
    /* در ادامه با پیام واضح گزارش می‌شود */
  }
  await sleep(300);
  // دیتابیس آزمون خالی است: میانگین و نشان هیرو را «پس از» تأیید نظر در پنل می‌سنجم
  // (بخش «نمایش عمومی نظرات تأییدشده» در ادامهٔ همین پرونده).
  const reviewEmpty = await home.eval(`({
    stars: document.querySelectorAll('#starPicker .star').length,
    faq: document.querySelectorAll('#faqList .faq-item').length,
    empty: !!document.querySelector('#reviewsList .empty, #reviewsList .empty-title'),
  })`);
  check(
    'بخش نظرات با ستاره‌دهی و پرسش‌های متداول رندر شد',
    reviewEmpty.stars === 5 && reviewEmpty.faq >= 3,
    JSON.stringify(reviewEmpty)
  );

  await home.click('#writeReview');
  await sleep(300);
  await home.click('#starPicker .star[data-star="5"]');
  const starOn = await home.eval(`document.querySelectorAll('#starPicker .star.is-on').length`);
  check('انتخاب ستاره در فرم نظر کار می‌کند', starOn === 5, `${starOn} ستاره`);

  await home.type('#rvName', 'سارا');
  await home.type('#rvBody', 'تست خودکار ثبت نظر و امتیاز از رابط کاربری سایت.');
  await home.screenshot(path.join(SHOTS, '19-reviews-form.png'));

  await home.click('#submitReview');
  await sleep(1600);
  const afterSubmit = await home.eval(`({
    pending: !!document.querySelector('.review-pending'),
    formClosed: document.querySelector('#reviewFormCard').classList.contains('hidden'),
  })`);
  check('ثبت نظر از سایت و نمایش پیام انتظار تأیید', afterSubmit.pending && afterSubmit.formClosed, JSON.stringify(afterSubmit));
  await home.screenshot(path.join(SHOTS, '20-reviews.png'));

  /* ─── موبایل ─── */
  await home.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await home.goto(`${BASE}/`, { settle: 1800 });
  const overflowMobile = await home.eval(
    `({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`
  );
  check(
    'بدون سرریز افقی در موبایل',
    overflowMobile.sw <= overflowMobile.cw + 2,
    `${overflowMobile.sw}/${overflowMobile.cw}`
  );
  const mobileBar = await home.eval(`({
    display: getComputedStyle(document.getElementById('mobileCta')).display,
    buttons: document.querySelectorAll('#mobileCta .btn').length,
    position: getComputedStyle(document.getElementById('mobileCta')).position,
  })`);
  check(
    'نوار اقدام سریع در موبایل نمایش داده می‌شود',
    mobileBar.display === 'flex' && mobileBar.buttons === 3 && mobileBar.position === 'fixed',
    JSON.stringify(mobileBar)
  );
  await home.screenshot(path.join(SHOTS, '05-home-mobile.png'), { fullPage: true });

  /* ─── پنل مدیریت ─── */
  await home.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await home.send('Network.enable');
  await home.send('Network.clearBrowserCookies');
  await home.goto(`${BASE}/admin`, { settle: 900 });

  const loginVisible = await home.eval(`!document.querySelector('#loginScreen').classList.contains('hidden')`);
  check('صفحهٔ ورود نمایش داده شد', loginVisible);
  await home.screenshot(path.join(SHOTS, '06-admin-login.png'));

  await home.type('#password', process.env.ADMIN_PASSWORD);
  await home.click('#loginBtn');
  await home.waitFor(`!document.querySelector('#adminApp').classList.contains('hidden')`, 8000);
  await sleep(1200);

  const stats = await home.eval(`document.querySelectorAll('#statHost .stat').length`);
  check('داشبورد و کارت‌های آماری', stats === 4, `${stats} کارت`);

  const timeline = await home.eval(`document.querySelectorAll('.timeline .tl-row').length`);
  check('برنامهٔ روز ساخته شد', timeline > 0, `${timeline} ردیف`);
  await home.screenshot(path.join(SHOTS, '07-admin-dashboard.png'));

  await home.click('.segmented [data-mode="week"]');
  await home.waitFor(`document.querySelectorAll('.board-col').length === 7`, 6000);
  check('نمای هفته', true);
  await home.screenshot(path.join(SHOTS, '08-admin-week.png'));

  await home.click('.segmented [data-mode="month"]');
  await home.waitFor(`document.querySelectorAll('[data-day]').length >= 28`, 6000);
  check('نمای ماه', true);
  await home.screenshot(path.join(SHOTS, '09-admin-month.png'));

  await home.click('#newApptBtn');
  await home.waitFor(`!!document.querySelector('.modal-backdrop #mFirst')`, 5000);
  check('مودال ثبت نوبت دستی باز شد', true);
  await home.screenshot(path.join(SHOTS, '10-admin-new-appt.png'));

  await home.click('.modal-head button');
  await sleep(300);
  check('دکمهٔ بستن مودال (×) کار می‌کند', await home.eval(`!document.querySelector('.modal-backdrop')`));

  await home.click('#newApptBtn');
  await home.waitFor(`!!document.querySelector('.modal-backdrop')`, 5000);
  await home.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await sleep(300);
  check('بستن مودال با کلید Escape', await home.eval(`!document.querySelector('.modal-backdrop')`));

  await home.click('[data-view="appointments"]');
  await home.waitFor(`!!document.querySelector('#qInput')`, 5000);
  const rows = await home.eval(`document.querySelectorAll('table.data tbody tr').length`);
  check('جدول نوبت‌ها رندر شد', rows > 0, `${rows} ردیف`);
  await home.screenshot(path.join(SHOTS, '11-admin-appointments.png'));

  await home.click('[data-view="settings"]');
  await home.waitFor(`!!document.querySelector('#cName')`, 5000);
  check('صفحهٔ تنظیمات رندر شد', true);
  await home.screenshot(path.join(SHOTS, '12-admin-settings.png'));

  /* ─── تعطیلی: ثبت و حذف از پنل ─── */
  /* ─── بخش پیامک در تنظیمات ─── */
  const smsCard = await home.eval(`({
    card: !!document.querySelector('#smsCard'),
    provider: document.querySelector('#smsProvider')?.value,
    notify: !!document.querySelector('#smsNotify'),
    templates: !!document.querySelector('#tplClinic'),
    logBox: !!document.querySelector('#smsLogBox'),
  })`);
  check('بخش پیامک در تنظیمات رندر شد', smsCard.card && smsCard.templates && smsCard.logBox, JSON.stringify(smsCard));

  await home.type('#smsTestTo', '09121234567');
  await home.click('#testSms');
  await sleep(1800);
  const smsLogText = await home.eval(`document.querySelector('#smsLogBox')?.textContent || ''`);
  check('ارسال آزمایشی پیامک و نمایش در تاریخچه', smsLogText.includes('آزمایشی') || smsLogText.includes('09121234567'), smsLogText.slice(0, 70).replace(/\s+/g, ' '));
  await home.screenshot(path.join(SHOTS, '17-admin-sms.png'));

  /* ─── تم در پنل مدیریت ─── */
  const adminThemeBefore = await home.eval(`document.documentElement.getAttribute('data-theme')`);
  await home.click('.topbar [data-theme-toggle]');
  await sleep(400);
  const adminThemeAfter = await home.eval(`({ theme: document.documentElement.getAttribute('data-theme'), bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() })`);
  check('کلید تم در پنل مدیریت کار می‌کند', adminThemeAfter.theme !== adminThemeBefore, `${adminThemeBefore} → ${adminThemeAfter.theme}`);
  await home.screenshot(path.join(SHOTS, '18-admin-light.png'));
  await home.click('.topbar [data-theme-toggle]');
  await sleep(300);

  await home.click('[data-view="closures"]');
  await home.waitFor(`!!document.querySelector('#saveClosure')`, 6000);
  check('صفحهٔ تعطیلات رندر شد', true);

  // پاک‌کردن تعطیلی‌های قبلی تا تست تکرارپذیر بماند
  await home.eval(`(async () => {
    const res = await (await fetch('/api/admin/closures?from=2020-01-01&to=2100-01-01')).json();
    for (const c of res.closures) await fetch('/api/admin/closures/' + c.id, { method: 'DELETE' });
    return res.closures.length;
  })()`);

  await home.click('#closureCalendar .calendar-day[data-date]');
  await home.type('#reason', 'تست تعطیلی خودکار');
  await home.click('#saveClosure');
  await sleep(1400);
  const listed = await home.eval(`document.querySelector('#closuresList').textContent.includes('تست تعطیلی خودکار')`);
  check('ثبت تعطیلی از پنل و نمایش در فهرست', listed);
  await home.screenshot(path.join(SHOTS, '14-admin-closures.png'));

  await home.eval(`document.querySelector('#closuresList [data-del]').click()`);
  await sleep(500);
  await home.click('.modal-foot button');
  await sleep(1200);
  const removed = await home.eval(`!document.querySelector('#closuresList').textContent.includes('تست تعطیلی خودکار')`);
  check('حذف تعطیلی', removed);

  /* ─── پروندهٔ بیمار ─── */
  await home.click('[data-view="patients"]');
  await home.waitFor(`!!document.querySelector('#pq')`, 6000);
  await home.type('#pq', 'علی');
  await sleep(1300);
  const patientRows = await home.eval(`document.querySelectorAll('.patient-row').length`);
  check('جستجوی بیمار نتیجه می‌دهد', patientRows > 0, `${patientRows} بیمار`);
  await home.eval(`document.querySelector('.patient-row')?.click()`);
  await sleep(1000);
  const record = await home.eval(`({
    open: !!document.querySelector('.modal'),
    hasHistory: (document.querySelector('#hist')?.textContent || '').length > 0,
  })`);
  check('پروندهٔ بیمار و سوابق باز می‌شود', record.open && record.hasHistory, JSON.stringify(record));
  await home.screenshot(path.join(SHOTS, '15-admin-patient.png'));
  await home.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await sleep(300);

  /* ─── ذخیرهٔ تنظیمات از رابط کاربری ─── */
  await home.click('[data-view="settings"]');
  await home.waitFor(`!!document.querySelector('#cName')`, 6000);
  await home.type('#cPhone', '04431234567');
  await home.click('#saveClinic');
  await sleep(1600);
  const savedPhone = await home.eval(
    `(async () => (await (await fetch('/api/admin/settings')).json()).clinic.phone)()`
  );
  check('ذخیرهٔ اطلاعات مطب از پنل', savedPhone === '04431234567', String(savedPhone));
  await home.type('#cPhone', '');
  await home.click('#saveClinic');
  await sleep(1200);

  /* ─── مدیریت نظرات و سئو در پنل ─── */
  await home.click('[data-view="reviews"]');
  await home.waitFor(`!!document.querySelector('#reviewTabs')`, 6000);
  await sleep(900);
  const adminReviews = await home.eval(`({
    stats: document.querySelectorAll('#reviewStats .stat').length,
    tabs: document.querySelectorAll('#reviewTabs button').length,
    rows: document.querySelectorAll('#reviewsList .review-row').length,
    badge: document.querySelector('#reviewBadge') && !document.querySelector('#reviewBadge').classList.contains('hidden'),
  })`);
  check(
    'صفحهٔ نظرات پنل رندر شد',
    adminReviews.stats === 3 && adminReviews.tabs === 4 && adminReviews.rows >= 1,
    JSON.stringify(adminReviews)
  );
  await home.screenshot(path.join(SHOTS, '21-admin-reviews.png'));

  await home.eval(`{
    const btn = document.querySelector('#reviewsList [data-act="approved"]');
    if (btn) btn.click();
  }`);
  await sleep(1500);
  const approved = await home.eval(
    `(async () => (await (await fetch('/api/admin/reviews?status=approved&limit=1')).json()).counts.approved)()`
  );
  check('تأیید نظر از پنل انجام می‌شود', approved >= 1, `${approved} نظر منتشرشده`);

  /* ─── نمایش عمومی نظرات تأییدشده ─── */
  await home.goto(`${BASE}/`, { settle: 2000 });
  try {
    await home.waitFor(`document.querySelectorAll('#reviewsList .review-item').length > 0`, 8000);
  } catch {
    /* در ادامه با پیام واضح گزارش می‌شود */
  }
  await sleep(300);
  const reviewUi = await home.eval(`({
    items: document.querySelectorAll('#reviewsList .review-item').length,
    average: document.querySelector('#ratingAverage')?.textContent || '',
    bars: document.querySelectorAll('.rating-bar').length,
    heroRating: !document.querySelector('#heroRating')?.classList.contains('hidden'),
  })`);
  check(
    'نظر تأییدشده با نمودار توزیع ستاره در سایت منتشر می‌شود',
    reviewUi.items >= 1 && reviewUi.bars === 5,
    JSON.stringify(reviewUi)
  );
  check(
    'میانگین امتیاز با ارقام فارسی نمایش داده می‌شود',
    /[۰-۹]/.test(reviewUi.average) && !/[0-9]/.test(reviewUi.average),
    reviewUi.average
  );
  check('نشان امتیاز بیماران در هیرو دیده می‌شود', reviewUi.heroRating);
  // برگشت به پنل برای ادامهٔ آزمون‌ها
  await home.goto(`${BASE}/admin`, { settle: 900 });
  await home.waitFor(`!document.querySelector('#adminApp')?.classList.contains('hidden')`, 8000);

  /* ─── کارت سئو در تنظیمات ─── */
  await home.click('[data-view="settings"]');
  await home.waitFor(`!!document.querySelector('#seoCard')`, 6000);
  await sleep(1200);
  const seoCard = await home.eval(`({
    checks: document.querySelectorAll('#seoReportBox .seo-check').length,
    score: document.querySelector('.seo-score-ring b')?.textContent || '',
    faqRows: document.querySelectorAll('#faqHost .faq-row').length,
    reviewsCard: !!document.querySelector('#reviewsCard'),
    siteUrlInput: !!document.querySelector('#seoSiteUrl'),
  })`);
  check(
    'کارت سئو و تنظیمات نظرات در پنل رندر شد',
    seoCard.checks >= 8 && seoCard.faqRows >= 3 && seoCard.reviewsCard && seoCard.siteUrlInput,
    JSON.stringify(seoCard)
  );
  await home.screenshot(path.join(SHOTS, '22-admin-seo.png'));

  /* ─── ناوبری داشبورد ─── */
  await home.click('[data-view="dashboard"]');
  await home.waitFor(`!!document.querySelector('#dashDate')`, 6000);
  await sleep(900);
  const labelBefore = await home.eval(`document.querySelector('#dashDate').textContent`);
  await home.click('#nextBtn');
  await sleep(1000);
  const labelNext = await home.eval(`document.querySelector('#dashDate').textContent`);
  check('دکمهٔ روز بعد کار می‌کند', labelBefore !== labelNext, `${labelBefore} → ${labelNext}`);
  await home.click('#todayBtn');
  await sleep(1000);
  const labelToday = await home.eval(`document.querySelector('#dashDate').textContent`);
  check('بازگشت به امروز', labelToday === labelBefore, labelToday);

  await home.click('.segmented [data-mode="month"]');
  await home.waitFor(`document.querySelectorAll('#dashBody [data-day]').length >= 28`, 6000);
  await sleep(500);
  await home.eval(`document.querySelector('#dashBody [data-day]')?.click()`);
  await sleep(1100);
  const dayMode = await home.eval(`document.querySelector('.segmented [data-mode="day"]').classList.contains('is-active')`);
  check('کلیک روی روز در نمای ماه، نمای روز را باز می‌کند', dayMode);

  /* ─── ویزیت چنداسلاتی ─── */
  const originalTypes = await home.eval(
    `(async () => (await (await fetch('/api/admin/settings')).json()).visitTypes)()`
  );
  const twoSlotTypes = originalTypes.map((t, i) => (i === 0 ? { ...t, slots: 2 } : t));
  await home.eval(`fetch('/api/admin/settings', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visitTypes: ${JSON.stringify(twoSlotTypes)} })
  }).then(r => r.status)`);

  await home.goto(`${BASE}/`, { settle: 2000 });
  await home.type('#firstName', 'تست');
  await home.type('#mobile', '09120000009');
  await home.type('#age', '30');
  await home.type('#complaint', 'تست ویزیت چنداسلاتی');
  await home.type('#nationalCode', '0012345679');
  await home.click('#toStep2');
  await sleep(400);
  const picked = await pickDayWithSlots(home);
  if (!picked.date) {
    check('روزی با ساعت قابل انتخاب برای ویزیت چنداسلاتی پیدا شد', false, JSON.stringify(picked));
  }
  const slotInfo = await home.eval(`(async () => {
    const date = document.querySelector('.calendar-day.is-selected')?.dataset.date;
    const api = await (await fetch('/api/availability?date=' + date)).json();
    const free = api.day.slots.map((s) => s.status === 'free');
    const expected = free.filter((f, i) => f && free[i + 1]).length;
    const nodes = [...document.querySelectorAll('#slotsHost .slot')];
    return {
      expected,
      enabled: nodes.filter((n) => !n.disabled).length,
      total: nodes.length,
      lastDisabled: nodes.at(-1)?.disabled === true,
      duration: document.querySelector('#sumDuration').textContent,
    };
  })()`);
  check(
    'ویزیت دو‌اسلاتی: فقط ساعت‌های دارای اسلات بعدی فعال‌اند و مدت ۴۰ دقیقه',
    slotInfo.enabled === slotInfo.expected && slotInfo.lastDisabled && slotInfo.duration.includes('۴۰'),
    JSON.stringify(slotInfo)
  );

  await home.eval(`fetch('/api/admin/settings', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visitTypes: ${JSON.stringify(originalTypes)} })
  }).then(r => r.status)`);

  /* ─── XSS ذخیره‌شده: یادداشت بیمار ─── */
  await home.goto(`${BASE}/admin`, { settle: 900 });
  const xssNote = '<img src=x onerror="window.__xss=1"><script>window.__xss2=1</script>';
  const xssResult = await home.eval(`(async () => {
    const probe = await (await fetch('/api/availability?date=2000-01-01')).json();
    const start = probe.now.iso;
    const endD = new Date(start + 'T12:00:00Z');
    endD.setUTCDate(endD.getUTCDate() + 40);
    const av = await (await fetch('/api/admin/availability?from=' + start + '&to=' + endD.toISOString().slice(0, 10))).json();
    const day = av.days.find(d => d.open && d.counts.free > 0);
    if (!day) return { status: 0, error: 'هیچ روز آزادی در ۴۰ روز آینده نیست' };
    const slot = day.slots.find(s => s.status === 'free');
    const res = await fetch('/api/admin/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        firstName: 'تست', lastName: 'اکس‌اس‌اس', mobile: '09129990001', nationalCode: '',
        visitType: 'followup', date: day.date, startMinute: slot.start, status: 'confirmed', note: ${JSON.stringify(xssNote)}
      })
    });
    const data = await res.json();
    return { status: res.status, code: data?.appointment?.trackingCode || null, date: day.date };
  })()`);
  check('ثبت نوبت با یادداشت مخرب پذیرفته شد (به‌عنوان داده)', xssResult.status === 200, JSON.stringify(xssResult));

  await home.eval(`location.hash = '#/appointments'`);
  await home.waitFor(`!!document.querySelector('#qInput')`, 6000);
  await home.type('#qInput', xssResult.code);
  await sleep(1200);

  const injected = await home.eval(`({
    xssRan: typeof window.__xss !== 'undefined' || typeof window.__xss2 !== 'undefined',
    imgTags: document.querySelectorAll('img[src="x"]').length,
    scriptTags: [...document.querySelectorAll('script')].filter(s => s.textContent.includes('__xss')).length,
  })`);
  check('کد مخرب در جدول نوبت‌ها اجرا نشد', !injected.xssRan && injected.imgTags === 0 && injected.scriptTags === 0, JSON.stringify(injected));

  const rowClicked = await home.eval(`(() => { const r = document.querySelector('table.data tbody tr'); if (!r) return false; r.click(); return true; })()`);
  await sleep(600);
  if (rowClicked) {
    const modalState = await home.eval(`({
      hasModal: !!document.querySelector('.modal'),
      xssRan: typeof window.__xss !== 'undefined' || typeof window.__xss2 !== 'undefined',
      imgTags: document.querySelectorAll('.modal img[src="x"]').length,
      showsLiteral: (document.querySelector('.modal')?.textContent || '').includes('<img src=x'),
    })`);
    check('مودال جزئیات، متن مخرب را به‌صورت متن نشان می‌دهد', modalState.hasModal && !modalState.xssRan && modalState.imgTags === 0, JSON.stringify(modalState));
    await home.screenshot(path.join(SHOTS, '13-admin-xss-note.png'));
    await home.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await sleep(300);
  }

  /* ─── XSS ذخیره‌شده: تنظیمات (نام پزشک) ─── */
  const originalName = await home.eval(
    `(async () => (await (await fetch('/api/admin/settings')).json()).clinic.doctorName)()`
  );
  const payloadName = '<img src=x onerror="window.__xss3=1">دکتر تست';
  await home.eval(`fetch('/api/admin/settings', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinic: { doctorName: ${JSON.stringify(payloadName)} } })
  }).then(r => r.text())`);

  await home.goto(`${BASE}/`, { settle: 1800 });
  const siteXss = await home.eval(`({
    xssRan: typeof window.__xss3 !== 'undefined',
    imgTags: document.querySelectorAll('img[src="x"]').length,
    shown: document.querySelector('#doctorName')?.textContent || '',
  })`);
  check('نام پزشک با کد مخرب در سایت اجرا نشد', !siteXss.xssRan && siteXss.imgTags === 0, JSON.stringify(siteXss));
  check('متن مخرب به‌صورت متن ساده نمایش داده شد', siteXss.shown.includes('<img src=x'), siteXss.shown.slice(0, 40));

  await home.goto(`${BASE}/admin`, { settle: 900 });
  await home.eval(`fetch('/api/admin/settings', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clinic: { doctorName: ${JSON.stringify(originalName)} } })
  }).then(r => r.text())`);

  /* ─── دسترس‌پذیری ─── */
  await home.goto(`${BASE}/`, { settle: 1800 });
  const a11y = await home.eval(`(() => {
    const problems = [];
    document.querySelectorAll('button').forEach((b) => {
      if (!b.textContent.trim() && !b.getAttribute('aria-label') && !b.title) problems.push('دکمه بدون نام: ' + b.className);
    });
    document.querySelectorAll('input:not([type=hidden]), select, textarea').forEach((i) => {
      const hasFor = i.id && document.querySelector('label[for="' + i.id + '"]');
      if (!hasFor && !i.closest('label') && !i.getAttribute('aria-label')) problems.push('ورودی بدون برچسب: ' + (i.id || i.className));
    });
    return {
      problems: problems.slice(0, 6),
      h1: document.querySelectorAll('h1').length,
      lang: document.documentElement.lang,
      dir: document.documentElement.dir,
      title: document.title.length,
      metaDescription: !!document.querySelector('meta[name="description"]'),
    };
  })()`);
  check('بدون مشکل دسترس‌پذیری پایه', a11y.problems.length === 0, a11y.problems.join(' | '));
  check('ساختار سند سالم است (h1، lang، dir، متا)', a11y.h1 === 1 && a11y.lang === 'fa' && a11y.dir === 'rtl' && a11y.metaDescription, JSON.stringify(a11y));

  /* ─── خطاهای کنسول ─── */
  // پاسخ‌های ۴xx عمدی (مثل تضاد اسلات) خطای برنامه نیستند
  const realErrors = [...home.errors, ...home.logs].filter(
    (e) =>
      e &&
      !e.includes('favicon') &&
      !/Failed to load resource: the server responded with a status of 4\d\d/.test(e) &&
      !e.includes('Download the React')
  );
  check('بدون خطای جاوااسکریپت', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));
} catch (err) {
  check('اجرای تست بدون خطا', false, err.stack || err.message);
  await home.screenshot(path.join(SHOTS, '99-failure.png')).catch(() => {});
} finally {
  await home.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} بررسی موفق`);
process.exit(failed.length ? 1 : 0);
