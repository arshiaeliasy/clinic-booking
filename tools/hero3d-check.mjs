/**
 * بررسی واقعی بخش سه‌بعدی و رابط سایت در Chrome headless:
 *   node tools/hero3d-check.mjs [baseUrl]
 * نیازمند کروم با --remote-debugging-port=9222
 *
 * این ابزار فقط «وجود عنصر» را نمی‌سنجد؛ با مقایسهٔ تصویر صفحه در دو حالت
 * (با بوم سه‌بعدی و بدون آن) ثابت می‌کند که بوم واقعاً پیکسل رسم می‌کند.
 */
import fs from 'node:fs';
import path from 'node:path';
import { openPage, sleep } from './cdp.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:4321';
const SHOTS = path.resolve('shots');
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

/**
 * بارگذاری تازهٔ صفحه با نادیده‌گرفتن کش.
 *
 * نکتهٔ مهم: `Network.clearBrowserCache` برای ماژول‌های ES کافی نیست؛ کروم نسخهٔ
 * قدیمی را از کش حافظه برمی‌دارد و آزمون بی‌اعتبار می‌شود. تنها راه مطمئن،
 * بارگذاری دوباره با ignoreCache است.
 */
async function freshGoto(target, url, settle = 2000) {
  await target.goto(url, { settle: 800 });
  await target.send('Page.reload', { ignoreCache: true });
  await sleep(1200);
  await target.waitFor('document.readyState === "complete"', 12000);
  await sleep(settle);
}

const page = await openPage(9222, { width: 1440, height: 1000 });

