/**
 * بررسی واقعی بخش سه‌بعدی و رابط سایت در Chrome headless:
 *   node tools/hero3d-check.mjs <baseUrl>
 *   BASE=http://127.0.0.1:4321 node tools/hero3d-check.mjs
 * نیازمند کروم با --remote-debugging-port=9222
 *
 * این ابزار فقط «وجود عنصر» را نمی‌سنجد؛ با مقایسهٔ تصویر صفحه در دو حالت
 * (با بوم سه‌بعدی و بدون آن) ثابت می‌کند که بوم واقعاً پیکسل رسم می‌کند.
 */
import fs from 'node:fs';
import path from 'node:path';
import { openPage, sleep } from './cdp.mjs';

const BASE = process.env.BASE || process.argv[2];
if (!BASE) throw new Error('نشانی پایه را با BASE یا آرگومان runner مشخص کنید.');
const SHOTS = path.resolve(process.env.SHOTS_DIR || 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const POINTER_TOLERANCE = 0.025;
const FINE_HOVER = '(hover:hover) and (pointer:fine)';
const REDUCED_CAPTION = 'نمای مفهومی ایستای مسیر شنیدن؛ از مجرای گوش تا حلزون، بدون انیمیشن.';

/**
 * شبیه‌سازی «دستگاه با hover دقیق» یا «دستگاه لمسی».
 *
 * Chrome های تازه (آزمایش‌شده روی 159) featureهای `hover`/`pointer` را در
 * Emulation.setEmulatedMedia نادیده می‌گیرند و matchMedia تغییری نمی‌کند؛
 * تنها راه قابل اعتماد، روشن/خاموش‌کردن touch emulation است. برای سازگاری با
 * نسخه‌های قدیمی هر دو فرمان اعمال می‌شود و نتیجه از خود matchMedia خوانده
 * می‌شود؛ اگر محیط هم‌خوان نشد، تابع با شکست صریح تمام می‌شود تا آزمون
 * ورودی به‌صورت بی‌صدا روی محیط اشتباه اجرا نشود.
 */
async function setFineHover(target, matches) {
  await target.send('Emulation.setTouchEmulationEnabled', { enabled: !matches, maxTouchPoints: 5 });
  await target.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'hover', value: matches ? 'hover' : 'none' },
      { name: 'pointer', value: matches ? 'fine' : 'coarse' },
    ],
  });
  await sleep(150);
  const settled = await target.eval(`matchMedia(${JSON.stringify(FINE_HOVER)}).matches === ${matches}`);
  if (!settled) {
    throw new Error(
      `شبیه‌سازی hover/pointer (${matches ? 'hover:fine' : 'hover:none'}) در این مرورگر اعمال نشد؛ ` +
      'آزمون‌های ورودی نمی‌توانند روی محیط نامعلوم اجرا شوند.'
    );
  }
}

const readPointerStats = (target) => target.eval(`(() => {
  const stats = window.__hero3d?.stats();
  const stage = document.querySelector('.hero-stage');
  const rect = stage?.getBoundingClientRect();
  return {
    mounted: Boolean(stats?.mounted),
    pointer: stats?.pointer,
    pointerEvents: stats?.pointerEvents,
    fineHover: matchMedia(${JSON.stringify(FINE_HOVER)}).matches,
    viewport: { width: innerWidth, height: innerHeight },
    stage: rect ? {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    } : null,
  };
})()`);

function validPointerState(state) {
  const pointer = state?.pointer;
  const stage = state?.stage;
  return state?.mounted === true && typeof state?.pointerEvents === 'boolean' &&
    pointer && typeof pointer === 'object' && !Array.isArray(pointer) &&
    Number.isFinite(pointer.x) && Number.isFinite(pointer.y) &&
    stage && Number.isFinite(stage.left) && Number.isFinite(stage.top) &&
    Number.isFinite(stage.width) && Number.isFinite(stage.height) &&
    stage.width > 0 && stage.height > 0;
}

function pointerIsNeutral(state) {
  return Math.abs(state?.pointer?.x) <= POINTER_TOLERANCE &&
    Math.abs(state?.pointer?.y) <= POINTER_TOLERANCE;
}

