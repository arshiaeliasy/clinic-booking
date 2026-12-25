/**
 * ارسال پیامک — با چند سرویس‌دهندهٔ ایرانی و حالت «کنسول» برای تست.
 *
 * تنظیمات در جدول settings کلید «sms» ذخیره می‌شود (پنل مدیریت → پیامک).
 * وقتی sms.enabled=false باشد، پیام‌ها فقط در کنسول و فایل outbox
 * ثبت می‌شوند تا بدون هزینه و کلید API هم بتوانید همه‌چیز را آزمایش کنید.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getDB, getSetting, isoNow } from '../db.js';
import { normalizeDigits, cleanText, cleanMultiline } from './validate.js';

export function smsSettings() {
  return getSetting('sms');
}

/**
 * آزمون محلی صریح هرگز نباید با تنظیم فعالِ ذخیره‌شده در DB پیامک واقعی بفرستد.
 * NODE_ENV=production از این مسیر مستثناست؛ devCode نیز فقط در همان آزمون محلی
 * و با smsEnabled()===false نمایش داده می‌شود.
 */
function isLocalConsoleTest() {
  return !config.isProduction && config.exposeTestOtp && process.env.SMS_PROVIDER === 'console';
}

export function renderTemplate(template, vars = {}) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) => {
    const value = vars[key];
    return value === undefined || value === null ? '' : String(value);
  });
}

function writeOutbox(entry) {
  try {
    getDB()
      .prepare(
        `INSERT INTO sms_log (phone, text, purpose, provider, status, error, appointment_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.phone,
        entry.text,
        entry.purpose || '',
        entry.provider || '',
        entry.status || '',
        entry.error || '',
        entry.appointmentId ?? null,
        isoNow()
      );
  } catch {
    /* لاگ نباید جریان اصلی را بشکند */
  }

  try {
    const file = path.resolve(config.smsOutboxPath);
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      file,
      `${isoNow()} | ${entry.status} | ${entry.provider} | ${entry.phone} | ${entry.text.replace(/\n/g, ' / ')}\n`,
      'utf8'
    );
  } catch {
    /* noop */
  }
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text().catch(() => '');
  if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 160)}`);
  return text;
}

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

async function callProvider(cfg, to, text) {
  const key = String(cfg.apiKey || '').trim();
  const sender = String(cfg.sender || '').trim();

  switch (cfg.provider) {
    case 'kavenegar': {
      const url =
        `https://api.kavenegar.com/v1/${encodeURIComponent(key)}/sms/send.json` +
        `?receptor=${encodeURIComponent(to)}&sender=${encodeURIComponent(sender)}&message=${encodeURIComponent(text)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const body = await res.text();
      if (!res.ok) throw new Error(`کاوه‌نگار HTTP ${res.status}: ${body.slice(0, 120)}`);
      // کاوه‌نگار در پاسخ 200 ممکن است خطای منطقی برگرداند
      const json = parseJson(body);
      const status = json?.return?.status;
      if (status !== undefined && Number(status) !== 200) {
        throw new Error(`کاوه‌نگار ${status}: ${String(json.return?.message || '').slice(0, 140)}`);
      }
      return body.slice(0, 300);
    }

    case 'smsir': {
      const body = await postJson(
        'https://api.sms.ir/v1/send/bulk',
        { lineNumber: sender, messageText: text, mobiles: [to] },
        { 'x-api-key': key }
      );
      const json = parseJson(body);
      // در sms.ir فقط status === ۱ یعنی موفقیت؛ هر عدد دیگری (از جمله ۱۰ تا ۹۹) خطاست
      if (json && json.status !== undefined && Number(json.status) !== 1) {
        throw new Error(`sms.ir ${json.status}: ${String(json.message || body).slice(0, 140)}`);
      }
      return body.slice(0, 300);
    }

    case 'melipayamak': {
      const body = await postJson(`https://console.melipayamak.com/api/send/simple/${encodeURIComponent(key)}`, {
        from: sender,
        to,
        text,
      });
      const json = parseJson(body);
      // ملی‌پیامک ممکن است خطای منطقی را با کد HTTP 200 برگرداند
      if (json && json.RetStatus !== undefined && Number(json.RetStatus) !== 0) {
        throw new Error(`ملی‌پیامک ${json.RetStatus}: ${String(json.StrRetStatus || '').slice(0, 140)}`);
      }
      return body.slice(0, 300);
    }

    case 'webhook': {
      if (!/^https?:\/\//i.test(String(cfg.webhookUrl || ''))) throw new Error('آدرس webhook نامعتبر است');
      const body = await postJson(cfg.webhookUrl, { to, text, sender });
      return body.slice(0, 300);
    }

    default:
      throw new Error(`سرویس‌دهندهٔ ناشناخته: ${cfg.provider}`);
  }
}

