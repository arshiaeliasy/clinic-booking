import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { openDB, closeDB, getSetting, adminPasswordJustGenerated } from './db.js';
import {
  Router,
  serveStatic,
  json,
  fail,
  HttpError,
  readJsonBody,
  parseCookies,
  stripDangerousKeys,
} from './lib/http.js';
import { registerPublicRoutes } from './routes/public.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerAdminExtraRoutes } from './routes/admin-extras.js';
import { registerPatientRoutes } from './routes/patient.js';
import { registerLinkRoutes } from './routes/links.js';
import { renderIndexHtml, renderRobots, renderSitemap } from './lib/seo.js';
import { renderContentPage, renderNotFound, sitemapEntries, servicePageLinks } from './lib/pages.js';
import { sweepRateLimits, rateLimit } from './lib/ratelimit.js';
import { cleanupSessions, sweepLoginAttempts } from './lib/auth.js';
import { cleanupPatientSessions, cleanupOtpCodes } from './lib/patients.js';
import { sweepReminders } from './lib/reminders.js';
import { runDailyMaintenance } from './lib/maintenance.js';
import { logError, alertWebhook } from './lib/monitor.js';
import { renderStatusPage } from './lib/status-page.js';
import { isSecureRequest } from './lib/http.js';
import { resolveActor } from './lib/session.js';
import { tehranNow, startedAtLabel } from './lib/time.js';
import { toPersianDigits } from './lib/jalali.js';

/** صفحه‌هایی که سمت سرور و با تگ‌های سئوی تازه ساخته می‌شوند */
const DYNAMIC_PAGES = new Map([
  ['/', { type: 'text/html; charset=utf-8' }],
  ['/robots.txt', { type: 'text/plain; charset=utf-8', build: (req) => renderRobots(req) }],
  ['/sitemap.xml', { type: 'application/xml; charset=utf-8' }],
]);

/** مسیرهایی که هرگز به‌عنوان «صفحهٔ محتوایی» در نظر گرفته نمی‌شوند */
const RESERVED_PATHS = new Set(['/admin', '/admin/', '/track', '/track/']);

/** پسوند فایل‌های استاتیک (هم‌راستا با فهرست مجاز serveStatic) */
const ASSET_RE = /\.(html?|css|js|mjs|json|svg|png|jpe?g|webp|ico|woff2?|txt|xml|webmanifest)$/i;

function sendHtml(req, res, body, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-cache',
  });
  if (req.method === 'HEAD') res.end();
  else res.end(body);
}

const router = new Router();
registerPublicRoutes(router);
registerPatientRoutes(router);
registerLinkRoutes(router);
registerAdminRoutes(router);
registerAdminExtraRoutes(router);

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src https://www.google.com https://maps.google.com https://*.google.com",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

/** فقط رشته‌ای که شکل IP دارد پذیرفته می‌شود (ورودی نامعتبر نباید وارد لاگ/فهرست مجاز شود) */
const IP_SHAPE = /^[0-9a-fA-F:.]{3,45}$/;
function cleanIp(value) {
  const v = String(value || '').trim().replace(/^::ffff:/, '');
  return v && IP_SHAPE.test(v) ? v : '';
}

/**
 * تشخیص IP کلاینت.
 *
 * فقط با TRUST_PROXY به هدرهای پروکسی اعتماد می‌کنیم. آن‌وقت:
 *  ۱) `X-Real-IP` که Nginx از `$remote_addr` می‌گذارد (قابل جعل نیست)
 *  ۲) وگرنه **آخرین** مقدار زنجیرهٔ `X-Forwarded-For`.
 *
 * چرا آخرین و نه اولین؟ چون Nginx با `$proxy_add_x_forwarded_for` مقدارِ فرستادهٔ
 * خودِ کلاینت را به ابتدای زنجیره می‌چسباند و مقدار واقعی را به انتها اضافه می‌کند.
 * اعتماد به مقدار اول یعنی مهاجم با هر درخواست یک IP جعلی می‌فرستد و هم محدودیت نرخ،
 * هم قفل تلاش ورود و هم فهرست IP مجاز پنل را دور می‌زند.
 *
 * @param {object} req
 * @param {boolean} [trustProxy] پیش‌فرض از config می‌آید؛ پارامتر برای تست‌پذیری است.
 */
export function clientIp(req, trustProxy = config.trustProxy) {
  if (trustProxy) {
    const real = cleanIp(req.headers?.['x-real-ip']);
    if (real) return real;
    const fwd = String(req.headers?.['x-forwarded-for'] || '');
    if (fwd) {
      const chain = fwd.split(',').map(cleanIp).filter(Boolean);
      if (chain.length) return chain[chain.length - 1];
    }
  }
  return cleanIp(req.socket?.remoteAddress) || 'unknown';
}

