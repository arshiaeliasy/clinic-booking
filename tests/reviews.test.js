/**
 * تست بخش نظرات و ستاره‌دهی + سئوی سرور (JSON-LD، robots، sitemap).
 *   node tests/reviews.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-reviews-'));
process.env.CLINIC_DB = path.join(tmpDir, 'reviews.db');
process.env.ADMIN_PASSWORD = 'SecretPass123';
process.env.RATE_BOOK_LIMIT = '1000';
process.env.RATE_TRACK_LIMIT = '1000';
process.env.RATE_API_LIMIT = '100000';
process.env.RATE_REVIEW_LIMIT = '1000';

const { createServer } = await import('../server/index.js');
const { closeDB, getDB, setSetting } = await import('../server/db.js');
const { config } = await import('../server/config.js');
const { resetRateLimits } = await import('../server/lib/ratelimit.js');

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let adminCookie = '';

async function call(pathname, { method = 'GET', body, cookie, raw } = {}) {
  const res = await fetch(base + pathname, {
    method,
    headers: {
      ...(body || raw ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, setCookie, text };
}

const validReview = (extra = {}) => ({
  name: 'علی محمدی',
  rating: 5,
  body: 'برخورد و توضیحات دکتر عالی بود و زمان انتظار کوتاه.',
  ...extra,
});

test.after(() => {
  server.close();
  closeDB();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/* ═══ ۱. فهرست خالی ═══ */
test('در ابتدا فهرست نظرات خالی و میانگین صفر است', async () => {
  resetRateLimits();
  const res = await call('/api/reviews');
  assert.equal(res.status, 200);
  assert.equal(res.data.reviews.length, 0);
  assert.equal(res.data.stats.count, 0);
  assert.equal(res.data.stats.average, 0);
  assert.equal(res.data.enabled, true);
});

/* ═══ ۲. اعتبارسنجی ═══ */
test('نظر با امتیاز نامعتبر رد می‌شود', async () => {
  for (const rating of [0, 6, -1, 2.5, 'abc']) {
    const res = await call('/api/reviews', { method: 'POST', body: validReview({ rating }) });
    assert.equal(res.status, 422, `rating=${rating}`);
    assert.ok(res.data.details?.rating, 'خطای امتیاز باید برگردد');
  }
});

test('متن کوتاه، نام کوتاه و موبایل نامعتبر رد می‌شوند', async () => {
  const short = await call('/api/reviews', { method: 'POST', body: validReview({ body: 'خوب' }) });
  assert.equal(short.status, 422);
  assert.ok(short.data.details?.body);

  const name = await call('/api/reviews', { method: 'POST', body: validReview({ name: 'ا' }) });
  assert.equal(name.status, 422);
  assert.ok(name.data.details?.name);

  const mobile = await call('/api/reviews', {
    method: 'POST',
    body: validReview({ mobile: '12345' }),
  });
  assert.equal(mobile.status, 422);
  assert.ok(mobile.data.details?.mobile);
});

test('تلهٔ ربات‌ها (honeypot) نظر را رد می‌کند', async () => {
  const res = await call('/api/reviews', {
    method: 'POST',
    body: validReview({ website: 'http://spam.example' }),
  });
  assert.equal(res.status, 422);
});

test('بدنهٔ غیرشیء خطای ۴۰۰ می‌دهد و سرور نمی‌خوابد', async () => {
  const res = await call('/api/reviews', { method: 'POST', body: null, raw: '[]' });
  assert.ok([400, 422].includes(res.status), String(res.status));
  const health = await call('/api/health');
  assert.equal(health.status, 200);
});

/* ═══ ۳. ثبت نظر ═══ */
let pendingId = 0;

test('نظر معتبر ثبت می‌شود اما تا تأیید مدیر منتشر نمی‌شود', async () => {
  resetRateLimits();
  const res = await call('/api/reviews', { method: 'POST', body: validReview() });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.review.status, 'pending');
  assert.equal(res.data.pending, true);
  assert.match(res.data.message, /بررسی|منتشر/);
  pendingId = res.data.review.id;

  const list = await call('/api/reviews');
  assert.equal(list.data.reviews.length, 0, 'نظر در انتظار تأیید نباید عمومی باشد');
});