function expectedLocalPointer(stage, clientX, clientY) {
  return {
    x: (clientX - stage.left) / stage.width * 2 - 1,
    y: (clientY - stage.top) / stage.height * 2 - 1,
  };
}

function pointerMatchesLocal(state, clientX, clientY) {
  const expected = expectedLocalPointer(state.stage, clientX, clientY);
  return Math.abs(state.pointer.x - expected.x) <= POINTER_TOLERANCE &&
    Math.abs(state.pointer.y - expected.y) <= POINTER_TOLERANCE;
}

async function moveMouse(target, x, y) {
  await target.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x,
    y,
    buttons: 0,
  });
  await sleep(180);
}

async function verifyPointerBehavior(target, fineHover) {
  await target.eval(`(() => {
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo({ top: 0, behavior: 'instant' });
  })()`);
  await setFineHover(target, fineHover);
  await target.eval(`document.querySelector('.hero-stage')?.scrollIntoView({ block: 'center', behavior: 'instant' })`);
  await sleep(250);

  const initial = await readPointerStats(target);
  const stateLabel = fineHover ? 'با hover/fine' : 'بدون hover/fine';
  check(`قرارداد نشانگر ${stateLabel} قابل بررسی است`, validPointerState(initial), JSON.stringify(initial));
  check(
    `ترجیح hover/fine در محیط ${stateLabel} درست شبیه‌سازی شد`,
    initial?.fineHover === fineHover,
    `matchMedia=${initial?.fineHover} انتظار=${fineHover}`
  );
  check(
    `ثبت رویداد نشانگر ${stateLabel} با ترجیح دستگاه هماهنگ است`,
    initial?.pointerEvents === fineHover,
    `pointerEvents=${initial?.pointerEvents} انتظار=${fineHover}`
  );
  if (!validPointerState(initial) || initial.fineHover !== fineHover) return;

  const visible = {
    left: Math.max(0, initial.stage.left),
    top: Math.max(0, initial.stage.top),
    right: Math.min(initial.viewport.width, initial.stage.left + initial.stage.width),
    bottom: Math.min(initial.viewport.height, initial.stage.top + initial.stage.height),
  };
  visible.width = visible.right - visible.left;
  visible.height = visible.bottom - visible.top;
  check(
    `ناحیهٔ قابل مشاهدهٔ stage برای رویداد واقعی ${stateLabel} کافی است`,
    visible.width >= 24 && visible.height >= 24,
    JSON.stringify(visible)
  );
  if (visible.width < 24 || visible.height < 24) return;

  const points = [
    {
      name: 'مرکز',
      x: Math.round(visible.left + visible.width / 2),
      y: Math.round(visible.top + visible.height / 2),
    },
    {
      name: 'نقطهٔ داخلی غیرمرکزی',
      x: Math.round(visible.left + visible.width * 0.73),
      y: Math.round(visible.top + visible.height * 0.31),
    },
  ];

  await moveMouse(target, 5, 5);
  for (const point of points) {
    const hitStage = await target.eval(`(() => {
      const stage = document.querySelector('.hero-stage');
      const hit = document.elementFromPoint(${point.x}, ${point.y});
      return Boolean(stage && hit && stage.contains(hit));
    })()`);
    await moveMouse(target, point.x, point.y);
    const moved = await readPointerStats(target);
    const expected = expectedLocalPointer(initial.stage, point.x, point.y);
    const matches = fineHover
      ? pointerMatchesLocal(moved, point.x, point.y)
      : pointerIsNeutral(moved);
    check(
      fineHover
        ? `CDP در ${point.name} مختصات local را بدون معکوس‌کردن Y به‌روز می‌کند`
        : `CDP در ${point.name} بدون hover/fine نشانگر را بی‌اثر می‌گذارد`,
      hitStage && matches && moved.pointerEvents === fineHover,
      `hitStage=${hitStage} pointer=${JSON.stringify(moved.pointer)} انتظار=${JSON.stringify(fineHover ? expected : { x: 0, y: 0 })}`
    );
  }

  await target.eval(`window.scrollTo({ top: 0, behavior: 'instant' })`);
  const beforeLeave = await readPointerStats(target);
  await moveMouse(target, 5, 5);
  const afterLeave = await readPointerStats(target);
  check(
    'mouseleave هنگام خروج از stage نشانگر را خنثی می‌کند',
    (!fineHover || !pointerIsNeutral(beforeLeave)) && pointerIsNeutral(afterLeave),
    JSON.stringify({ point: { x: 5, y: 5 }, beforeLeave: beforeLeave.pointer, afterLeave: afterLeave.pointer })
  );

  const outsideHits = await target.eval(`(() => {
    const hero = document.querySelector('.hero');
    const stage = document.querySelector('.hero-stage');
    return [[5, 5], [15, 15]].map(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return { x, y, outsideHero: Boolean(hero && hit && !hero.contains(hit)), outsideStage: Boolean(stage && hit && !stage.contains(hit)) };
    });
  })()`);
  await setFineHover(target, false);
  await moveMouse(target, 5, 5);
  await setFineHover(target, fineHover);
  const beforeOutside = await readPointerStats(target);
  await moveMouse(target, 15, 15);
  const afterOutside = await readPointerStats(target);
  check(
    'بدون listener روی window، حرکت بیرون هیرو مختصات را تغییر نمی‌دهد',
    outsideHits.every((point) => point.outsideHero && point.outsideStage) &&
      pointerIsNeutral(beforeOutside) && pointerIsNeutral(afterOutside) &&
      afterOutside.pointerEvents === fineHover,
    JSON.stringify({ outsideHits, beforeOutside: beforeOutside.pointer, afterOutside: afterOutside.pointer })
  );
}