/** حذف دادهٔ حساس از لاگ: کد پیگیری و کوئری‌های حاوی موبایل */
function redactPath(rawUrl) {
  let pathname = rawUrl;
  try {
    pathname = new URL(rawUrl, 'http://localhost').pathname;
  } catch {
    /* noop */
  }
  return pathname
    .replace(/(\/api\/appointments\/)[A-Za-z0-9]{4,}/, '$1:code')
    .replace(/(\/api\/admin\/appointments\/)\d+/, '$1:id');
}

function logLine(req, res, ms, pathname) {
  const status = res.statusCode || 0;
  const color = status >= 500 ? '\x1b[31m' : status >= 400 ? '\x1b[33m' : '\x1b[32m';
  console.log(`${color}${status}\x1b[0m ${req.method} ${pathname} \x1b[90m${ms}ms\x1b[0m`);
}

export function createServer() {
  const server = http.createServer(async (req, res) => {
    const started = Date.now();
    const safePath = redactPath(req.url || '/');

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Content-Security-Policy', isSecureRequest(req) ? `${CSP}; upgrade-insecure-requests` : CSP);
    // HSTS فقط روی اتصال امن معنا دارد (مرورگرها روی HTTP نادیده می‌گیرند)
    if (isSecureRequest(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    try {
      let url;
      try {
        url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      } catch {
        // مثلاً «//» یا هدر Host نامعتبر که URL را غیرقابل‌تجزیه می‌کند
        throw new HttpError(400, 'آدرس درخواستی معتبر نیست.');
      }
      const pathname = url.pathname;

      res.on('finish', () => logLine(req, res, Date.now() - started, safePath));

      if (!pathname.startsWith('/api/')) {
        const method = req.method === 'GET' || req.method === 'HEAD';

        // یکسان‌سازی آدرس: /index.html → /
        if (method && (pathname === '/index.html' || pathname === '/index.htm')) {
          res.writeHead(301, { Location: '/' });
          res.end();
          return;
        }

        // حذف اسلش انتهایی تا آدرس تکراری ساخته نشود (/khadamat/sinuzit/ → /khadamat/sinuzit)
        if (method && pathname.length > 1 && pathname.endsWith('/')) {
          const target = `${pathname.replace(/\/+$/, '')}${url.search || ''}`;
          res.writeHead(301, { Location: target || '/' });
          res.end();
          return;
        }

        if (method) {
          const dynamic = DYNAMIC_PAGES.get(pathname);
          if (method && pathname === '/status') {
            // جزئیات خطا فقط برای مدیر واردشده (این صفحه عمومی است)
            let isAdmin = false;
            try {
              isAdmin = Boolean(resolveActor({ cookies: parseCookies(req), ip: clientIp(req) }));
            } catch {
              isAdmin = false;
            }
            res.setHeader('X-Robots-Tag', 'noindex, nofollow');
            sendHtml(req, res, renderStatusPage(req, { includeErrors: isAdmin }), 200);
            return;
          }
          if (dynamic && (pathname === '/' || pathname === '/sitemap.xml')) {
            const body =
              pathname === '/sitemap.xml'
                ? renderSitemap(req, await sitemapEntries())
                : renderIndexHtml(req, await servicePageLinks());
            res.writeHead(200, {
              'Content-Type': dynamic.type,
              'Content-Length': Buffer.byteLength(body),
              'Cache-Control': 'no-cache',
            });
            if (req.method === 'HEAD') res.end();
            else res.end(body);
            return;
          }
          if (dynamic && dynamic.build) {
            const body = dynamic.build(req);
            res.writeHead(200, {
              'Content-Type': dynamic.type,
              'Content-Length': Buffer.byteLength(body),
              'Cache-Control': 'no-cache',
            });
            if (req.method === 'HEAD') res.end();
            else res.end(body);
            return;
          }

          // صفحات محتوایی سئو (خدمات، پرسش‌های متداول، تماس، درباره)
          if (!RESERVED_PATHS.has(pathname) && !ASSET_RE.test(pathname)) {
            let page = null;
            try {
              page = await renderContentPage(req, pathname);
            } catch (err) {
              // خرابی محتوا نباید کل سایت را از دسترس خارج کند؛ صفحهٔ خطای ساده برمی‌گردانیم
              console.error('[pages]', err?.message || err);
              sendHtml(
                req,
                res,
                '<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>خطای موقت</title><meta name="robots" content="noindex"></head><body style="font-family:Tahoma;padding:40px"><h1>خطای موقت سرور</h1><p>لطفاً چند لحظه بعد دوباره تلاش کنید یا به <a href="/">صفحهٔ اصلی</a> برگردید.</p></body></html>',
                500
              );
              return;
            }
            if (page) {
              sendHtml(req, res, page.html, 200);
              return;
            }
            sendHtml(req, res, renderNotFound(req), 404);
            return;
          }
        }

        // پنل مدیریت هرگز نباید در گوگل نمایه شود
        if (pathname.startsWith('/admin')) {
          res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        }
        serveStatic(req, res, pathname);
        return;
      }

      // پاسخ‌های API هرگز نمایه نمی‌شوند
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');

      // سقف کلی درخواست‌های API از هر IP (ضد اسکرپ و سوءاستفاده)
      const globalLimit = rateLimit(`api:${clientIp(req)}`, config.limits.api.max, config.limits.api.windowMs);
      if (!globalLimit.allowed) {
        throw new HttpError(429, 'تعداد درخواست‌های شما زیاد بوده است. لطفاً کمی بعد تلاش کنید.', {
          retryAfterSec: globalLimit.retryAfterSec,
        });
      }

      // محافظت CSRF در دو لایه:
      //  ۱) مرورگرهای امروزی Sec-Fetch-Site می‌فرستند؛ cross-site همیشه رد می‌شود
      //     (حتی اگر Origin ارسال نشود).
      //  ۲) اگر Origin آمده باشد، باید هم‌میزبان باشد. کلاینت‌های غیرمرورگری
      //     (تست‌ها، API) هیچ‌کدام را نمی‌فرستند و از این دو مانع عبور می‌کنند.
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        if (String(req.headers['sec-fetch-site'] || '') === 'cross-site') {
          throw new HttpError(403, 'درخواست از منبعی غیر از همین سایت ارسال شده است.');
        }
        if (req.headers.origin) {
          let originHost = '';
          try {
            originHost = new URL(req.headers.origin).host;
          } catch {
            originHost = '';
          }
          if (!originHost || originHost !== req.headers.host) {
            throw new HttpError(403, 'درخواست از منبعی غیر از همین سایت ارسال شده است.');
          }
        } else if (req.headers.referer) {
          let refererHost = '';
          try {
            refererHost = new URL(req.headers.referer).host;
          } catch {
            refererHost = '';
          }
          if (!refererHost || refererHost !== req.headers.host) {
            throw new HttpError(403, 'درخواست از منبعی غیر از همین سایت ارسال شده است.');
          }
        }
      }

      const match = router.match(req.method, pathname);
      if (!match) throw new HttpError(404, 'این مسیر وجود ندارد.');

      let bodyPromise = null;
      const ctx = {
        req,
        res,
        url,
        query: Object.fromEntries(url.searchParams.entries()),
        params: match.params,
        ip: clientIp(req),
        cookies: parseCookies(req),
        now: tehranNow(),
        body: () => {
          if (!bodyPromise) {
            bodyPromise = readJsonBody(req, config.limits.bodyBytes).then(stripDangerousKeys);
          }
          return bodyPromise;
        },
      };

      const result = await match.handler(req, res, ctx);
      if (result === undefined) return; // پاسخ دستی (مثلاً CSV)
      json(res, 200, { ok: true, ...result });
    } catch (err) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          /* noop */
        }
        return;
      }
      if (err instanceof HttpError) {
        // در خطای حجم بدنه، اتصال را برای جلوگیری از ناهم‌ترازی HTTP می‌بندیم
        if (err.status === 413) res.setHeader('Connection', 'close');
        fail(res, err.status, err.message, err.details);
        return;
      }
      console.error('[server]', err);
      logError(err, { path: safePath, method: req.method });
      alertWebhook(err, { path: safePath, method: req.method });
      fail(res, 500, 'خطای داخلی سرور رخ داد.');
    }
  });

  // مقاوم‌سازی در برابر حملات کند/نیمه‌باز (Slowloris)
  server.headersTimeout = 15000;
  server.requestTimeout = 30000;
  server.keepAliveTimeout = 5000;

  return server;
}

