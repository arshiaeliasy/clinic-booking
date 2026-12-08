/**
 * ساخت تصویر پیش‌نمایش شبکه‌های اجتماعی (og:image) — ۱۲۰۰×۶۳۰
 *
 *   node tools/og-image.mjs
 *
 * اطلاعات از دیتابیس خوانده می‌شود و با Chrome headless (پورت ۹۲۲۲) رندر می‌شود
 * تا متن فارسی با اتصال درست حروف و نیم‌فاصله نمایش داده شود.
 */
import fs from 'node:fs';
import path from 'node:path';
import { openDB, getSetting, closeDB } from '../server/db.js';
import { openPage, sleep } from './cdp.mjs';

const WIDTH = 1200;
const HEIGHT = 630;
const OUT = path.resolve('public', 'og-image.png');

function fontDataUrl(file) {
  const buf = fs.readFileSync(path.join('public', 'fonts', 'vazirmatn', file));
  return `data:font/woff2;base64,${buf.toString('base64')}`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}

openDB();
const clinic = getSetting('clinic');
const schedule = getSetting('schedule');
closeDB();

const pad = (n) => String(n).padStart(2, '0');
const fmt = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const hours = `${fmt(schedule.startMinute)} تا ${fmt(schedule.endMinute)}`;

const html = `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8" />
<style>
  @font-face { font-family: Vazirmatn; font-weight: 400; src: url(${fontDataUrl('vazirmatn-arabic-400-normal.woff2')}) format('woff2'); }
  @font-face { font-family: Vazirmatn; font-weight: 800; src: url(${fontDataUrl('vazirmatn-arabic-800-normal.woff2')}) format('woff2'); }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden;
    font-family: Vazirmatn, Tahoma, sans-serif;
    background: radial-gradient(900px 520px at 88% -6%, rgba(82,200,222,.20), transparent 62%),
                radial-gradient(760px 480px at 6% 8%, rgba(91,156,248,.24), transparent 64%),
                linear-gradient(180deg, #0e1a2e, #0a1220 55%);
    color: #dfe8f5; padding: 62px 68px; display: flex; flex-direction: column;
  }
  .top { display: flex; align-items: center; gap: 20px; }
  .mark {
    width: 84px; height: 84px; border-radius: 26px; flex: none;
    background: linear-gradient(135deg, #5b9cf8, #52c8de);
    display: grid; place-items: center; box-shadow: 0 18px 40px -18px rgba(91,156,248,.9);
  }
  .mark svg { width: 46px; height: 46px; }
  h1 { font-size: 62px; line-height: 1.25; font-weight: 800; letter-spacing: -0.5px; }
  .spec { font-size: 30px; color: #8fdcec; font-weight: 800; margin-top: 8px; }
  .lead { font-size: 25px; line-height: 1.75; color: #a8bad3; margin-top: 26px; max-width: 900px; }
  .spacer { flex: 1; }
  .bottom { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .chip {
    display: inline-flex; align-items: center; gap: 9px;
    padding: 13px 22px; border-radius: 999px; font-size: 23px; font-weight: 700;
    border: 1px solid rgba(150,180,220,.28); background: rgba(150,180,220,.08); color: #dfe8f5;
  }
  .chip.primary { background: linear-gradient(135deg,#5b9cf8,#52c8de); color: #05101f; border-color: transparent; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: #4fd0a4; }
</style>
</head>
<body>
  <div class="top">
    <span class="mark">
      <svg viewBox="0 0 24 24" fill="none" stroke="#05101f" stroke-width="2.6" stroke-linecap="round">
        <path d="M12 4v16M4 12h16" />
      </svg>
    </span>
    <div>
      <h1>مطب ${escapeHtml(clinic.doctorName)}</h1>
      <div class="spec">${escapeHtml(clinic.specialty)} — ${escapeHtml(clinic.city)}</div>
    </div>
  </div>

  <p class="lead">${escapeHtml(clinic.tagline)}</p>
  <div class="spacer"></div>

  <div class="bottom">
    <span class="chip primary">رزرو نوبت آنلاین</span>
    <span class="chip"><span class="dot"></span>${escapeHtml(hours)}</span>
    <span class="chip">${escapeHtml(clinic.address)}</span>
  </div>
</body>
</html>`;

const tmpFile = path.resolve('data', '.og-preview.html');
fs.mkdirSync(path.dirname(tmpFile), { recursive: true });
fs.writeFileSync(tmpFile, html, 'utf8');

const page = await openPage(9222, { width: WIDTH, height: HEIGHT });
try {
  await page.send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page.goto(`file:///${tmpFile.replace(/\\/g, '/')}`, { settle: 1200 });
  await page.screenshot(OUT);
  console.log(`OK og-image.png (${WIDTH}x${HEIGHT}) - ${fs.statSync(OUT).size} bytes`);
} finally {
  await page.close();
  fs.rmSync(tmpFile, { force: true });
}