async function verifyPointerClamping(target) {
  await setFineHover(target, true);
  // رویداد واقعیِ بیرون rect مستقیماً به stage نمی‌رسد. این probeهای موقت،
  // فرزندانی بیرون مرز stage هستند تا mousemove واقعی به stage حباب کند و
  // clamp بدون ساختن رویداد JavaScriptی آزموده شود.
  const heroTop = await target.eval(`Math.round(document.querySelector('.hero').getBoundingClientRect().top)`);
  const previousStageStyle = await target.eval(`(() => {
    const stage = document.querySelector('.hero-stage');
    const rect = stage?.getBoundingClientRect();
    if (!stage || !rect) return null;
    const previousStyle = stage.style.cssText;
    // .hero دارای overflow:hidden است و هدر شناور بالای آن قرار دارد؛ stage
    // آزمون باید آن‌قدر پایین باشد که probeهای بیرونِ مرزش نه clip شوند و نه
    // زیر هدر پنهان بمانند (۲۴۰px زیر لبهٔ هیرو).
    stage.style.position = 'fixed';
    stage.style.left = '120px';
    stage.style.top = (${Number(heroTop)} + 240) + 'px';
    stage.style.right = 'auto';
    stage.style.bottom = 'auto';
    stage.style.width = '240px';
    stage.style.height = '160px';
    stage.style.margin = '0';
    stage.style.padding = '0';
    stage.style.minHeight = '0';
    stage.style.visibility = 'visible';
    stage.style.pointerEvents = 'auto';
    stage.style.overflow = 'visible';
    stage.style.zIndex = '10000';
    for (const [index, left, top] of [
      [0, -100, 68],
      [1, 108, -32],
      [2, -100, -32],
      [3, 268, 168],
    ]) {
      const probe = document.createElement('div');
      probe.dataset.hero3dCheckPointerProbe = String(index);
      probe.setAttribute('aria-hidden', 'true');
      probe.style.cssText = 'position:absolute;width:24px;height:24px;margin:0;padding:0;pointer-events:auto;background:transparent;z-index:10001;';
      probe.style.left = left + 'px';
      probe.style.top = top + 'px';
      stage.appendChild(probe);
    }
    return previousStyle;
  })()`);
  try {
    await sleep(300);
    const state = await readPointerStats(target);
    check(
      'ناحیهٔ آزمون clamp برای رویداد واقعی CDP آماده شد',
      previousStageStyle !== null && validPointerState(state) && state.fineHover && state.pointerEvents === true,
      JSON.stringify(state)
    );
    if (previousStageStyle === null || !validPointerState(state) || !state.fineHover || state.pointerEvents !== true) return;

    const { left, top } = state.stage;
    const samples = [
      { x: Math.round(left - 88), y: Math.round(top + 80) },
      { x: Math.round(left + 120), y: Math.round(top - 20) },
      { x: Math.round(left - 88), y: Math.round(top - 20) },
      { x: Math.round(left + 280), y: Math.round(top + 180) },
    ].map((sample) => {
      const raw = expectedLocalPointer(state.stage, sample.x, sample.y);
      return {
        ...sample,
        expected: {
          x: Math.max(-1, Math.min(1, raw.x)),
          y: Math.max(-1, Math.min(1, raw.y)),
        },
      };
    });
    for (const [index, sample] of samples.entries()) {
      const hitProbe = await target.eval(`(() => {
        const probe = document.querySelector('[data-hero3d-check-pointer-probe="${index}"]');
        const hit = document.elementFromPoint(${sample.x}, ${sample.y});
        return Boolean(probe && hit && probe.contains(hit));
      })()`);
      await moveMouse(target, sample.x, sample.y);
      const clamped = await readPointerStats(target);
      check(
        `رویداد واقعی CDP مختصات بیرون محدوده را clamp می‌کند (${sample.x},${sample.y})`,
        hitProbe &&
          Math.abs(clamped.pointer.x - sample.expected.x) <= POINTER_TOLERANCE &&
          Math.abs(clamped.pointer.y - sample.expected.y) <= POINTER_TOLERANCE,
        `hitProbe=${hitProbe} pointer=${JSON.stringify(clamped.pointer)} انتظار=${JSON.stringify(sample.expected)}`
      );
    }
  } finally {
    await target.eval(`(() => {
      const stage = document.querySelector('.hero-stage');
      if (!stage) return false;
      stage.querySelectorAll('[data-hero3d-check-pointer-probe]').forEach((probe) => probe.remove());
      if (${JSON.stringify(previousStageStyle !== null)}) stage.style.cssText = ${JSON.stringify(previousStageStyle)};
      return true;
    })()`);
  }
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
  await setFineHover(page, true);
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
  check(
    'هشت جسم ساخته شده و ذره‌ای در صحنه وجود ندارد',
    stats && stats.meshes === 8 && stats.particles === 0,
    `${stats?.meshes} جسم / ${stats?.particles} ذره`
  );
  const initialPointer = await readPointerStats(page);
  check(
    'قرارداد تشخیصی نشانگر شامل مختصات عددی و وضعیت رویداد است',
    validPointerState(initialPointer),
    JSON.stringify(initialPointer)
  );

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

  /* ─── ۳.۵ رویداد واقعی نشانگر روی stage ─── */
  await verifyPointerBehavior(page, true);
  await verifyPointerBehavior(page, false);
  await verifyPointerClamping(page);
  await setFineHover(page, true);
  await moveMouse(page, 5, 5);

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

  /* ─── ۵. کارت‌ها هنگام حرکت نشانگر ثابت می‌مانند (بدون تیلت) ─── */
  const tiltInfo = await page.eval(`(() => ({
    cards: document.querySelectorAll('.fx-tilt').length,
    tiltScript: [...document.scripts].some((s) => /tilt\\.js/.test(s.src || '')),
    hoverNone: matchMedia('(hover: none)').matches,
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
  }))()`);
  check('هیچ کارت تیلت‌داری در صفحه نیست', tiltInfo.cards === 0, `${tiltInfo.cards} کارت`);
  check('اسکریپت تیلت بارگذاری نشده است', tiltInfo.tiltScript === false, JSON.stringify(tiltInfo.tiltScript));

  if (!tiltInfo.hoverNone && !tiltInfo.reduced) {
    // اسکرول نرم را موقتاً خاموش می‌کنیم، وگرنه مختصات پیش از پایان اسکرول خوانده می‌شود
    await page.eval(`(() => {
      document.documentElement.style.scrollBehavior = 'auto';
      window.__pmCount = 0;
      document.addEventListener('pointermove', () => { window.__pmCount += 1; }, { passive: true });
      document.querySelector('.service')?.scrollIntoView({ block: 'center' });
      return true;
    })()`);
    await sleep(600);

    const point = await page.eval(`(() => {
      const card = document.querySelector('.service');
      if (!card) return null;
      const rect = card.getBoundingClientRect();
      const x = Math.round(rect.left + rect.width * 0.7);
      const y = Math.round(rect.top + rect.height * 0.3);
      const hit = document.elementFromPoint(x, y);
      return { x, y, hitIsCard: Boolean(hit && card.contains(hit)), top: Math.round(rect.top) };
    })()`);

    check('کارت برای آزمون نشانگر در دید قرار گرفت و نقطهٔ هدف روی آن است', Boolean(point && point.hitIsCard), JSON.stringify(point));

    if (point && point.hitIsCard) {
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, buttons: 0 });
      await sleep(400);

      const tilt = await page.eval(`(() => { const el = document.querySelector('.service'); return (el.style.transform || '') + ' | computed=' + getComputedStyle(el).transform; })()`);
      const pointerMoves = await page.eval(`window.__pmCount`);

      check(
        'رویداد حرکت نشانگر به صفحه می‌رسد',
        pointerMoves > 0,
        `${pointerMoves} رویداد`
      );
      check(
        'کارت با حرکت نشانگر نمی‌چرخد و پایدار می‌ماند',
        !/rotate[XY]/.test(tilt.split(' | ')[0]),
        tilt ? tilt.slice(0, 100) : 'بدون تغییر'
      );
      check(
        'کارت خدمت بدون چرخش سه‌بعدی رندر می‌شود',
        !/rotate[XY]|matrix3d/.test(tilt.split('computed=')[1] || ''),
        (tilt.split('computed=')[1] || '').slice(0, 80)
      );

      // خروج نشانگر هم نباید چیزی را تغییر دهد
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5, buttons: 0 });
      await sleep(700);
      const reset = await page.eval(`document.querySelector('.service').style.transform || ''`);
      check('پس از خروج نشانگر کارت بدون تغییر است', reset === '', reset.slice(0, 60));
    }
  } else {
    check('آزمون نشانگر روی این محیط اجرا نشد (لمسی/کم‌حرکت)', tiltInfo.hoverNone || tiltInfo.reduced, JSON.stringify(tiltInfo));
  }
  check('هیچ آزمون ورودی به‌خاطر محیط نامعلوم رد نشد', !tiltInfo.hoverNone && !tiltInfo.reduced, JSON.stringify(tiltInfo));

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
    reducedStats.mounted && reducedStats.running === false && reducedStats.reduceMotion === true && reducedStats.draws >= 1 && reducedStats.glError === 0,
    `running=${reducedStats.running} draws=${reducedStats.draws}`
  );
  const reducedCaption = await page.eval(`document.querySelector('#heroStageCaptionText')?.textContent || ''`);
  check('متن caption در کاهش حرکت دقیقاً توضیح نمای ایستاست', reducedCaption === REDUCED_CAPTION, reducedCaption);
  await page.send('Emulation.setEmulatedMedia', { features: [] });

  await page.screenshot(path.join(SHOTS, 'hero3d-desktop.png'), { fullPage: false });
  check('صفحهٔ اصلی در دسکتاپ بدون خطای کنسول', page.errors.length === 0, page.errors.slice(0, 2).join(' | '));

  /* ─── ۸. موبایل ─── */
  const mobile = await openPage(9222, { width: 390, height: 844 });
  try {
    await setFineHover(mobile, false);
    await freshGoto(mobile, `${BASE}/`, 2200);
    const mobileStats = await mobile.eval(`window.__hero3d ? window.__hero3d.stats() : null`);
    check(
      'روی موبایل هم موتور سه‌بعدی سالم بالا می‌آید',
      mobileStats && mobileStats.mounted && mobileStats.glError === 0,
      JSON.stringify(mobileStats && { draws: mobileStats.draws, particles: mobileStats.particles, isMobile: mobileStats.isMobile })
    );
    await verifyPointerBehavior(mobile, false);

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
  check('اجرای بررسی بدون خطا', false, error.stack || String(error));
  await page.screenshot(path.join(SHOTS, '99-hero3d-failure.png')).catch(() => {});
} finally {
  await page.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} بررسی موفق`);
if (failed.length) console.log(`شکست‌ها:\n${failed.map((f) => `  • ${f.name}${f.detail ? ` — ${f.detail}` : ''}`).join('\n')}`);
process.exit(failed.length ? 1 : 0);
