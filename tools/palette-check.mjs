/**
 * بررسی پالت و کنتراست تم اصلی (سرمه‌ای / آبی–فیروزه‌ای) — WCAG AA.
 *   node tools/palette-check.mjs
 */
import { openPage } from './cdp.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:4321';

const lum = ({ r, g, b }) => {
  const f = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a, b) => {
  const l1 = lum(a);
  const l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};
const parse = (str) => {
  const m = /rgba?\(([^)]+)\)/.exec(str || '');
  if (!m) return null;
  const p = m[1].split(',').map((v) => parseFloat(v.trim()));
  return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
};
const over = (fg, bg) => ({
  r: fg.r * fg.a + bg.r * (1 - fg.a),
  g: fg.g * fg.a + bg.g * (1 - fg.a),
  b: fg.b * fg.a + bg.b * (1 - fg.a),
});

let failures = 0;
const check = (label, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};
const report = (label, fg, bg, { large = false } = {}) => {
  const r = ratio(fg, bg);
  const min = large ? 3 : 4.5;
  check(`${r.toFixed(2)}:1 (حد ${min}) ${label}`, r >= min);
};

const page = await openPage(9222, { width: 1440, height: 1000 });
await page.goto(`${BASE}/`, { settle: 2200 });
// مرورگر بی‌سر ممکن است به‌طور پیش‌فرض تم روشن را انتخاب کند؛ برای سنجش تم تاریک آن را صریحاً اعمال می‌کنیم
await page.eval(`document.documentElement.setAttribute('data-theme', 'dark')`);
await new Promise((r) => setTimeout(r, 700));
// نقشه به‌صورت تنبل بارگذاری می‌شود؛ برای بررسی src باید به بخش نقشه برویم
await page.eval(`document.querySelector('#location')?.scrollIntoView({ block: 'center' })`);
await new Promise((r) => setTimeout(r, 1200));

/* ─── ۱. توکن‌های اصلی ─── */
const tokens = await page.eval(`(() => {
  const cs = getComputedStyle(document.documentElement);
  const get = (name) => cs.getPropertyValue(name).trim();
  return {
    brand: get('--brand'),
    brand2: get('--brand-2'),
    bg: get('--bg'),
    text: get('--text'),
    danger: get('--danger'),
    success: get('--success'),
    cream: get('--cream'),
    coral: get('--coral'),
  };
})()`);

check('توکن اصلی آبی است', tokens.brand === '#5b9cf8', tokens.brand);
check('توکن مکمل فیروزه‌ای است', tokens.brand2 === '#52c8de', tokens.brand2);
check('پس‌زمینه سرمه‌ای است', tokens.bg === '#0a1220', tokens.bg);
check('متن روشن آبی–خاکستری است', tokens.text === '#dfe8f5', tokens.text);
check('توکن‌های پالت گرم حذف شده‌اند', !tokens.cream && !tokens.coral, `cream=${tokens.cream || '—'} coral=${tokens.coral || '—'}`);

/* ─── ۲. رنگ عناصر کلیدی ─── */
const elements = await page.eval(`(() => {
  const color = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).color : null; };
  const bgImage = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).backgroundImage : null; };
  return {
    eyebrow: color('.eyebrow'),
    chipIcon: color('.chip .icon'),
    credIcon: color('.cred .icon'),
    btnPrimaryBg: bgImage('.btn-primary'),
    heroGrad: bgImage('.hero h1 .grad'),
    creamSection: !!document.querySelector('.section-cream, #services.section-cream'),
    servicesBg: getComputedStyle(document.querySelector('#services')).backgroundImage,
    mapEmbed: (() => { const f = document.querySelector('#mapEmbed'); return f ? f.getAttribute('src') : null; })(),
    mapFallback: !!document.querySelector('#mapFallback .map-svg'),
    routeGoogle: document.querySelector('#routeGoogle')?.href || '',
    routeNeshan: document.querySelector('#routeNeshan')?.href || '',
    routeBalad: document.querySelector('#routeBalad')?.href || '',
    routeWaze: document.querySelector('#routeWaze')?.href || '',
    coords: document.querySelector('#mapCoords')?.textContent?.trim() || '',
    mapActions: document.querySelectorAll('.map-actions .btn').length,
    mapInfo: document.querySelectorAll('.map-info .fact').length,
  };
})()`);

