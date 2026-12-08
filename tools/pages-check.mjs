/**
 * بررسی صفحه‌های محتوایی سئو در مرورگر واقعی:
 *   node tools/pages-check.mjs [baseUrl]
 * نیازمند Chrome با --remote-debugging-port=9222
 */
import { openPage, sleep } from './cdp.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:4321';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const page = await openPage(9222, { width: 1440, height: 1000 });

try {
  /* ─── ناوبری از صفحهٔ اصلی ─── */
  await page.goto(`${BASE}/`, { settle: 2000 });
  const homeLinks = await page.eval(`({
    cards: document.querySelectorAll('#servicesGrid a.service').length,
    footer: document.querySelectorAll('.footer-links a[href^="/khadamat"]').length,
    kh: !!document.querySelector('a[href="/khadamat"]'),
  })`);
  check(
    'کارت‌های خدمات و فوتر به صفحه‌های محتوایی لینک می‌دهند',
    homeLinks.cards === 8 && homeLinks.footer >= 9 && homeLinks.kh,
    JSON.stringify(homeLinks)
  );

  /* ─── فهرست خدمات ─── */
  await page.goto(`${BASE}/khadamat`, { settle: 1200 });
  const index = await page.eval(`({
    h1: document.querySelectorAll('h1').length,
    title: document.title,
    cards: document.querySelectorAll('.svc-card').length,
    crumbs: document.querySelectorAll('.crumbs li').length,
    nav: document.querySelectorAll('.nav-links a').length,
    overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    styles: getComputedStyle(document.querySelector('.svc-card')).borderRadius,
  })`);
  check(
    'صفحهٔ فهرست خدمات درست رندر می‌شود',
    index.h1 === 1 && index.cards === 8 && index.crumbs === 2 && index.nav >= 5 && index.overflow,
    JSON.stringify(index)
  );
  check('استایل صفحه‌های محتوایی بارگذاری شده', index.styles !== '0px', index.styles);

  /* ─── صفحهٔ یک خدمت ─── */
  await page.goto(`${BASE}/khadamat/sinuzit`, { settle: 1200 });
  const service = await page.eval(`({
    h1: document.querySelector('h1')?.textContent?.trim().slice(0, 40),
    title: document.title,
    toc: document.querySelectorAll('.toc a').length,
    sections: document.querySelectorAll('.doc-section h2').length,
    faq: document.querySelectorAll('.faq-item').length,
    warn: document.querySelectorAll('.warn-list li').length,
    cta: !!document.querySelector('a[href="/#booking"]'),
    side: document.querySelectorAll('.side-card').length,
    icons: [...document.querySelectorAll('.icon')].every((el) => el.getBoundingClientRect().width <= 40),
    text: document.querySelector('.doc-body')?.innerText?.length || 0,
    overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
  })`);
  check(
    'صفحهٔ خدمت با فهرست مطالب، بخش‌ها، پرسش‌ها و دکمهٔ رزرو رندر می‌شود',
    service.toc >= 4 && service.sections >= 5 && service.faq >= 3 && service.warn >= 4 && service.cta && service.side === 2,
    JSON.stringify({ ...service, text: service.text })
  );
  check('حجم متن صفحهٔ خدمت کافی است', service.text > 2500, `${service.text} کاراکتر`);
  check('بدون سرریز افقی و بدون آیکون غول‌آسا', service.overflow && service.icons, JSON.stringify({ overflow: service.overflow, icons: service.icons }));

  /* ناوبری با فهرست مطالب */
  const firstAnchor = await page.eval(`document.querySelector('.toc a')?.getAttribute('href')`);
  await page.click('.toc a');
  await sleep(900);
  const scrolled = await page.eval(`({ y: window.scrollY, hash: location.hash })`);
  check('کلیک روی فهرست مطالب به بخش مربوط می‌رود', scrolled.y > 100 && scrolled.hash === firstAnchor, JSON.stringify(scrolled));

  /* باز و بسته کردن پرسش‌ها */
  const faqToggle = await page.eval(`(() => {
    const item = [...document.querySelectorAll('.faq-item')].pop();
    const before = item.open;
    item.querySelector('summary').click();
    return { before, after: item.open };
  })()`);
  check('پرسش‌های متداول باز و بسته می‌شوند', faqToggle.before !== faqToggle.after, JSON.stringify(faqToggle));

  /* تم روشن/تاریک روی صفحهٔ محتوایی */
  const themeBefore = await page.eval(`document.documentElement.getAttribute('data-theme')`);
  await page.click('[data-theme-toggle]');
  await sleep(400);
  const themeAfter = await page.eval(`document.documentElement.getAttribute('data-theme')`);
  check('کلید تم روی صفحه‌های محتوایی کار می‌کند', themeBefore !== themeAfter, `${themeBefore} → ${themeAfter}`);
  await page.click('[data-theme-toggle]');
  await sleep(300);

  /* رفتن به صفحهٔ رزرو از دکمهٔ صفحهٔ خدمت */
  await page.click('a[href="/#booking"]');
  await sleep(1800);
  const booking = await page.eval(`({
    url: location.pathname + location.hash,
    hasForm: !!document.querySelector('#bookingForm'),
    slots: !!document.querySelector('#slotsHost'),
  })`);
  check('دکمهٔ رزرو به فرم نوبت‌گیری صفحهٔ اصلی می‌رسد', booking.hasForm && booking.url.includes('#booking'), JSON.stringify(booking));

  /* ─── صفحهٔ تماس ─── */
  await page.goto(`${BASE}/tamas`, { settle: 1400 });
  const contact = await page.eval(`({
    map: !!document.querySelector('.doc-map iframe'),
    src: document.querySelector('.doc-map iframe')?.getAttribute('src') || '',
    links: document.querySelectorAll('.doc-links a').length,
    steps: document.querySelectorAll('.doc-steps li').length,
    contactItems: document.querySelectorAll('.contact-item').length,
  })`);
  check(
    'صفحهٔ تماس شامل نقشه، لینک‌های مسیریابی و راهنمای نوبت‌گیری است',
    contact.map && contact.links >= 3 && contact.steps === 4 && contact.contactItems >= 3,
    JSON.stringify(contact)
  );
  check('نقشهٔ صفحهٔ تماس از گوگل‌مپ می‌آید', /google\.com\/maps/.test(contact.src), contact.src.slice(0, 70));

  /* ─── پرسش‌های متداول ─── */
  await page.goto(`${BASE}/soalat-motadavval`, { settle: 1200 });
  const faqPage = await page.eval(`({
    items: document.querySelectorAll('.faq-item').length,
    groups: document.querySelectorAll('.doc-section h2').length,
    links: document.querySelectorAll('.doc-more a').length,
  })`);
  check('صفحهٔ پرسش‌های متداول همهٔ پرسش‌ها را نشان می‌دهد', faqPage.items >= 30 && faqPage.groups >= 8, JSON.stringify(faqPage));

  /* ─── صفحهٔ درباره ─── */
  await page.goto(`${BASE}/darbare`, { settle: 1200 });
  const about = await page.eval(`({
    h1: document.querySelector('h1')?.textContent?.includes('الیاسی'),
    services: document.querySelectorAll('.about-service').length,
    creds: document.querySelectorAll('.check-list li').length,
  })`);
  check('صفحهٔ دربارهٔ پزشک کامل است', about.h1 && about.services === 8 && about.creds >= 1, JSON.stringify(about));

  /* ─── صفحهٔ ۴۰۴ ─── */
  await page.goto(`${BASE}/inja-nist`, { settle: 900 });
  const notFound = await page.eval(`({
    h1: document.querySelector('h1')?.textContent?.trim(),
    links: document.querySelectorAll('.doc-cta-row a').length,
    nav: !!document.querySelector('.nav'),
  })`);
  check(
    'صفحهٔ ۴۰۴ با ظاهر سایت و راه‌های بازگشت نمایش داده می‌شود',
    notFound.h1 === 'این صفحه پیدا نشد' && notFound.links >= 3 && notFound.nav,
    JSON.stringify(notFound)
  );

  /* ─── موبایل ─── */
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await page.goto(`${BASE}/khadamat/sinuzit`, { settle: 1400 });
  const mobile = await page.eval(`({
    overflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    toggle: getComputedStyle(document.querySelector('#navToggle')).display !== 'none',
  })`);
  check('صفحهٔ خدمت در موبایل بدون سرریز و با دکمهٔ منو', mobile.overflow && mobile.toggle, JSON.stringify(mobile));

  const menu = await page.eval(`(() => {
    document.querySelector('#navToggle').click();
    return document.querySelector('#mobileMenu').classList.contains('is-open');
  })()`);
  check('منوی موبایل در صفحه‌های محتوایی باز می‌شود', menu === true);

  // صفحهٔ درخواستی «۴۰۴» به‌عمد باز می‌شود، پس خطای شبکهٔ مربوط به همان درخواست نادیده گرفته می‌شود
  const errors = [...page.errors, ...page.logs].filter(
    (e) => e && !e.includes('favicon') && !/Failed to load resource.*404/.test(e)
  );
  check('بدون خطای جاوااسکریپت در صفحه‌های محتوایی', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (err) {
  check('اجرای بررسی بدون خطا', false, err.message);
} finally {
  await page.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} بررسی صفحه‌های سئو موفق`);
process.exit(failed ? 1 : 0);
