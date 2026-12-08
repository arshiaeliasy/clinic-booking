/**
 * صفحهٔ وضعیت سرویس (‎/status) — برای بررسی سریع سلامت سیستم و پایش بیرونی.
 * هیچ دادهٔ بیمارستانی نمایش داده نمی‌شود و صفحه با noindex سرو می‌شود.
 */
import fs from 'node:fs';
import { config } from '../config.js';
import { getSetting } from '../db.js';
import { headTags } from './seo-schema.js';
import { defaultOgImage } from './seo.js';
import { backupStats } from './backup.js';
import { uploadStats } from './uploads.js';
import { errorLogSize, recentErrors } from './monitor.js';
import { smsSettings } from './sms.js';
import { listenerCount } from './events.js';

const fmtDuration = (seconds) => {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return [d ? `${d} روز` : '', h ? `${h} ساعت` : '', `${m} دقیقه`].filter(Boolean).join(' و ');
};

export function renderStatusPage(req, { includeErrors = false } = {}) {
  const clinic = getSetting('clinic');
  const origin = `http://${req?.headers?.host || 'localhost'}`;
  const backups = backupStats();
  const uploads = uploadStats();
  const sms = smsSettings();
  // جزئیات خطا فقط برای مدیر واردشده نمایش داده می‌شود (ضد افشای اطلاعات داخلی)
  const errors = includeErrors ? recentErrors(8) : [];
  const dbSize = (() => {
    try {
      return fs.statSync(config.dbPath).size;
    } catch {
      return 0;
    }
  })();

  const head = headTags({
    title: `وضعیت سرویس | مطب ${clinic.doctorName}`,
    description: 'صفحهٔ بررسی سلامت سرویس نوبت‌دهی مطب',
    canonical: `${origin}/status`,
    robots: 'noindex, nofollow',
    image: defaultOgImage(origin, getSetting('seo')),
    preload: false,
    jsonLd: [],
  });

  const ok = true;
  const row = (label, value, tone = '') =>
    `<div class="mini-row"><span>${label}</span><b style="${tone ? `color:${tone}` : ''}">${value}</b></div>`;

  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
${head}
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/css/base.css" />
    <style>
      body { padding: 26px 18px; }
      .wrap { max-width: 720px; margin: 0 auto; display: grid; gap: 16px; }
      .badge-ok { color: var(--success); font-weight: 700; }
    </style>
  </head>
  <body>
    <main class="wrap">
      <div class="card card-pad">
        <div class="card-head">
          <div class="card-title">🩺 وضعیت سرویس نوبت‌دهی</div>
          <span class="badge ${ok ? 'badge-done' : 'badge-no_show'}">${ok ? 'در حال کار' : 'مشکل'}</span>
        </div>
        ${row('زمان کارکرد (این اجرا)', fmtDuration(process.uptime()))}
        ${row('نسخهٔ Node.js', process.version)}
        ${row('حافظهٔ مصرفی', `${Math.round(process.memoryUsage().rss / 1024 / 1024)} مگابایت`)}
        ${row('حجم دیتابیس', `${Math.round(dbSize / 1024)} کیلوبایت`)}
        ${row('آخرین بکاپ', backups.latest ? new Date(backups.latest.createdAt).toLocaleString('fa-IR') : '—')}
        ${row('تعداد بکاپ‌ها', backups.count)}
        ${row('فایل‌های پیوست', `${uploads.count} فایل (${Math.round(uploads.size / 1024)} کیلوبایت)`)}
        ${row('پیامک', sms.enabled ? `فعال — ${sms.provider}` : 'حالت آزمایشی (فقط ثبت در تاریخچه)')}
        ${row('اعلان زندهٔ پنل', `${listenerCount()} اتصال فعال`)}
        ${row('حجم فایل خطا', `${Math.round(errorLogSize() / 1024)} کیلوبایت`)}
      </div>

      <div class="card card-pad">
        <div class="card-title">آخرین خطاها (${errors.length})</div>
        <div style="margin-top:10px">
          ${
            !includeErrors
              ? '<p class="text-xs muted">برای دیدن جزئیات خطاها باید با حساب مدیر وارد شوید.</p>'
              : errors.length
                ? errors
                    .map(
                      (e) =>
                        `<div class="review-row" style="margin:0 0 8px"><div class="cell-strong" style="font-size:12.5px">${String(
                          e.message || ''
                        ).replace(/[<>&]/g, '')}</div><div class="text-xs muted">${String(e.at || '')} ${
                          e.path ? `• ${String(e.path).replace(/[<>&]/g, '')}` : ''
                        }</div></div>`
                    )
                    .join('')
                : '<p class="text-xs muted">خطایی ثبت نشده است.</p>'
          }
        </div>
      </div>

      <div class="card card-pad">
        <div class="card-title">بررسی سلامت برای پایشگر</div>
        <p class="field-hint">
          برای سرویس‌های پایش (UptimeRobot و مشابه) از <code dir="ltr">/api/health</code> استفاده کنید که
          پاسخ JSON و کد ۲۰۰ می‌دهد.
        </p>
        <div class="row gap-8" style="margin-top:10px">
          <a class="btn btn-sm" href="/api/health" target="_blank" rel="noopener">/api/health</a>
          <a class="btn btn-sm" href="/">صفحهٔ اصلی</a>
        </div>
      </div>
    </main>
  </body>
</html>`;
}