test('شمارهٔ موبایل نظر عمومی هرگز برنمی‌گردد', async () => {
  const res = await call('/api/reviews', {
    method: 'POST',
    body: validReview({ mobile: '09121234567', name: 'زهرا کریمی' }),
  });
  assert.equal(res.status, 200);
  const json = JSON.stringify(res.data);
  assert.ok(!json.includes('09121234567'), 'موبایل نباید در پاسخ بیاید');
});

/* ═══ ۴. پنل مدیریت ═══ */
test('ورود مدیر و فهرست نظرات در انتظار', async () => {
  const login = await call('/api/admin/login', { method: 'POST', body: { password: 'SecretPass123' } });
  assert.equal(login.status, 200);
  adminCookie = login.setCookie.split(';')[0];

  const res = await call('/api/admin/reviews?status=pending', { cookie: adminCookie });
  assert.equal(res.status, 200);
  assert.ok(res.data.counts.pending >= 2);
  assert.ok(res.data.reviews.length >= 2);
  const first = res.data.reviews[0];
  assert.ok(first.rawName, 'پنل باید نام واقعی را ببیند');
  assert.ok('mobile' in first);
});

test('بدون ورود، API نظرات پنل در دسترس نیست', async () => {
  const res = await call('/api/admin/reviews');
  assert.equal(res.status, 401);
});

