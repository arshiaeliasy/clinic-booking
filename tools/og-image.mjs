/**
 * ساخت تصویر پیش‌نمایش شبکه‌های اجتماعی (og:image) — ۱۲۰۰×۶۳۰
 *
 *   node tools/og-image.mjs
 *
 * اطلاعات از دیتابیس خوانده می‌شود و با Chrome headless (پورت ۹۲۲۲) رندر می‌شود
 * تا متن فارسی با اتصال درست حروف و نیم‌فاصله نمایش داده شود.
 * پالت تصویر همان پالت «مرکب و کاغذ» سایت است (یک اکسنت فیروزه‌ای، بدون گرادیان چندرنگ).
 */
import fs from 'node:fs';
import path from 'node:path';
import { openDB, getSetting, closeDB } from '../server/db.js';
import { openPage } from './cdp.mjs';

const WIDTH = 1200;
const HEIGHT = 630;
const OUT = path.resolve('public', 'og-image.png');

function fontDataUrl(file) {
  const buf = fs.readFileSync(path.join('public', 'fonts', 'estedad', file));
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
  @font-face {
    font-family: Estedad;
    font-weight: 100 900;
    src: url(${fontDataUrl('estedad-variable.woff2')}) format('woff2');
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden;
    font-family: Estedad, Tahoma, sans-serif;
    background: radial-gradient(760px 460px at 90% -10%, rgba(62, 201, 176, 0.16), transparent 65%), #0b0d10;
    color: #e9ecf1; padding: 62px 72px; display: flex; flex-direction: column;
    border: 1px solid #21262f;
  }
  .top { display: flex; align-items: center; gap: 22px; }
  .mark {
    width: 86px; height: 86px; border-radius: 22px; flex: none;
    background: #3ec9b0;
    display: grid; place-items: center;
  }
  .mark svg { width: 44px; height: 44px; }
  h1 { font-size: 58px; line-height: 1.3; font-weight: 700; }
  .spec { font-size: 29px; color: #3ec9b0; font-weight: 600; margin-top: 6px; }
  .lead { font-size: 25px; line-height: 1.8; color: #a7b0bd; margin-top: 28px; max-width: 940px; font-weight: 400; text-wrap: balance; }
  .spacer { flex: 1; }
  .bottom { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .chip {
    display: inline-flex; align-items: center; gap: 9px;
    padding: 13px 24px; border-radius: 999px; font-size: 22px; font-weight: 500;
    border: 1px solid #2a303a; background: #14171d; color: #e9ecf1;
  }
  .chip.primary { background: #f3f1ea; color: #0b0d10; border-color: transparent; font-weight: 700; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: #3ec9b0; }
</style>
</head>
<body>
  <div class="top">
    <span class="mark">
      <svg viewBox="0 0 24 24" fill="none" stroke="#0b0d10" stroke-width="2.6" stroke-linecap="round">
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