check('برچسب بخش فیروزه‌ای است', elements.eyebrow === 'rgb(82, 200, 222)', elements.eyebrow);
check('آیکون اطلاعات فیروزه‌ای است', elements.chipIcon === 'rgb(82, 200, 222)', elements.chipIcon);
check('آیکون سوابق سبز موفقیت است', elements.credIcon === 'rgb(79, 208, 164)', elements.credIcon);
check('دکمهٔ اصلی گرادیان آبی دارد', /91, 156, 248|47, 111, 224/.test(elements.btnPrimaryBg || ''), (elements.btnPrimaryBg || '').slice(0, 60));
check('گرادیان عنوان هیرو آبی–فیروزه‌ای است', /156, 196, 251|82, 200, 222|154, 164, 242/.test(elements.heroGrad || ''), (elements.heroGrad || '').slice(0, 70));
check('نوار کرم‌رنگ حذف شده است', elements.creamSection === false);
check('نقشهٔ واقعی گوگل داخل صفحه هست', /google\.com\/maps/.test(elements.mapEmbed || ''), String(elements.mapEmbed).slice(0, 60));
check('نقشهٔ ساده به‌عنوان جایگزین آفلاین باقی مانده', elements.mapFallback === true);
check('لینک مسیریابی گوگل (حالت رانندگی)', /destination=/.test(elements.routeGoogle), elements.routeGoogle.slice(0, 60));
check('لینک مسیریابی نشان', elements.routeNeshan.includes('neshan.org'), elements.routeNeshan.slice(0, 50));
check('لینک مسیریابی بلد', elements.routeBalad.includes('balad.ir'), elements.routeBalad.slice(0, 50));
check('لینک مسیریابی Waze', elements.routeWaze.includes('waze.com'), elements.routeWaze.slice(0, 55));
check('نقشه با مختصات بارگذاری می‌شود', /q=36\.7|q=36\.70/.test(elements.mapEmbed || ''), String(elements.mapEmbed).slice(0, 70));
check('مختصات روی صفحه نمایش داده می‌شود', /\d+\.\d+,\s*\d+\.\d+/.test(elements.coords), elements.coords);
check('ردیف دکمه‌های مسیریابی (۵ دکمه)', elements.mapActions === 5, String(elements.mapActions));
check('نوار اطلاعات مطب زیر نقشه (۳ کارت)', elements.mapInfo === 3, String(elements.mapInfo));

/* ─── ۳. رنگ انتخاب‌شده‌ها ─── */
await page.click('.calendar-day[data-date]:not(.is-disabled):not(.is-closed)');
await page.waitFor(`document.querySelectorAll('#slotsHost .slot').length > 0`, 6000);
await page.click('#slotsHost .slot:not(:disabled)');
const selected = await page.eval(`(() => {
  const day = document.querySelector('.calendar-day.is-selected');
  const slot = document.querySelector('.slot.is-selected');
  const cs = (el, p) => (el ? getComputedStyle(el)[p] : null);
  return { dayBg: cs(day, 'backgroundImage'), dayColor: cs(day, 'color'), slotBg: cs(slot, 'backgroundImage') };
})()`);
check('روز انتخاب‌شده گرادیان آبی دارد', /91, 156, 248|47, 111, 224|59, 130, 246|37, 99, 235/.test(selected.dayBg || ''), (selected.dayBg || '').slice(0, 60));
check('متن روی روز انتخاب‌شده سفید است', selected.dayColor === 'rgb(255, 255, 255)', selected.dayColor);
check('ساعت انتخاب‌شده گرادیان آبی دارد', /91, 156, 248|47, 111, 224|59, 130, 246|37, 99, 235/.test(selected.slotBg || ''));

/* ─── ۴. کنتراست متن‌های کلیدی ─── */
const contrast = await page.eval(`(() => {
  const parse = (s) => { const m = /rgba?\\(([^)]+)\\)/.exec(s || ''); if (!m) return null;
    const p = m[1].split(',').map(v => parseFloat(v.trim())); return { r:p[0], g:p[1], b:p[2], a: p[3] ?? 1 }; };
  const bgOf = (el) => {
    let n = el;
    while (n && n !== document.documentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.55) return c;
      n = n.parentElement;
    }
    return { r: 5, g: 11, b: 22, a: 1 };
  };
  const grab = (sel) => { const el = document.querySelector(sel); return el ? { fg: parse(getComputedStyle(el).color), bg: bgOf(el) } : null; };
  return { body: grab('body'), heroLead: grab('.hero-lead'), muted: grab('.fact-text span'), footer: grab('.footer-bottom span') };
})()`);
for (const [key, label] of [
  ['body', 'متن اصلی'],
  ['heroLead', 'متن هیرو'],
  ['muted', 'متن کم‌رنگ'],
  ['footer', 'متن فوتر'],
]) {
  if (contrast[key]) report(label, over(contrast[key].fg, contrast[key].bg), contrast[key].bg);
}

