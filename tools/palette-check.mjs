/**
 * بررسی پالت و کنتراست تم اصلی (سرمه‌ای / آبی–فیروزه‌ای) — WCAG AA.
 *   node tools/palette-check.mjs
 */
import { openPage, pickDayWithSlots } from './cdp.mjs';
import path from 'node:path';
import { requireIsolatedBrowserTarget } from './isolated-test-guard.mjs';

const { base: BASE, shots: SHOTS } = requireIsolatedBrowserTarget(process.argv[2], { adminPassword: true });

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
    brand3: get('--brand-3'),
    bg: get('--bg'),
    text: get('--text'),
    textDim: get('--text-dim'),
    paper: get('--paper'),
    danger: get('--danger'),
    success: get('--success'),
    cream: get('--cream'),
    coral: get('--coral'),
  };
})()`);

check('اکسنت فیروزهٔ درمانی است', tokens.brand === '#3ec9b0', tokens.brand);
check('فقط یک اکسنت وجود دارد (brand = brand-2 = brand-3)', tokens.brand === tokens.brand2 && tokens.brand === tokens.brand3, `${tokens.brand} / ${tokens.brand2} / ${tokens.brand3}`);
check('پس‌زمینه مرکبِ تیره است', tokens.bg === '#0b0d10', tokens.bg);
check('متن اصلی روشن و کم‌اشباع است', tokens.text === '#e9ecf1', tokens.text);
check('کاغذِ گرم برای دکمهٔ اصلی تعریف شده', tokens.paper === '#f3f1ea', tokens.paper);
check('توکن‌های پالت گرم حذف شده‌اند', !tokens.cream && !tokens.coral, `cream=${tokens.cream || '—'} coral=${tokens.coral || '—'}`);

/* ─── ۲. رنگ عناصر کلیدی ─── */
const elements = await page.eval(`(() => {
  const color = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).color : null; };
  const bgImage = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).backgroundImage : null; };
  return {
    chipIcon: color('.chip .icon'),
    credIcon: color('.cred .icon'),
    btnPrimaryBg: bgImage('.btn-primary'),
    btnPrimaryColor: (() => { const el = document.querySelector('.btn-primary'); return el ? getComputedStyle(el).backgroundColor : null; })(),
    heroGrad: bgImage('#doctorSpecialty'),
    heroGradColor: color('#doctorSpecialty'),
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

check('آیکون اطلاعات فیروزه‌ای است', elements.chipIcon === 'rgb(62, 201, 176)', elements.chipIcon);
check('آیکون سوابق سبز موفقیت است', elements.credIcon === 'rgb(78, 207, 160)', elements.credIcon);
check('دکمهٔ اصلی یک سطحِ یکدست است، نه گرادیان', elements.btnPrimaryBg === 'none', (elements.btnPrimaryBg || '').slice(0, 60));
check('دکمهٔ اصلی روی کاغذِ روشن با متن مرکب است', elements.btnPrimaryColor === 'rgb(243, 241, 234)', elements.btnPrimaryColor);
check('عنوان هیرو گرادیان متن ندارد', elements.heroGrad === 'none', (elements.heroGrad || '').slice(0, 70));
check('خط تخصص با رنگ متنِ کم‌رنگ نوشته می‌شود', elements.heroGradColor === 'rgb(167, 176, 189)', elements.heroGradColor);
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

/* ─── ۲ب. قراردادِ طراحی ───
   این بخش جای «رنگ دقیقِ فلان دکمه» را می‌گیرد: هر تغییری که گرادیان چندرنگ،
   ایموجی، حروف‌فاصله یا وزن ۸۰۰ را برگرداند، همین‌جا شکست می‌خورد. */
const contract = await page.eval(`(() => {
  /* بازه‌ها عمداً کامل‌اند: 2300–23FF (⏱ ⌛ ⏳ …) یک بار جا افتاده بود و
     باعث شد چند ایموجی از پاک‌سازی رد شود. */
  const EMOJI = /[\\u{1F000}-\\u{1FAFF}\\u{2300}-\\u{23FF}\\u{2600}-\\u{2604}\\u{2606}-\\u{26FF}\\u{2700}-\\u{2712}\\u{2715}-\\u{27BF}\\u{2B00}-\\u{2BFF}\\u{FE0F}\\u{20E3}]/u;
  const hue = (c) => {
    const m = /rgba?\\(([^)]+)\\)/.exec(c);
    let r, g, b;
    if (m) { const p = m[1].split(',').map(Number); [r, g, b] = p; }
    else { const h = /^#([0-9a-f]{6})$/i.exec(c); if (!h) return null; r = parseInt(h[1].slice(0,2),16); g = parseInt(h[1].slice(2,4),16); b = parseInt(h[1].slice(4,6),16); }
    if (Math.max(r, g, b) - Math.min(r, g, b) <= 12) return null;   // خاکستری = نوترال، مجاز
    return [r, g, b].map((v) => Math.round(v / 24)).join(',');
  };
  let hueGradients = 0, emojiNodes = 0, tracking = 0, weight800 = 0;
  // قرارداد بازطراحی («پروندهٔ مطب»): بدون برچسب بالای تیتر، بدون شمارهٔ تزئینی،
  // بدون تیلت هووری کارت‌ها، و سلسله‌مراتب از اندازه/رنگ — نه وزن سنگین.
  const weightHistogram = {};
  let heavyText = 0, smallText = 0, tiltCards = 0;
  for (const el of document.querySelectorAll('.fx-tilt')) tiltCards += 1;
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    const bi = cs.backgroundImage || '';
    if (bi.includes('gradient')) {
      const cols = (bi.match(/rgba?\\([^)]*\\)|#[0-9a-f]{3,8}/gi) || []).map(hue).filter(Boolean);
      if (new Set(cols).size >= 2) hueGradients += 1;
    }
    if (el.childElementCount === 0) {
      const text = el.textContent || '';
      const glyphs = (text.match(EMOJI) || []).filter((g) => !/[\\u2605\\u2713\\u2714]/.test(g));
      if (glyphs.length) emojiNodes += 1;
      if (text.trim()) {
        if (Math.abs(parseFloat(cs.letterSpacing)) > 0.05) tracking += 1;
        if (parseInt(cs.fontWeight, 10) >= 800) weight800 += 1;
        const weight = parseInt(cs.fontWeight, 10);
        weightHistogram[weight] = (weightHistogram[weight] || 0) + 1;
        // متنِ درشتِ صفحهٔ بیمار (تیترها، آمار، شمارهٔ گام) نباید از ۶۰۰ سنگین‌تر شود
        if (weight > 600 && parseFloat(cs.fontSize) >= 16 && el.offsetParent) heavyText += 1;
        if (parseFloat(cs.fontSize) < 12 && el.offsetParent) smallText += 1;
      }
    }
  }
  return {
    hueGradients, emojiNodes, tracking, weight800, weightHistogram, heavyText, smallText, tiltCards,
    eyebrows: document.querySelectorAll('.eyebrow, .eyebrow-index, .card-index').length,
    tiltScript: [...document.scripts].some((s) => /core\\/tilt\\.js/.test(s.src)),
  };
})()`);
check('هیچ گرادیان چندرنگی در صفحه نیست', contract.hueGradients === 0, String(contract.hueGradients));
check('هیچ ایموجی‌ای در رابط کاربری نیست', contract.emojiNodes === 0, String(contract.emojiNodes));
check('هیچ متنی حروف‌فاصله ندارد (فارسی می‌شکند)', contract.tracking === 0, String(contract.tracking));
check('هیچ متنی وزن ۸۰۰ ندارد', contract.weight800 === 0, String(contract.weight800));
check('هیچ برچسب یا شمارهٔ بالای تیتر بخش‌ها نمانده', contract.eyebrows === 0, String(contract.eyebrows));
check('هیچ کارتی با تیلت هووری سه‌بعدی نمانده', contract.tiltCards === 0 && contract.tiltScript === false, `${contract.tiltCards} کارت / اسکریپت=${contract.tiltScript}`);
check('سلسله‌مراتب از وزن ۷۰۰ استفاده نمی‌کند (متن درشت ≤ ۶۰۰)', contract.heavyText === 0, `${contract.heavyText} متن؛ هیستوگرام=${JSON.stringify(contract.weightHistogram)}`);
check('هیچ متنِ کوچک‌تر از ۱۲px در دید نیست', contract.smallText === 0, String(contract.smallText));

/* ─── ۲ج. پالت قدیمی نباید هیچ‌جا رندر شود ───
   هر رنگ سخت‌شده‌ای که از نسخهٔ قبل مانده باشد (نیلی 111,140,255، نیلی تیره
   58,95,229، فیروزهٔ قدیم 52,209,196، بنفش 167,139,250) یعنی سیستم طراحی
   دو اکسنت دارد. این آزمون همان انحراف را می‌گیرد. */
const legacy = await page.eval(`(() => {
  const OLD = [[111,140,255],[58,95,229],[52,209,196],[167,139,250],[174,190,255],[188,170,248]];
  const near = (c) => OLD.some(([r,g,b]) => Math.abs(c[0]-r) <= 6 && Math.abs(c[1]-g) <= 6 && Math.abs(c[2]-b) <= 6);
  const parse = (s) => { const m = /rgba?\\(([^)]+)\\)/.exec(s || ''); if (!m) return null;
    const p = m[1].split(',').map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
  const hits = new Set();
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    const tag = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') +
      (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/)[0] : '');
    for (const m of (cs.backgroundImage || '').matchAll(/rgba?\\([^)]*\\)/g)) {
      const c = parse(m[0]); if (c && c[3] > 0.02 && near(c)) hits.add('گرادیان ' + tag);
    }
    for (const [prop, min] of [['backgroundColor', 0.02], ['color', 0.02], ['borderTopColor', 0.05]]) {
      const c = parse(cs[prop]); if (c && c[3] > min && near(c)) hits.add(prop + ' ' + tag);
    }
    for (const m of (cs.boxShadow || '').matchAll(/rgba?\\([^)]*\\)/g)) {
      const c = parse(m[0]); if (c && c[3] > 0.05 && near(c)) hits.add('سایه ' + tag);
    }
  }
  return [...hits];
})()`);
check('هیچ رنگی از پالت قدیمی رندر نمی‌شود', legacy.length === 0, legacy.slice(0, 5).join(' , '));

/* ─── ۳. رنگ انتخاب‌شده‌ها ─── */
  await pickDayWithSlots(page);
  await page.click('#slotsHost .slot:not(:disabled)');
const selected = await page.eval(`(() => {
  const day = document.querySelector('.calendar-day.is-selected');
  const slot = document.querySelector('.slot.is-selected');
  const cs = (el, p) => (el ? getComputedStyle(el)[p] : null);
  return {
    dayBg: cs(day, 'backgroundImage'),
    dayBgColor: cs(day, 'backgroundColor'),
    dayColor: cs(day, 'color'),
    slotBg: cs(slot, 'backgroundImage'),
    slotBgColor: cs(slot, 'backgroundColor'),
  };
})()`);
check('روز انتخاب‌شده یک سطحِ اکسنتِ یکدست است', selected.dayBg === 'none' && selected.dayBgColor === 'rgb(62, 201, 176)', `${selected.dayBg} / ${selected.dayBgColor}`);
check('متن روی روز انتخاب‌شده مرکبِ تیره است', selected.dayColor === 'rgb(18, 21, 26)', selected.dayColor);
check('ساعت انتخاب‌شده یک سطحِ اکسنتِ یکدست است', selected.slotBg === 'none' && selected.slotBgColor === 'rgb(62, 201, 176)', `${selected.slotBg} / ${selected.slotBgColor}`);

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
await page.type('#password', process.env.ADMIN_PASSWORD);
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
  check('تم روشن فعال شد', lightCheck.theme === 'light' && lightCheck.bg === '#f4f1ea', JSON.stringify(lightCheck));
await sweep('داشبورد پنل — تم روشن');

await page.goto(`${BASE}/`, { settle: 1800 });
await page.eval(`document.documentElement.setAttribute('data-theme', 'light')`);
await new Promise((r) => setTimeout(r, 600));
await sweep('صفحهٔ اصلی — تم روشن');
await page.screenshot(path.join(SHOTS, 'home-light.png'), { fullPage: true });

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