function listen(server, port, host, attempts = 10) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      if (err.code === 'EADDRINUSE' && attempts > 0) {
        server.removeListener('error', onError);
        resolve(listen(server, port + 1, host, attempts - 1));
      } else {
        reject(err);
      }
    };
    server.once('error', onError);
    server.listen(port, host, () => {
      server.removeListener('error', onError);
      resolve(server.address().port);
    });
  });
}

/** Canonical evidence path, including a not-yet-created file below an existing parent. */
function readinessPath(file) {
  const absolute = path.resolve(file);
  try {
    return fs.realpathSync(absolute);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
    return path.join(fs.realpathSync(path.dirname(absolute)), path.basename(absolute));
  }
}

async function main() {
  const readyFile = process.env.CLINIC_READY_FILE ? path.resolve(process.env.CLINIC_READY_FILE) : '';
  const isolationToken = process.env.CLINIC_ISOLATION_TOKEN || '';
  if (readyFile && !isolationToken) throw new Error('CLINIC_READY_FILE requires CLINIC_ISOLATION_TOKEN');

  openDB();

  // هشدار امنیتی: اگر رمز پیش‌فرض پنل هنوز تغییر نکرده است
  // (اگر همین حالا رمز تصادفی ساخته شده، پیام دقیق‌ترِ db.js کافی است)
  try {
    if (getSetting('admin').mustChangePassword && !adminPasswordJustGenerated) {
      console.warn(
        '\x1b[33m⚠  رمز پیش‌فرض پنل تغییر نکرده است. از پنل → تنظیمات مطب آن را عوض کنید تا سایت امن بماند.\x1b[0m'
      );
    }
  } catch {
    /* noop */
  }

  const server = createServer();
  const actualPort = await listen(server, config.port, config.host);

  // فقط runner صریح آزمون این گواهی را دریافت می‌کند. مسیر جایگزین و
  // rename اتمیک باعث می‌شود خواننده هرگز JSON نیمه‌کاره نبیند.
  const cleanupReadyFile = () => {
    if (!readyFile) return;
    try {
      const current = JSON.parse(fs.readFileSync(readyFile, 'utf8'));
      if (current.token === isolationToken && current.pid === process.pid) fs.unlinkSync(readyFile);
    } catch (err) {
      if (err?.code !== 'ENOENT') console.error('[ready-file cleanup]', err?.message || err);
    }
  };
  if (readyFile) {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Cannot determine the listening address');
    const origin = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${actualPort}`;
    const readyTemp = `${readyFile}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(
        readyTemp,
        `${JSON.stringify({
          token: isolationToken,
          pid: process.pid,
          root: fs.realpathSync(path.dirname(readyFile)),
          origin,
          url: origin,
          port: address.port,
          paths: {
            CLINIC_DB: path.resolve(config.dbPath),
            UPLOAD_DIR: path.resolve(config.uploadDir),
            BACKUP_DIR: path.resolve(config.backupDir),
            SMS_OUTBOX_PATH: path.resolve(config.smsOutboxPath),
          },
          realpaths: {
            CLINIC_DB: readinessPath(config.dbPath),
            UPLOAD_DIR: readinessPath(config.uploadDir),
            BACKUP_DIR: readinessPath(config.backupDir),
            SMS_OUTBOX_PATH: readinessPath(config.smsOutboxPath),
          },
        })}\n`,
        { encoding: 'utf8', flag: 'wx', mode: 0o600 }
      );
      fs.renameSync(readyTemp, readyFile);
    } catch (err) {
      try {
        fs.unlinkSync(readyTemp);
      } catch {
        /* temp may not have been created */
      }
      server.close(() => closeDB());
      throw err;
    }
    process.once('exit', cleanupReadyFile);
  }

  // زمان‌بند دوره‌ای: یادآوری پیامکی (هر ۵ دقیقه) و نگه‌داری روزانه
  const reminderTimer = setInterval(() => {
    sweepReminders().catch((err) => console.error('[یادآوری]', err?.message || err));
  }, 5 * 60 * 1000);
  reminderTimer.unref?.();

  const sweeper = setInterval(() => {
    sweepRateLimits();
    sweepLoginAttempts();
    try {
      cleanupSessions();
      cleanupPatientSessions();
      cleanupOtpCodes();
    } catch (err) {
      console.error('[cleanup]', err?.message || err);
    }
    runDailyMaintenance().catch((err) => console.error('[نگه‌داری]', err?.message || err));
  }, 10 * 60 * 1000);
  sweeper.unref?.();

  const url = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${actualPort}`;

  console.log('\n\x1b[1m\x1b[36m  مطب دکتر کامران الیاسی — سامانه نوبت‌دهی\x1b[0m');
  console.log('  ─────────────────────────────────────────────');
  console.log(`  \x1b[32m›\x1b[0m سایت بیماران : \x1b[4m${url}/\x1b[0m`);
  console.log(`  \x1b[32m›\x1b[0m پنل مدیریت  : \x1b[4m${url}/admin\x1b[0m`);
  console.log(`  \x1b[90m› دیتابیس: ${config.dbPath}\x1b[0m`);
  console.log(`  \x1b[90m› شروع: ${toPersianDigits(startedAtLabel())}\x1b[0m`);
  console.log('  \x1b[90m› برای توقف: Ctrl+C\x1b[0m\n');

  const shutdown = () => {
    console.log('\nدر حال خاموش‌کردن سرور…');
    server.close(() => {
      cleanupReadyFile();
      closeDB();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1] && process.argv[1].endsWith('index.js')) {
  main().catch((err) => {
    console.error('راه‌اندازی سرور ناموفق بود:', err);
    process.exit(1);
  });
}