/* ─── ۵. جاروی کلی همهٔ متن‌ها ─── */
const sweep = async (label) => {
  const issues = await page.eval(`(() => {
    const parse = (s) => { const m = /rgba?\\(([^)]+)\\)/.exec(s || ''); if (!m) return null;
      const p = m[1].split(',').map(v => parseFloat(v.trim())); return { r:p[0], g:p[1], b:p[2], a: p[3] ?? 1 }; };
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); };
    const over = (fg, bg) => ({ r: fg.r*fg.a + bg.r*(1-fg.a), g: fg.g*fg.a + bg.g*(1-fg.a), b: fg.b*fg.a + bg.b*(1-fg.a) });
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue;
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
      if (!hasText) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.5) continue;
      const color = parse(cs.color);
      if (!color || color.a === 0) continue;
      let node = el, bg = null, gradient = false;
      while (node && node !== document.documentElement) {
        const st = getComputedStyle(node);
        if (st.backgroundImage && st.backgroundImage !== 'none' && /gradient/.test(st.backgroundImage)) { gradient = true; break; }
        const c = parse(st.backgroundColor);
        if (c && c.a > 0.55) { bg = c; break; }
        node = node.parentElement;
      }
      if (gradient || !bg) continue;
      const size = parseFloat(cs.fontSize);
      const bold = parseInt(cs.fontWeight, 10) >= 700;
      const large = size >= 24 || (size >= 18.66 && bold);
      const r = ratio(over(color, bg), bg);
      if (r < (large ? 3 : 4.5)) out.push({ t: (el.textContent || '').trim().slice(0, 28), r: Math.round(r * 100) / 100, c: (el.className || '').toString().slice(0, 30) });
    }
    const seen = new Set();
    return out.filter((i) => { const k = i.c + i.t; if (seen.has(k)) return false; seen.add(k); return true; });
  })()`);

  if (!issues.length) {
    console.log(`PASS  هیچ متن کم‌کنتراستی در ${label} نیست`);
  } else {
    failures += issues.length;
    console.log(`FAIL  ${issues.length} متن کم‌کنتراست در ${label}:`);
    for (const i of issues.slice(0, 6)) console.log(`   ${i.r}:1  «${i.t}»  .${i.c}`);
  }
};

await sweep('صفحهٔ اصلی — تم تاریک');
await page.goto(`${BASE}/admin`, { settle: 800 });
await page.eval(`document.documentElement.setAttribute('data-theme', 'dark')`);
await new Promise((r) => setTimeout(r, 700));
await sweep('ورود پنل — تم تاریک');

// داشبورد پنل پس از ورود
await page.type('#password', process.env.ADMIN_PASSWORD || 'Arshia1385');
await page.click('#loginBtn');
await page.waitFor(`document.querySelectorAll('#statHost .stat').length === 4`, 8000);
await new Promise((r) => setTimeout(r, 900));
await sweep('داشبورد پنل — تم تاریک');

/* ─── تم روشن ─── */
await page.eval(`document.documentElement.setAttribute('data-theme', 'light')`);
await new Promise((r) => setTimeout(r, 700));
const lightCheck = await page.eval(`({
  theme: document.documentElement.getAttribute('data-theme'),
  bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
  text: getComputedStyle(document.body).color,
})`);
check('تم روشن فعال شد', lightCheck.theme === 'light' && lightCheck.bg === '#f3f7fb', JSON.stringify(lightCheck));
await sweep('داشبورد پنل — تم روشن');

await page.goto(`${BASE}/`, { settle: 1800 });
await page.eval(`document.documentElement.setAttribute('data-theme', 'light')`);
await new Promise((r) => setTimeout(r, 600));
await sweep('صفحهٔ اصلی — تم روشن');
await page.screenshot('docs/screenshots/home-light.png', { fullPage: true });

/* ─── صفحه‌های محتوایی (سئو) در هر دو تم ─── */
for (const [path, label] of [
  ['/khadamat/sinuzit', 'صفحهٔ خدمت'],
  ['/khadamat', 'فهرست خدمات'],
  ['/tamas', 'صفحهٔ تماس'],
  ['/soalat-motadavval', 'پرسش‌های متداول'],
  ['/inja-nist', 'صفحهٔ ۴۰۴'],
]) {
  await page.goto(`${BASE}${path}`, { settle: 1200 });
  await page.eval(`document.documentElement.setAttribute('data-theme', 'dark')`);
  await new Promise((r) => setTimeout(r, 500));
  await sweep(`${label} — تم تاریک`);
  await page.eval(`document.documentElement.setAttribute('data-theme', 'light')`);
  await new Promise((r) => setTimeout(r, 500));
  await sweep(`${label} — تم روشن`);
}

await page.close();

console.log(`\n${failures === 0 ? '✅ پالت و کنتراست در حالت اصلی تأیید شد' : `❌ ${failures} مشکل`}`);
process.exit(failures ? 1 : 0);