test('تأیید نظر باعث انتشار عمومی و محاسبهٔ میانگین می‌شود', async () => {
  const res = await call(`/api/admin/reviews/${pendingId}`, {
    method: 'PATCH',
    body: { status: 'approved' },
    cookie: adminCookie,
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.review.status, 'approved');

  const list = await call('/api/reviews');
  assert.equal(list.data.stats.count, 1);
  assert.equal(list.data.stats.average, 5);
  assert.equal(list.data.stats.distribution['5'], 1);
  assert.equal(list.data.reviews[0].rating, 5);
  assert.ok(!('mobile' in list.data.reviews[0]), 'خروجی عمومی نباید موبایل داشته باشد');
  assert.equal(list.data.reviews[0].author, 'علی م.', 'نام باید ماسک شود');
});

test('پاسخ مطب ذخیره و عمومی نمایش داده می‌شود', async () => {
  const res = await call(`/api/admin/reviews/${pendingId}`, {
    method: 'PATCH',
    body: { reply: 'ممنون از اعتماد شما؛ سلامت باشید.' },
    cookie: adminCookie,
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.review.reply, 'ممنون از اعتماد شما؛ سلامت باشید.');

  const list = await call('/api/reviews');
  assert.equal(list.data.reviews.find((r) => r.id === pendingId).reply, 'ممنون از اعتماد شما؛ سلامت باشید.');
});

test('رد کردن نظر آن را از سایت حذف می‌کند', async () => {
  const create = await call('/api/reviews', { method: 'POST', body: validReview({ body: 'نظر آزمایشی برای رد شدن.' }) });
  const id = create.data.review.id;

  const approve = await call(`/api/admin/reviews/${id}`, { method: 'PATCH', body: { status: 'approved' }, cookie: adminCookie });
  assert.equal(approve.status, 200);
  assert.equal((await call('/api/reviews')).data.reviews.length, 2);

  const reject = await call(`/api/admin/reviews/${id}`, { method: 'PATCH', body: { status: 'rejected' }, cookie: adminCookie });
  assert.equal(reject.status, 200);
  assert.equal((await call('/api/reviews')).data.reviews.length, 1);

  const admin = await call('/api/admin/reviews?status=rejected', { cookie: adminCookie });
  assert.ok(admin.data.reviews.some((r) => r.id === id));
});

test('وضعیت نامعتبر و شناسهٔ ناموجود مدیریت', async () => {
  const bad = await call(`/api/admin/reviews/${pendingId}`, {
    method: 'PATCH',
    body: { status: 'whatever' },
    cookie: adminCookie,
  });
  assert.equal(bad.status, 422);

  const missing = await call('/api/admin/reviews/999999', {
    method: 'PATCH',
    body: { status: 'approved' },
    cookie: adminCookie,
  });
  assert.equal(missing.status, 404);
});

/* ═══ ۵. بیمار تأییدشده ═══ */
test('نظر با موبایل دارای نوبت، برچسب «بیمار تأییدشده» می‌گیرد', async () => {
  resetRateLimits();
  const mobile = '09121110000';
  const tehranISO = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(date);
  const now = new Date();
  const from = tehranISO(now);
  const to = tehranISO(new Date(now.getTime() + 20 * 86400000));
  const free = await call(`/api/availability?from=${from}&to=${to}`);
  const day = free.data.days.find((d) => d.open && d.counts.free > 0);
  const slot = day.slots.find((s) => s.available);

  const booking = await call('/api/appointments', {
    method: 'POST',
    body: {
      firstName: 'مهدی',
      lastName: 'نوری',
      mobile,
      age: 41,
      nationalCode: '0012345679',
      complaint: 'درد گوش',
      visitType: 'first',
      forSelf: true,
      date: day.date,
      startMinute: slot.start,
    },
  });
  assert.equal(booking.status, 200, JSON.stringify(booking.data));

  const review = await call('/api/reviews', {
    method: 'POST',
    body: validReview({ mobile, name: 'مهدی نوری', rating: 4 }),
  });
  assert.equal(review.status, 200);

  const list = await call('/api/admin/reviews?status=pending', { cookie: adminCookie });
  const mine = list.data.reviews.find((r) => r.id === review.data.review.id);
  assert.equal(mine.verified, true, 'باید به‌عنوان بیمار تأییدشده شناسایی شود');
  assert.ok(mine.patientId, 'به پروندهٔ بیمار متصل می‌شود');
});

/* ═══ ۶. محدودیت ارسال ═══ */
test('محدودیت نرخ ثبت نظر اعمال می‌شود', async () => {
  resetRateLimits();
  const original = config.limits.review.max;
  config.limits.review.max = 2;
  try {
    const first = await call('/api/reviews', { method: 'POST', body: validReview({ body: 'نظر شمارهٔ یک برای تست محدودیت.' }) });
    const second = await call('/api/reviews', { method: 'POST', body: validReview({ body: 'نظر شمارهٔ دو برای تست محدودیت.' }) });
    const third = await call('/api/reviews', { method: 'POST', body: validReview({ body: 'نظر شمارهٔ سه برای تست محدودیت.' }) });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 429, JSON.stringify(third.data));
  } finally {
    config.limits.review.max = original;
    resetRateLimits();
  }
});

/* ═══ ۷. غیرفعال‌کردن بخش نظرات ═══ */
test('با خاموش‌کردن نظرات، ثبت نظر بسته می‌شود', async () => {
  setSetting('reviews', { ...(await import('../server/db.js')).getSetting('reviews'), enabled: false });
  const res = await call('/api/reviews', { method: 'POST', body: validReview({ body: 'بعد از خاموش کردن بخش نظرات.' }) });
  assert.equal(res.status, 409);

  setSetting('reviews', { ...(await import('../server/db.js')).getSetting('reviews'), enabled: true });
  const ok = await call('/api/reviews', { method: 'POST', body: validReview({ body: 'بعد از روشن کردن دوبارهٔ نظرات.' }) });
  assert.equal(ok.status, 200);
});

/* ═══ ۸. سئو ═══ */
test('صفحهٔ اصلی تگ‌های سئو و JSON-LD را سرو می‌کند', async () => {
  const res = await call('/');
  assert.equal(res.status, 200);
  const html = res.text;

  assert.match(html, /<title>مطب دکتر کامران الیاسی/);
  assert.match(html, /rel="canonical"/);
  assert.match(html, /application\/ld\+json/);
  assert.match(html, /"MedicalClinic"/);
  assert.match(html, /"Physician"/);
  assert.match(html, /"FAQPage"/);
  assert.match(html, /Otolaryngologic/);
  assert.match(html, /"aggregateRating"/, 'با وجود نظر تأییدشده باید امتیاز در JSON-LD باشد');
  assert.match(html, /"openingHoursSpecification"/);
  assert.match(html, /"GeoCoordinates"/);
  assert.ok(!html.includes('<!-- SEO:START --><!--'), 'نشانه‌های سئو باید جایگزین شوند');
});

test('پرسش‌های متداول سمت سرور داخل HTML قرار می‌گیرند', async () => {
  const res = await call('/');
  assert.match(res.text, /<details class="faq-item"/);
  assert.match(res.text, /آدرس مطب دکتر کامران الیاسی کجاست؟/);
  assert.ok(!res.text.includes('<!-- FAQ:START --><!--'), 'نشانه‌های پرسش‌ها جایگزین می‌شوند');
});

test('robots.txt و sitemap.xml درست ساخته می‌شوند', async () => {
  const robots = await call('/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.text, /Disallow: \/admin/);
  assert.match(robots.text, /Sitemap: https?:\/\/[^\s]+\/sitemap\.xml/);

  const sitemap = await call('/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.text, /<urlset/);
  assert.match(sitemap.text, /<loc>https?:\/\/[^\s<]+\/<\/loc>/);
});

test('کد تأیید گوگل و دامنهٔ دلخواه در هدایت سئو استفاده می‌شوند', async () => {
  const db = await import('../server/db.js');
  const prev = db.getSetting('seo');
  db.setSetting('seo', {
    ...prev,
    siteUrl: 'https://drellyasi.ir',
    googleVerification: 'gv-test-token',
    indexable: true,
  });
  try {
    const res = await call('/');
    assert.match(res.text, /google-site-verification" content="gv-test-token"/);
    assert.match(res.text, /<link rel="canonical" href="https:\/\/drellyasi\.ir\/"/);

    const sitemap = await call('/sitemap.xml');
    assert.match(sitemap.text, /<loc>https:\/\/drellyasi\.ir\/<\/loc>/);

    const robots = await call('/robots.txt');
    assert.match(robots.text, /Sitemap: https:\/\/drellyasi\.ir\/sitemap\.xml/);
  } finally {
    db.setSetting('seo', prev);
  }
});

test('حالت noindex باعث noindex شدن صفحه و خالی‌شدن sitemap می‌شود', async () => {
  const db = await import('../server/db.js');
  const prev = db.getSetting('seo');
  db.setSetting('seo', { ...prev, indexable: false });
  try {
    const res = await call('/');
    assert.match(res.text, /<meta name="robots" content="noindex, nofollow"/);

    const robots = await call('/robots.txt');
    assert.match(robots.text, /Disallow: \//);
    assert.ok(!/Sitemap:/.test(robots.text));

    const sitemap = await call('/sitemap.xml');
    assert.ok(!/<loc>/.test(sitemap.text));
  } finally {
    db.setSetting('seo', prev);
  }
});

test('محتوای مخرب در نظر، تگ صفحه را نمی‌شکند', async () => {
  const evil = '</script><script>alert(1)</script>';
  const create = await call('/api/reviews', {
    method: 'POST',
    body: validReview({ body: `متن آزمایشی ${evil} پایان` }),
  });
  assert.equal(create.status, 200);
  await call(`/api/admin/reviews/${create.data.review.id}`, {
    method: 'PATCH',
    body: { status: 'approved' },
    cookie: adminCookie,
  });

  const page = await call('/');
  assert.ok(!page.text.includes('</script><script>alert(1)'), 'در JSON-LD باید کاراکتر < امن‌سازی شود');
});

/* ═══ ۹. حذف ═══ */
test('حذف نظر توسط مدیر', async () => {
  const create = await call('/api/reviews', { method: 'POST', body: validReview({ body: 'این نظر باید حذف شود.' }) });
  const id = create.data.review.id;

  const del = await call(`/api/admin/reviews/${id}`, { method: 'DELETE', cookie: adminCookie });
  assert.equal(del.status, 200);

  const again = await call(`/api/admin/reviews/${id}`, { method: 'DELETE', cookie: adminCookie });
  assert.equal(again.status, 404);

  assert.equal(getDB().prepare('SELECT COUNT(*) AS c FROM reviews WHERE id = ?').get(id).c, 0);
});