/**
 * ارسال یک پیامک.
 * @returns {Promise<{ok:boolean, provider:string, dev?:boolean, error?:string}>}
 */
export async function sendSms({ to, text, purpose = 'general', appointmentId = null }) {
  const cfg = smsSettings();
  const phone = normalizeDigits(to);
  // خط‌های جدید قالب پیامک باید حفظ شوند (cleanText آن‌ها را به فاصله تبدیل می‌کرد)
  const message = cleanMultiline(text, 1500);

  if (!phone || phone.length < 10) {
    writeOutbox({ phone, text: message, purpose, provider: '-', status: 'invalid', error: 'شماره نامعتبر', appointmentId });
    return { ok: false, provider: '-', error: 'شمارهٔ گیرنده نامعتبر است.' };
  }

  // حالت تست: بدون کلید API، پیام فقط ثبت می‌شود
  const provider = cfg.enabled && !isLocalConsoleTest() ? cfg.provider : 'console';
  if (provider === 'console' || !cfg.enabled) {
    writeOutbox({ phone, text: message, purpose, provider: 'console', status: 'logged', appointmentId });
    console.log(`\x1b[36m[پیامک/تست]\x1b[0m → ${phone}\n${message}\n`);
    return { ok: true, provider: 'console', dev: true };
  }

  try {
    const result = await callProvider(cfg, phone, message);
    writeOutbox({ phone, text: message, purpose, provider, status: 'sent', error: '', appointmentId });
    return { ok: true, provider, result };
  } catch (err) {
    const error = String(err?.message || err).slice(0, 300);
    writeOutbox({ phone, text: message, purpose, provider, status: 'failed', error, appointmentId });
    console.error(`[پیامک] ارسال به ${phone} ناموفق (${provider}): ${error}`);
    return { ok: false, provider, error };
  }
}

/** متن پیام‌ها را از قالب‌های تنظیمات می‌سازد */
export function buildMessage(kind, vars) {
  const cfg = smsSettings();
  const templates = cfg.templates || {};
  const fallback = {
    otp: 'کد ورود شما: {code}',
    booking: 'نوبت شما ثبت شد: {jalali} ساعت {time} — کد {tracking}',
    clinic: 'رزرو جدید {name} — {jalali} {time} — {mobile}',
    reminder: 'یادآوری نوبت مطب {doctor}\n{jalali} — ساعت {time}\n{confirmLine}',
    cancelled: 'نوبت شما ({jalali} ساعت {time}) لغو شد.',
    postop: 'پیگیری مطب {doctor}:\n{text}',
    recall: '{name} عزیز، زمان ویزیت کنترل شما رسیده است. رزرو: {link}',
    waitlist: '{name} عزیز، یک نوبت آزاد باز شد: {jalali} ساعت {time}\n{link}',
  };
  return renderTemplate(templates[kind] || fallback[kind] || '', vars);
}

/** خط تأیید/لغو که داخل پیام یادآوری قرار می‌گیرد */
export function buildConfirmLine(vars) {
  const cfg = smsSettings();
  const template = cfg.confirmLineTemplate || 'تأیید حضور: {confirmLink}\nلغو نوبت: {cancelLink}';
  return renderTemplate(template, vars);
}

/** آیا پیامک واقعی فعال است؟ (در حالت آزمایشی فقط در تاریخچه ثبت می‌شود) */
export function smsEnabled() {
  const cfg = smsSettings();
  return Boolean(cfg.enabled && !isLocalConsoleTest());
}
