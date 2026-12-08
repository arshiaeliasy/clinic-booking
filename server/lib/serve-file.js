/**
 * ارسال امن فایل‌های پیوست (پروندهٔ بیمار و گالری).
 * فایل‌ها بیرون از public هستند و فقط از این مسیر کنترل‌شده خوانده می‌شوند.
 */
import fs from 'node:fs';
import { uploadPath } from './uploads.js';

function send(res, row, { cache = 'private, max-age=600', disposition = 'inline' } = {}) {
  const full = uploadPath(row.filename);
  if (!full) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('فایل پیدا نشد');
    return undefined;
  }
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('فایل پیدا نشد');
    return undefined;
  }

  res.writeHead(200, {
    'Content-Type': row.mime || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cache,
    'Content-Disposition': `${disposition}; filename="${encodeURIComponent(row.original_name || row.filename)}"`,
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(full).pipe(res);
  return undefined;
}

/** فایل پرونده (فقط برای پنل) */
export function imgOrFileServe(res, row) {
  return send(res, row, { cache: 'private, max-age=300' });
}

/** تصویر گالری عمومی (فقط تصویرهای منتشرشدهٔ گالری) */
export function publicImageServe(res, row) {
  return send(res, row, { cache: 'public, max-age=86400' });
}
