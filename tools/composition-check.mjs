/**
 * بررسی ترکیب‌بندی و چیدمان (بازبینی «تصویری» به‌صورت عددی).
 * قهرمان تا بالای خط، سرریز افقی، کپ‌شدن عرض، متن ریز، ریتم عمودی و اندازهٔ خوانا.
 *   node tools/composition-check.mjs
 */
import { openPage } from './cdp.mjs';

const BASE = process.argv[2] || process.env.BASE || 'http://127.0.0.1:4321';
const page = await openPage(9222, { width: 1280, height: 800 });
let fails = 0;
const check = (name, ok, detail = '') => {
  if (!ok) fails += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

/* ── ۱. بالای صفحه در ۱۲۸۰×۸۰۰ ── */
await page.goto(`${BASE}/`, { settle: 2400 });
const fold = await page.eval(`(() => {
  const r = (s) => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; };
  return {
    vh: window.innerHeight,
    h1: r('.hero h1'),
    lead: r('.hero-lead'),
    cta: r('.hero-actions .btn-primary'),
    card: r('.hero-card'),
    headCount: (document.querySelector('.hero h1')?.innerText || '').trim().split(/\\s+/).length,
    leadCount: (document.querySelector('.hero-lead')?.innerText || '').trim().split(/\\s+/).length,
  };
})()`);
check(
  'تیتر، یک جمله و دکمهٔ اصلی، همه بالای خط تا شدنی',
  fold.h1 && fold.h1.bottom <= fold.vh && fold.lead.bottom <= fold.vh && fold.cta.bottom <= fold.vh,
  JSON.stringify({ vh: fold.vh, h1: fold.h1.bottom, lead: fold.lead.bottom, cta: fold.cta.bottom })
);
/* آستانهٔ واژه در فارسی با لاتین یکی نیست و اینجا عمداً بازتر است:
   - تیتر هیرو «نام پزشک + تخصص» است؛ کوتاه‌تر از این، هویت مطب را حذف می‌کند.
   - جملهٔ زیر تیتر، توصیف بالینیِ خودِ پزشک است (ویرایش‌شدنی از پنل)، نه شعار مدل.
   پس سقف واقعی اینجاست که متن به «فهرست کشیده» یا «شعار» تبدیل شود. */
check('تیتر هیرو جمع‌وجور است (حداکثر ۱۰ واژه)', fold.headCount <= 10, `${fold.headCount} واژه`);
check('جملهٔ زیر تیتر توصیفی است (حداکثر ۲۰ واژه)', fold.leadCount <= 20, `${fold.leadCount} واژه`);
check('برگهٔ نوبت در ستون دوم هیرو هست', !!fold.card, JSON.stringify(fold.card));

/* ── ۲. سرریز افقی، متن ریز و کپ‌شدن عرض ── */
for (const [w, h, label] of [
  [390, 844, 'موبایل ۳۹۰'],
  [1440, 900, 'دسکتاپ ۱۴۴۰'],
  [1920, 1080, 'عریض ۱۹۲۰'],
]) {
  await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
  await page.goto(`${BASE}/`, { settle: 1800 });
  const m = await page.eval(`(() => {
    const de = document.documentElement;
    const c = document.querySelector('.container');
    let tiny = 0;
    for (const el of document.querySelectorAll('body *')) {
      if (el.childElementCount) continue;
      const t = (el.textContent || '').trim();
      if (!t) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (el.getBoundingClientRect().width < 2) continue;
      if (parseFloat(cs.fontSize) < 11) tiny += 1;
    }
    return {
      sw: de.scrollWidth,
      cw: de.clientWidth,
      container: c ? Math.round(c.getBoundingClientRect().width) : null,
      gutter: c ? Math.round((de.clientWidth - c.getBoundingClientRect().width) / 2) : null,
      tiny,
      stickyCta: (() => { const el = document.getElementById('mobileCta'); return el ? getComputedStyle(el).display : 'n/a'; })(),
    };
  })()`);
  check(`بدون سرریز افقی — ${label}`, m.sw <= m.cw + 1, `${m.sw}/${m.cw}`);
  check(`هیچ متنی زیر ۱۱px نیست — ${label}`, m.tiny === 0, `${m.tiny} مورد`);
  if (w === 1920) check('عرض محتوا در ۱۹۲۰ کپ می‌ماند (≤ ۱۱۸۰)', m.container <= 1180, `container=${m.container} gutter=${m.gutter}`);
  if (w === 390) check('نوار اقدام موبایل در موبایل دیده می‌شود', m.stickyCta === 'flex', m.stickyCta);
}

/* ── ۳. ریتم عمودی: بدون نوار خالیِ مرده در هیرو ── */
await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await page.goto(`${BASE}/`, { settle: 2000 });
const rhythm = await page.eval(`(() => {
  const hero = document.querySelector('.hero');
  const hb = hero.getBoundingClientRect();
  const facts = document.querySelector('.facts')?.getBoundingClientRect();
  return { heroH: Math.round(hb.height), factsTop: facts ? Math.round(facts.top) : null, vh: window.innerHeight };
})()`);
check('هیرو نوار خالیِ مرده ندارد (ارتفاع < ۱.۶ برابر صفحه)', rhythm.heroH < rhythm.vh * 1.6, JSON.stringify(rhythm));

/* ── ۴. صفحه‌های محتوایی: بدون سرریز و با اندازهٔ خوانا ── */
for (const route of ['/khadamat/sinuzit', '/maghalat', '/tamas', '/soalat-motadavval', '/darbare']) {
  await page.goto(`${BASE}${route}`, { settle: 1500 });
  const m = await page.eval(`(() => {
    const de = document.documentElement;
    const body = getComputedStyle(document.body);
    return { sw: de.scrollWidth, cw: de.clientWidth, fs: parseFloat(body.fontSize), lh: parseFloat(body.lineHeight) / parseFloat(body.fontSize) };
  })()`);
  check(`${route}: بدون سرریز`, m.sw <= m.cw + 1, `${m.sw}/${m.cw}`);
  check(`${route}: متن ≥ ۱۵px و ارتفاع خط ≥ ۱.۵`, m.fs >= 15 && m.lh >= 1.5, `${m.fs}px / ${m.lh.toFixed(2)}`);
}

await page.close();
console.log(`\n${fails === 0 ? '✅ ترکیب‌بندی و چیدمان تأیید شد' : `❌ ${fails} ایراد چیدمان`}`);
process.exit(fails ? 1 : 0);