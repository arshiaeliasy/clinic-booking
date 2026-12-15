/**
 * میکروفریم‌ورک HTTP بدون هیچ وابستگی خارجی:
 * روتر، بدنهٔ JSON، کوکی، فایل‌های استاتیک و پاسخ‌های استاندارد.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/** رمزگشایی امن: ورودی «%» خراب نباید خطای ۵۰۰ یا کرش سرور بسازد. */
function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function ok(res, data = {}) {
  json(res, 200, { ok: true, ...data });
}

export function fail(res, status, message, details) {
  json(res, status, { ok: false, error: message, details });
}

export function readJsonBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let rejected = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        if (!rejected) {
          rejected = true;
          // پاسخ ۴۱۳ را می‌دهیم و بقیهٔ بدنه را بدون ذخیره‌سازی مصرف می‌کنیم
          // تا اتصال به‌طور ناگهانی قطع نشود (کلاینت باید پاسخ را ببیند).
          reject(new HttpError(413, 'حجم درخواست بیش از حد مجاز است.'));
        }
        // اگر بسیار بزرگ‌تر از حد بود، اتصال را می‌بندیم تا منابع هدر نرود
        if (size > limit * 8) req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (rejected) return;
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed ?? {});
      } catch {
        reject(new HttpError(400, 'بدنهٔ درخواست JSON معتبر نیست.'));
      }
    });
    req.on('error', (err) => {
      if (!rejected) reject(err);
    });
  });
}

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/**
 * حذف کلیدهای خطرناک (Prototype Pollution) از بدنهٔ دریافتی.
 * خروجی، شیء معمولی است تا تبدیل‌های رشته‌ای (String/JSON) روی آن بی‌خطا کار کند.
 */
export function stripDangerousKeys(value, depth = 0) {
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => stripDangerousKeys(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (BLOCKED_KEYS.has(k)) continue;
    out[k] = stripDangerousKeys(v, depth + 1);
  }
  return out;
}

/**
 * خواندن بدنهٔ فرم (application/x-www-form-urlencoded) با سقف کوچک.
 * برای فرم‌های سادهٔ لینک‌های پیامکی (تأیید/لغو/فرم پیش از ویزیت) استفاده می‌شود.
 */
export function readFormBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let rejected = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        if (!rejected) {
          rejected = true;
          reject(new HttpError(413, 'حجم درخواست بیش از حد مجاز است.'));
        }
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (rejected) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      const out = {};
      for (const pair of raw.split('&')) {
        if (!pair) continue;
        const idx = pair.indexOf('=');
        const key = safeDecode((idx === -1 ? pair : pair.slice(0, idx)).replace(/\+/g, ' '));
        const value = idx === -1 ? '' : safeDecode(pair.slice(idx + 1).replace(/\+/g, ' '));
        if (BLOCKED_KEYS.has(key)) continue;
        out[key] = value.slice(0, 2000);
      }
      resolve(out);
    });
    req.on('error', (err) => {
      if (!rejected) reject(err);
    });
  });
}

/**
 * خواندن بدنهٔ خام (برای آپلود فایل با Content-Type: application/octet-stream).
 * @returns {Promise<Buffer>}
 */
export function readRawBody(req, limit = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let rejected = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        if (!rejected) {
          rejected = true;
          reject(new HttpError(413, 'حجم فایل بیش از حد مجاز است.'));
        }
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!rejected) resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (!rejected) reject(err);
    });
  });
}

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = safeDecode(v);
  }
  return out;
}

export function setCookie(
  res,
  name,
  value,
  { maxAge, path: p = '/', httpOnly = true, sameSite = 'Lax', secure = false } = {}
) {
  const bits = [`${name}=${encodeURIComponent(value)}`, `Path=${p}`, `SameSite=${sameSite}`];
  if (httpOnly) bits.push('HttpOnly');
  if (secure) bits.push('Secure');
  if (typeof maxAge === 'number') bits.push(`Max-Age=${maxAge}`);
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? (Array.isArray(prev) ? prev : [prev]) : [];
  list.push(bits.join('; '));
  res.setHeader('Set-Cookie', list);
}

