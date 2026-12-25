/**
 * صفحه‌های سادهٔ HTML که از لینک‌های داخل پیامک باز می‌شوند:
 * تأیید حضور، لغو نوبت، گرفتن نوبت آزادشده از لیست انتظار و فرم پیش از ویزیت.
 *
 * این صفحه‌ها بدون جاوااسکریپت هم کار می‌کنند و برای موبایل سبک ساخته شده‌اند.
 */
import { escapeAttr } from './seo-schema.js';
import { getSetting } from '../db.js';

function shell({ title, emoji, heading, body, tone = 'brand' }) {
  const clinic = getSetting('clinic');
  const toneColor = { brand: 'var(--brand-2)', success: 'var(--success)', warn: 'var(--warn)', danger: 'var(--danger)' }[tone];
  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="robots" content="noindex, nofollow" />
    <title>${escapeAttr(title)}</title>
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/css/base.css" />
    <style>
      body { display: grid; place-items: center; min-height: 100vh; padding: 22px; }
      .card {
        max-width: 460px; width: 100%; padding: 26px 24px; border-radius: 20px;
        background: var(--card-bg); border: 1px solid var(--line); text-align: center;
        box-shadow: var(--shadow);
      }
      .emoji { font-size: 46px; line-height: 1; display: block; margin-bottom: 10px; }
      h1 { font-size: 20px; color: ${toneColor}; margin-bottom: 10px; }
      p { font-size: 14px; line-height: 2; color: var(--text-dim); }
      .box {
        margin-top: 16px; padding: 14px; border-radius: 14px; background: var(--tint-1);
        border: 1px solid var(--line); text-align: right; font-size: 13.5px;
      }
      .box b { color: var(--text); }
      .actions { display: grid; gap: 9px; margin-top: 18px; }
      .fine { margin-top: 16px; font-size: 11.5px; color: var(--muted); }
      form { margin: 0; }
    </style>
  </head>
  <body>
    <main class="card">
      <span class="emoji" aria-hidden="true">${emoji}</span>
      <h1>${escapeAttr(heading)}</h1>
      ${body}
      <p class="fine">مطب ${escapeAttr(clinic.doctorName)} — ${escapeAttr(clinic.specialty)}</p>
    </main>
  </body>
</html>`;
}

const row = (label, value) =>
  `<div class="box"><b>${escapeAttr(label)}:</b> ${escapeAttr(value)}</div>`;

/** صفحهٔ نتیجهٔ تأیید حضور */
export function confirmResultPage({ ok, appointment, message }) {
  if (!ok) {
    return shell({
      title: 'تأیید نوبت انجام نشد',
      emoji: '',
      heading: 'این لینک معتبر نیست',
      tone: 'warn',
      body: `<p>${escapeAttr(message || 'ممکن است لینک منقضی شده باشد یا نوبت تغییر کرده باشد.')}</p>
        <div class="actions"><a class="btn btn-primary btn-block" href="/#account">مشاهدهٔ نوبت‌های من</a></div>`,
    });
  }
  return shell({
    title: 'حضور شما تأیید شد',
    emoji: '',
    heading: 'حضور شما تأیید شد',
    tone: 'success',
    body: `<p>ممنون! نوبت شما نهایی است. لطفاً در ساعت مقرر در مطب حاضر باشید.</p>
      ${row('بیمار', appointment.patient)}
      ${row('روز', appointment.jalali)}
      ${row('ساعت', appointment.time)}
      ${row('کد رزرو', appointment.trackingCode)}
      <div class="actions">
        <a class="btn btn-primary btn-block" href="/#account">مشاهدهٔ نوبت‌های من</a>
        <a class="btn btn-block" href="/tamas">آدرس و مسیریابی مطب</a>
      </div>`,
  });
}

/** صفحهٔ خواندنی تأیید حضور؛ تغییر وضعیت فقط با ارسال صریح فرم انجام می‌شود. */
export function confirmAskPage({ appointment, token, code }) {
  return shell({
    title: 'تأیید حضور در نوبت',
    emoji: '',
    heading: 'حضور خود را تأیید می‌کنید؟',
    body: `<p>با تأیید حضور، نوبت شما نهایی می‌شود. لطفاً در ساعت مقرر در مطب حاضر باشید.</p>
      ${row('بیمار', appointment.patient)}
      ${row('روز', appointment.jalali)}
      ${row('ساعت', appointment.time)}
      ${row('کد رزرو', appointment.trackingCode)}
      <form method="POST" action="/api/appointments/${escapeAttr(code)}/confirm-form" class="actions">
        <input type="hidden" name="t" value="${escapeAttr(token)}" />
        <button class="btn btn-primary btn-block" type="submit">بله، حضور من را تأیید کن</button>
      </form>`,
  });
}

/** صفحهٔ پرسش «لغو می‌کنید؟» — لغو فقط با دکمه انجام می‌شود */
export function cancelAskPage({ appointment, token, code }) {
  return shell({
    title: 'لغو نوبت',
    emoji: '',
    heading: 'نوبت خود را لغو می‌کنید؟',
    tone: 'warn',
    body: `<p>اگر لغو کنید، این ساعت به بیمار دیگری داده می‌شود.</p>
      ${row('بیمار', appointment.patient)}
      ${row('روز', appointment.jalali)}
      ${row('ساعت', appointment.time)}
      <form method="POST" action="/api/appointments/${escapeAttr(code)}/cancel-form" class="actions">
        <input type="hidden" name="t" value="${escapeAttr(token)}" />
        <button class="btn btn-danger btn-block" type="submit">بله، نوبت را لغو کن</button>
      </form>
      <div class="actions">
        <a class="btn btn-block" href="/#account">نه، نوبت را نگه دار</a>
      </div>`,
  });
}

/** صفحهٔ نتیجهٔ لغو یا جابه‌جایی */
export function actionResultPage({ emoji = 'ℹ', heading, message, tone = 'brand', links = [] }) {
  return shell({
    title: heading,
    emoji,
    heading,
    tone,
    body: `<p>${escapeAttr(message)}</p>
      <div class="actions">
        ${links
          .map((l) => `<a class="btn ${l.primary ? 'btn-primary' : ''} btn-block" href="${escapeAttr(l.href)}">${escapeAttr(l.label)}</a>`)
          .join('')}
      </div>`,
  });
}

/** فرم پیش از ویزیت — بیمار پیش از مراجعه شرح حال را می‌فرستد */
export function intakeFormPage({ appointment, token, saved = null }) {
  const v = (key) => escapeAttr(saved?.[key] || '');
  return shell({
    title: 'فرم پیش از ویزیت',
    emoji: '',
    heading: 'فرم پیش از ویزیت',
    body: `<p>اگر این فرم را پر کنید، پزشک پیش از ویزیت اطلاعات شما را می‌بیند و وقت ویزیت کوتاه‌تر می‌شود.</p>
      ${row('بیمار', appointment.patient)}
      ${row('روز و ساعت', `${appointment.jalali} — ${appointment.time}`)}
      <form method="POST" action="/api/appointments/${escapeAttr(appointment.trackingCode)}/intake-form" class="actions" style="text-align:right">
        <input type="hidden" name="t" value="${escapeAttr(token)}" />
        <label style="font-size:12.5px;color:var(--text-dim)">مشکل اصلی شما چیست؟</label>
        <textarea class="textarea" name="complaint" rows="2" maxlength="300" required>${v('complaint')}</textarea>
        <label style="font-size:12.5px;color:var(--text-dim)">از چه زمانی شروع شده؟</label>
        <input class="input" name="duration" maxlength="60" placeholder="مثلاً از دو هفته پیش" value="${v('duration')}" />
        <label style="font-size:12.5px;color:var(--text-dim)">داروهایی که مصرف می‌کنید</label>
        <input class="input" name="meds" maxlength="300" placeholder="نام داروها (در صورت وجود)" value="${v('meds')}" />
        <label style="font-size:12.5px;color:var(--text-dim)">حساسیت دارویی یا غذایی</label>
        <input class="input" name="allergies" maxlength="200" placeholder="در صورت وجود بنویسید" value="${v('allergies')}" />
        <label style="font-size:12.5px;color:var(--text-dim)">سابقهٔ بیماری‌های مهم یا جراحی قبلی</label>
        <textarea class="textarea" name="history" rows="2" maxlength="400">${v('history')}</textarea>
        <label class="check" style="font-size:12.5px"><input type="checkbox" name="smoker" ${saved?.smoker === 'بله' ? 'checked' : ''} /> سیگار یا قلیان مصرف می‌کنم</label>
        <button class="btn btn-primary btn-block" type="submit">ثبت فرم</button>
      </form>
      <p class="fine">این اطلاعات فقط برای پزشک مطب ذخیره می‌شود و جایگزین معاینه نیست.</p>`,
  });
}

export function waitlistResultPage({ ok, appointment, message }) {
  if (!ok) {
    return actionResultPage({
  emoji: '',
      heading: 'این نوبت در دسترس نیست',
      tone: 'warn',
      message: message || 'ممکن است این ساعت به بیمار دیگری داده شده باشد.',
      links: [{ label: 'مشاهدهٔ نوبت‌های آزاد', href: '/#booking', primary: true }],
    });
  }
  return shell({
    title: 'نوبت برای شما ثبت شد',
    emoji: '',
    heading: 'نوبت آزادشده برای شما ثبت شد',
    tone: 'success',
    body: `<p>این نوبت از لیست انتظار به نام شما ثبت شد.</p>
      ${row('بیمار', appointment.patient)}
      ${row('روز', appointment.jalali)}
      ${row('ساعت', appointment.time)}
      ${row('کد رزرو', appointment.trackingCode)}
      <div class="actions">
        <a class="btn btn-primary btn-block" href="/#account">مشاهدهٔ نوبت‌های من</a>
        <a class="btn btn-block" href="/tamas">آدرس و مسیریابی مطب</a>
      </div>`,
  });
}

/** پیش‌نمایش پیشنهاد لیست انتظار؛ رزرو واقعی فقط با POST انجام می‌شود. */
export function waitlistAskPage({ appointment, token }) {
  return shell({
    title: 'پذیرفتن نوبت آزادشده',
    emoji: '',
    heading: 'این نوبت آزادشده را می‌پذیرید؟',
    body: `<p>برای ثبت قطعی نوبت به نام خود، دکمهٔ پذیرفتن را بزنید. باز کردن این صفحه به‌تنهایی نوبتی رزرو نمی‌کند.</p>
      ${row('بیمار', appointment.patient)}
      ${row('روز', appointment.jalali)}
      ${row('ساعت', appointment.time)}
      <form method="POST" action="/api/waitlist/claim-form" class="actions">
        <input type="hidden" name="t" value="${escapeAttr(token)}" />
        <button class="btn btn-primary btn-block" type="submit">بله، این نوبت را برای من ثبت کن</button>
      </form>
      <div class="actions"><a class="btn btn-block" href="/#booking">مشاهدهٔ نوبت‌های دیگر</a></div>`,
  });
}