try {
  await freshGoto(page, `${BASE}/`, 2500);

  /* ─── ۱. بوم ساخته شده و اندازه‌اش درست است ─── */
  const mounted = await page.eval(`(() => {
    const host = document.querySelector('#hero3d');
    const canvas = host && host.querySelector('canvas');
    if (!canvas) return { ok: false };
    const rect = canvas.getBoundingClientRect();
    return {
      ok: true,
      cssWidth: Math.round(rect.width),
      cssHeight: Math.round(rect.height),
      backingWidth: canvas.width,
      backingHeight: canvas.height,
      pointerEvents: getComputedStyle(canvas).pointerEvents,
      zIndexHost: getComputedStyle(host).zIndex,
    };
  })()`);

  check('بوم سه‌بعدی داخل #hero3d ساخته شد', mounted.ok, JSON.stringify(mounted));
  if (!mounted.ok) throw new Error('بوم سه‌بعدی ساخته نشد');

  check(
    'اندازهٔ بوم با ناحیهٔ هیرو هم‌خوان است',
    mounted.cssWidth > 300 && mounted.cssHeight > 150,
    `${mounted.cssWidth}×${mounted.cssHeight} css / ${mounted.backingWidth}×${mounted.backingHeight} بافر`
  );

  check('بوم کلیک‌ها را نمی‌گیرد (pointer-events: none)', mounted.pointerEvents === 'none', mounted.pointerEvents);

  /* ─── ۲. وضعیت موتور ─── */
  await sleep(700);
  const stats = await page.eval(`window.__hero3d ? window.__hero3d.stats() : null`);

  // نگهبان: اگر مرورگر نسخهٔ کش‌شدهٔ قدیمی را اجرا کند، بقیهٔ آزمون‌ها بی‌اعتبارند
  check(
    'نسخهٔ تازهٔ ماژول بارگذاری شد (نه نسخهٔ کش‌شده)',
    Boolean(stats && stats.hasResizeObserver === true && typeof stats.resizeCalls === 'number'),
    stats ? `hasResizeObserver=${stats.hasResizeObserver} resizeCalls=${stats.resizeCalls}` : 'قلاب تشخیصی پیدا نشد'
  );

  check('موتور سه‌بعدی نصب و در حال اجراست', stats && stats.mounted && stats.running, JSON.stringify(stats));
  check('فریم‌ها رسم می‌شوند', stats && stats.draws > 3, `draws=${stats?.draws}`);
  check('هیچ خطای WebGL نیست', stats && stats.glError === 0, `glError=${stats?.glError}`);
  check('زمینهٔ WebGL از دست نرفته', stats && stats.contextLost === false);
  check('اجسام و ذرات ساخته شده‌اند', stats && stats.meshes === 6 && stats.particles > 100, `${stats?.meshes} جسم / ${stats?.particles} ذره`);

  /* ─── ۲.۵ بافر بوم با اندازهٔ نمایش همگام می‌ماند ─── */
  const sync = await page.eval(`(async () => {
    const hero = document.querySelector('.hero');
    const canvas = document.querySelector('#hero3d canvas');
    const read = () => ({ backing: canvas.height, css: Math.round(canvas.getBoundingClientRect().height) });
    const before = read();

    // ارتفاع هیرو را بدون دست‌زدن به اندازهٔ پنجره تغییر می‌دهیم
    hero.style.paddingBottom = '140px';
    await new Promise((r) => setTimeout(r, 800));
    const grown = read();

    hero.style.paddingBottom = '';
    await new Promise((r) => setTimeout(r, 800));
    const restored = read();

    return { before, grown, restored };
  })()`);

  check(
    'بافر بوم با تغییر ارتفاع هیرو همگام می‌شود (بدون resize پنجره)',
    sync.grown.css > sync.before.css &&
      Math.abs(sync.grown.backing - sync.grown.css) <= 2 &&
      Math.abs(sync.restored.backing - sync.restored.css) <= 2,
    JSON.stringify(sync)
  );

  /* ─── ۳. اثبات قطعی: خواندن مستقیم پیکسل‌های بافر WebGL ─── */
  // مقایسهٔ اسکرین‌شات در حالت headless قابل اعتماد نیست (محتوای WebGL ممکن است
  // در تصویر ثبت نشود)، پس مستقیماً از خود بافر پیکسل می‌خوانیم.
  const frame = await page.eval(`window.__hero3d.sampleFrame(2.5)`);

  check(
    'بافر WebGL واقعاً پیکسل رسم می‌کند',
    frame && frame.opaquePixels > 1000,
    frame ? `${frame.opaquePixels.toLocaleString('en-US')} پیکسل غیرشفاف از ${frame.totalPixels.toLocaleString('en-US')}` : 'خواندن بافر ناموفق'
  );
  check(
    'رسم قابل‌توجه است (نه چند پیکسل پراکنده)',
    frame && frame.coverage > 0.01 && frame.brightPixels > 500,
    `پوشش ${(frame.coverage * 100).toFixed(2)}٪ / ${frame.brightPixels.toLocaleString('en-US')} پیکسل روشن`
  );
  check(
    'میانگین رنگ بوم با پالت پزشکی سایت هم‌خوان است',
    frame && frame.meanRGB[2] >= frame.meanRGB[0] * 0.75 && frame.meanRGB[2] > 40,
    `میانگین RGB: ${JSON.stringify(frame.meanRGB)}`
  );
  check('خواندن بافر بدون خطای GL', frame && frame.glError === 0, `glError=${frame?.glError}`);

  // تصویر مرجع برای بازبینی چشمی (رندر فعال است، پس محتوا تازه است)
  await page.screenshot(path.join(SHOTS, 'hero3d-desktop.png'));
  const canvasShot = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, 'hero3d-with.png'), Buffer.from(canvasShot.data, 'base64'));

  /* ─── ۳.۵ بوم کلیک‌ها را نمی‌گیرد ─── */

  /* ─── ۴. محتوای هیرو روی بوم می‌ماند و قابل استفاده است ─── */
  const overlap = await page.eval(`(() => {
    const btn = document.querySelector('.hero-actions .btn-primary');
    if (!btn) return { ok: false, reason: 'دکمهٔ رزرو پیدا نشد' };
    const rect = btn.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return {
      ok: true,
      tag: hit && hit.tagName,
      isCanvas: hit && hit.tagName === 'CANVAS',
      insideButton: Boolean(hit && btn.contains(hit)),
      heroZ: getComputedStyle(document.querySelector('.hero > .container')).zIndex,
    };
  })()`);
  check(
    'دکمهٔ رزرو روی بوم قابل کلیک است',
    overlap.ok && !overlap.isCanvas && overlap.insideButton,
    JSON.stringify(overlap)
  );

  /* ─── ۵. تیلت سه‌بعدی کارت‌ها ─── */
  const tiltInfo = await page.eval(`(() => ({
    cards: document.querySelectorAll('.fx-tilt').length,
    hoverNone: matchMedia('(hover: none)').matches,
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
  }))()`);
  check('کارت‌های تیلت‌دار وجود دارند', tiltInfo.cards >= 9, `${tiltInfo.cards} کارت`);

  if (!tiltInfo.hoverNone && !tiltInfo.reduced) {
    // اسکرول نرم را موقتاً خاموش می‌کنیم، وگرنه مختصات پیش از پایان اسکرول خوانده می‌شود
    await page.eval(`(() => {
      document.documentElement.style.scrollBehavior = 'auto';
      window.__pmCount = 0;
      document.addEventListener('pointermove', () => { window.__pmCount += 1; }, { passive: true });
      document.querySelector('.service.fx-tilt')?.scrollIntoView({ block: 'center' });
      return true;
    })()`);
    await sleep(600);

    const point = await page.eval(`(() => {
      const card = document.querySelector('.service.fx-tilt');
      if (!card) return null;
      const rect = card.getBoundingClientRect();
      const x = Math.round(rect.left + rect.width * 0.7);
      const y = Math.round(rect.top + rect.height * 0.3);
      const hit = document.elementFromPoint(x, y);
      return { x, y, hitIsCard: Boolean(hit && card.contains(hit)), top: Math.round(rect.top) };
    })()`);

    check('کارت برای آزمون تیلت در دید قرار گرفت و نقطهٔ هدف روی آن است', Boolean(point && point.hitIsCard), JSON.stringify(point));

    if (point && point.hitIsCard) {
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, buttons: 0 });
      await sleep(400);

      const tilt = await page.eval(`document.querySelector('.service.fx-tilt').style.transform || ''`);
      const pointerMoves = await page.eval(`window.__pmCount`);

      check(
        'رویداد حرکت نشانگر به صفحه می‌رسد',
        pointerMoves > 0,
        `${pointerMoves} رویداد`
      );
      check(
        'حرکت نشانگر کارت را سه‌بعدی خم می‌کند',
        /rotateX|rotateY/.test(tilt),
        tilt ? tilt.slice(0, 100) : 'بدون تغییر'
      );

      // خروج نشانگر باید کارت را به حالت عادی برگرداند
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5, buttons: 0 });
      await sleep(700);
      const reset = await page.eval(`document.querySelector('.service.fx-tilt').style.transform || ''`);
      check('خروج نشانگر کارت را به حالت عادی برمی‌گرداند', reset === '', reset.slice(0, 60));
    }
  } else {
    check('تیلت روی این محیط غیرفعال است (لمسی/کم‌حرکت)', true, JSON.stringify(tiltInfo));
  }

  /* ─── ۵.۵ توقف رندر وقتی هیرو از دید خارج می‌شود ─── */
  await page.eval(`window.scrollTo({ top: 2000, behavior: 'auto' })`);
  await sleep(900);
  const outOfView = await page.eval(`window.__hero3d.stats()`);
  check(
    'با خروج هیرو از دید، رندر خودکار متوقف می‌شود (صرفه‌جویی در مصرف)',
    outOfView.running === false,
    `running=${outOfView.running}`
  );

  await page.eval(`window.scrollTo({ top: 0, behavior: 'auto' })`);
  await sleep(900);
  const backInView = await page.eval(`window.__hero3d.stats()`);
  check('با بازگشت هیرو به دید، رندر از سر گرفته می‌شود', backInView.running === true, `running=${backInView.running}`);

  /* ─── ۶. تم روشن ─── */
  await page.eval(`document.documentElement.setAttribute('data-theme', 'light')`);
  await sleep(1000);
  const lightStats = await page.eval(`window.__hero3d.stats()`);
  check(
    'در تم روشن هم موتور سالم می‌ماند',
    lightStats.running === true && lightStats.glError === 0,
    `running=${lightStats.running} glError=${lightStats.glError}`
  );
  await page.screenshot(path.join(SHOTS, 'hero3d-light.png'));
  await page.eval(`document.documentElement.setAttribute('data-theme', 'dark')`);
  await sleep(700);

  /* ─── ۷. کاهش حرکت ─── */
  await page.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  await freshGoto(page, `${BASE}/`, 1800);
  const reducedStats = await page.eval(`window.__hero3d.stats()`);
  check(
    'با prefers-reduced-motion موتور متوقف می‌شود ولی یک فریم ایستا رسم می‌کند',
    reducedStats.mounted && reducedStats.reduceMotion === true && reducedStats.draws >= 1 && reducedStats.glError === 0,
    `running=${reducedStats.running} draws=${reducedStats.draws}`
  );
  await page.send('Emulation.setEmulatedMedia', { features: [] });

  await page.screenshot(path.join(SHOTS, 'hero3d-desktop.png'), { fullPage: false });
  check('صفحهٔ اصلی در دسکتاپ بدون خطای کنسول', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));

  /* ─── ۸. موبایل ─── */
  const mobile = await openPage(9222, { width: 390, height: 844 });
  try {
    await freshGoto(mobile, `${BASE}/`, 2200);
    const mobileStats = await mobile.eval(`window.__hero3d ? window.__hero3d.stats() : null`);
    check(
      'روی موبایل هم موتور سه‌بعدی سالم بالا می‌آید',
      mobileStats && mobileStats.mounted && mobileStats.glError === 0,
      JSON.stringify(mobileStats && { draws: mobileStats.draws, particles: mobileStats.particles, isMobile: mobileStats.isMobile })
    );

    const overflow = await mobile.eval(`(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      canvasWidth: Math.round(document.querySelector('#hero3d canvas')?.getBoundingClientRect().width || 0),
    }))()`);
    check(
      'روی موبایل سرریز افقی ایجاد نشده',
      overflow.scrollWidth <= overflow.clientWidth + 1,
      JSON.stringify(overflow)
    );
    await mobile.screenshot(path.join(SHOTS, 'hero3d-mobile.png'));
  } finally {
    await mobile.close();
  }
} catch (error) {
  check('اجرای بررسی بدون خطا', false, error.message);
  await page.screenshot(path.join(SHOTS, '99-hero3d-failure.png')).catch(() => {});
} finally {
  await page.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} بررسی موفق`);
if (failed.length) console.log(`شکست‌ها:\n${failed.map((f) => `  • ${f.name}${f.detail ? ` — ${f.detail}` : ''}`).join('\n')}`);
process.exit(failed.length ? 1 : 0);
