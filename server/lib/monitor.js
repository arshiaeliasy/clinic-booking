/**
 * پایش سرور: ثبت خطاها در فایل چرخشی و ارسال هشدار اختیاری به وب‌هوک.
 * فایل: data/error.log (با چرخش در ۱ مگابایت → error.log.1)
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getSetting } from '../db.js';

const MAX_LOG_BYTES = 1024 * 1024;

function logPath() {
  return path.join(config.root, 'data', 'error.log');
}

function rotateIfNeeded() {
  try {
    const file = logPath();
    if (!fs.existsSync(file)) return;
    if (fs.statSync(file).size < MAX_LOG_BYTES) return;
    fs.renameSync(file, `${file}.1`);
  } catch {
    /* noop */
  }
}

/** ثبت یک خطا در فایل (و کنسول) */
export function logError(error, meta = {}) {
  const line = {
    at: new Date().toISOString(),
    message: String(error?.message || error || 'unknown').slice(0, 500),
    stack: String(error?.stack || '').split('\n').slice(0, 6).join(' | ').slice(0, 1000),
    ...meta,
  };
  try {
    fs.mkdirSync(path.dirname(logPath()), { recursive: true });
    rotateIfNeeded();
    fs.appendFileSync(logPath(), `${JSON.stringify(line)}\n`, 'utf8');
  } catch {
    /* لاگ نباید جریان را متوقف کند */
  }
  console.error('[error]', line.message);
  return line;
}

/** هشدار به وب‌هوک (اختیاری) — بدون انتظار */
export function alertWebhook(error, meta = {}) {
  let url = '';
  try {
    url = String(getSetting('monitoring')?.alertWebhook || '').trim();
  } catch {
    url = '';
  }
  if (!/^https?:\/\//i.test(url)) return;
  const payload = {
    text: `🚨 خطای سرور مطب: ${String(error?.message || error).slice(0, 300)}`,
    at: new Date().toISOString(),
    ...meta,
  };
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(6000),
  }).catch(() => {});
}

/** آخرین خطاهای ثبت‌شده (برای صفحهٔ وضعیت پنل) */
export function recentErrors(limit = 20) {
  try {
    const file = logPath();
    if (!fs.existsSync(file)) return [];
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').slice(-Math.max(1, limit));
    return lines
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return { at: '', message: line.slice(0, 200) };
        }
      })
      .reverse();
  } catch {
    return [];
  }
}

export function errorLogSize() {
  try {
    return fs.statSync(logPath()).size;
  } catch {
    return 0;
  }
}