export function clearCookie(res, name, pathname = '/') {
  setCookie(res, name, '', { maxAge: 0, path: pathname });
}

/** آیا درخواست از طریق HTTPS رسیده است؟ (برای پرچم Secure کوکی) */
export function isSecureRequest(req) {
  if (req.socket?.encrypted) return true;
  if (config.trustProxy && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https') {
    return true;
  }
  return false;
}

/* ─── استاتیک ───────────────────────────────────────────────────────────── */
/** فایل‌های مشترک بین سرور و مرورگر */
const ALIASES = {
  '/js/lib/jalali.js': path.join(config.root, 'server', 'lib', 'jalali.js'),
};

export function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    fail(res, 405, 'روش پشتیبانی نمی‌شود.');
    return true;
  }

  let filePath;
  if (ALIASES[pathname]) {
    filePath = ALIASES[pathname];
  } else {
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      fail(res, 400, 'آدرس درخواستی معتبر نیست.');
      return true;
    }
    if (rel.includes('\0')) {
      fail(res, 400, 'آدرس درخواستی معتبر نیست.');
      return true;
    }
    if (rel === '/' || rel === '') rel = '/index.html';
    if (rel === '/admin' || rel === '/admin/') rel = '/admin.html';
    if (rel === '/track' || rel === '/track/') rel = '/track.html';
    const base = path.resolve(config.publicDir);
    filePath = path.resolve(base, `.${rel.replace(/\\/g, '/')}`);
    if (!filePath.startsWith(base + path.sep) && filePath !== base) {
      fail(res, 403, 'مسیر نامعتبر است.');
      return true;
    }
    // فقط فایل‌های واقعی داخل public سرو می‌شوند
    if (!/\.(html|css|js|mjs|json|svg|png|jpe?g|webp|ico|woff2?|txt|webmanifest)$/i.test(filePath)) {
      fail(res, 404, 'صفحه پیدا نشد.');
      return true;
    }
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      fail(res, 404, 'صفحه پیدا نشد.');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const etag = `W/"${stat.size}-${Number(stat.mtimeMs).toString(36)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag });
      res.end();
      return;
    }

    // کد و قالب‌ها همیشه اعتبارسنجی می‌شوند تا تغییرات فوری دیده شود؛
    // فونت‌ها و تصاویر قابل کش شدن طولانی‌مدت هستند (نامشان ثابت است).
    let cacheControl = 'no-cache';
    if (ext === '.woff2' || ext === '.woff') cacheControl = 'public, max-age=31536000, immutable';
    else if (['.png', '.jpg', '.jpeg', '.webp', '.ico', '.svg'].includes(ext)) {
      cacheControl = 'public, max-age=2592000';
    }

    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': cacheControl,
      ETag: etag,
      'Last-Modified': stat.mtime.toUTCString(),
      ...(ext === '.html' ? { 'Content-Language': 'fa-IR' } : {}),
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  });

  return true;
}

/* ─── روتر ──────────────────────────────────────────────────────────────── */
export class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler) {
    const keys = [];
    const regex = new RegExp(
      '^' +
        pattern
          .split('/')
          .map((seg) => {
            if (seg.startsWith(':')) {
              keys.push(seg.slice(1));
              return '([^/]+)';
            }
            if (seg === '*') {
              keys.push('rest');
              return '(.*)';
            }
            return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          })
          .join('/') +
        '/?$'
    );
    this.routes.push({ method, regex, keys, handler, pattern });
    return this;
  }

  get(p, h) {
    return this.add('GET', p, h);
  }
  post(p, h) {
    return this.add('POST', p, h);
  }
  put(p, h) {
    return this.add('PUT', p, h);
  }
  patch(p, h) {
    return this.add('PATCH', p, h);
  }
  delete(p, h) {
    return this.add('DELETE', p, h);
  }

  match(method, pathname) {
    const normalized = pathname.replace(/\/+$/, '') || '/';
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const m = route.regex.exec(normalized);
      if (!m) continue;
      const params = {};
      route.keys.forEach((k, i) => {
        params[k] = safeDecode(m[i + 1] ?? '');
      });
      return { handler: route.handler, params, pattern: route.pattern };
    }
    return null;
  }
}