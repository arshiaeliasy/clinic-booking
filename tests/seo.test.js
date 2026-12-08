/**
 * تست سئو: صفحات محتوایی، متادیتا، داده‌های ساخت‌یافته، sitemap، robots و ۴۰۴.
 *   node tests/seo.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-seo-'));
process.env.CLINIC_DB = path.join(tmpDir, 'seo.db');
process.env.ADMIN_PASSWORD = 'SecretPass123';
process.env.RATE_BOOK_LIMIT = '1000';
process.env.RATE_TRACK_LIMIT = '1000';
process.env.RATE_API_LIMIT = '100000';

const { createServer } = await import('../server/index.js');
const { closeDB, setSetting, getSetting } = await import('../server/db.js');
const { config } = await import('../server/config.js');
const { siteOrigin, sanitizeHost } = await import('../server/lib/seo.js');
const { SERVICE_PAGES } = await import('../server/content/services.js');
const { ARTICLES } = await import('../server/content/articles.js');

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function get(pathname, { headers = {}, method = 'GET' } = {}) {
  const res = await fetch(base + pathname, { method, headers, redirect: 'manual' });
  const text = await res.text();
  return { status: res.status, text, headers: res.headers };
}

const SERVICE_PATHS = SERVICE_PAGES.map((p) => `/khadamat/${p.slug}`);
const ARTICLE_PATHS = ['/maghalat', ...ARTICLES.map((a) => `/maghalat/${a.slug}`)];
const CORE_PATHS = ['/khadamat', '/tamas', '/darbare', '/soalat-motadavval', ...ARTICLE_PATHS];
const ALL_PATHS = ['/', ...CORE_PATHS, ...SERVICE_PATHS];

const titleOf = (html) => (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
const descOf = (html) => (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
const canonicalOf = (html) => (html.match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || '';
const h1s = (html) => [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
const jsonLd = (html) => {
  const raw = (html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1];
  return raw ? JSON.parse(raw.replace(/\\u003c/g, '<')) : null;
};
const nodeByType = (data, type) =>
  (data?.['@graph'] || []).find((n) => (Array.isArray(n['@type']) ? n['@type'].includes(type) : n['@type'] === type));

test.after(() => {
  server.close();
  closeDB();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/* ═══ ۱. همهٔ صفحه‌ها ═══ */
test('همهٔ صفحه‌های سئو با کد ۲۰۰ و HTML کامل سرو می‌شوند', async () => {
  for (const p of ALL_PATHS) {
    const res = await get(p);
    assert.equal(res.status, 200, `${p} → ${res.status}`);
    assert.match(res.headers.get('content-type') || '', /text\/html/, p);
    assert.ok(res.text.length > 5000, `${p} خیلی کوچک است (${res.text.length})`);
    assert.match(res.text, /<html lang="fa" dir="rtl">/, p);
  }
});

test('عنوان، توضیح و canonical هر صفحه یکتاست', async () => {
  const titles = new Map();
  const descriptions = new Map();

  for (const p of ALL_PATHS) {
    const { text } = await get(p);
    const title = titleOf(text);
    const desc = descOf(text);
    const canonical = canonicalOf(text);

    assert.ok(title.length >= 25 && title.length <= 120, `${p}: عنوان نامناسب «${title}»`);
    assert.ok(desc.length >= 80 && desc.length <= 320, `${p}: توضیح نامناسب (${desc.length})`);
    assert.ok(canonical.endsWith(p === '/' ? '/' : p), `${p}: canonical نادرست «${canonical}»`);
    assert.ok(!canonical.includes('?'), `${p}: canonical نباید پارامتر داشته باشد`);

    assert.ok(!titles.has(title), `عنوان تکراری بین ${p} و ${titles.get(title)}`);
    assert.ok(!descriptions.has(desc), `توضیح تکراری بین ${p} و ${descriptions.get(desc)}`);
    titles.set(title, p);
    descriptions.set(desc, p);
  }
});

test('هر صفحه دقیقاً یک h1 و ساختار عنوان درست دارد', async () => {
  for (const p of ALL_PATHS) {
    const { text } = await get(p);
    const heads = h1s(text);
    assert.equal(heads.length, 1, `${p}: تعداد h1 = ${heads.length}`);
    assert.ok(heads[0].length >= 8, `${p}: h1 کوتاه است`);
    const h2count = (text.match(/<h2[\s>]/g) || []).length;
    assert.ok(h2count >= 2, `${p}: تعداد h2 = ${h2count}`);
  }
});

test('هر صفحه یک بلوک JSON-LD معتبر با گرهٔ مطب و پزشک دارد', async () => {
  for (const p of ALL_PATHS) {
    const { text } = await get(p);
    const blocks = (text.match(/application\/ld\+json/g) || []).length;
    assert.equal(blocks, 1, `${p}: تعداد بلوک JSON-LD = ${blocks}`);

    const data = jsonLd(text);
    assert.ok(data, `${p}: JSON-LD قابل تجزیه نیست`);
    assert.equal(data['@context'], 'https://schema.org');

    const clinic = nodeByType(data, 'MedicalClinic');
    assert.ok(clinic, `${p}: گرهٔ MedicalClinic نیست`);
    assert.ok(clinic.address?.streetAddress, `${p}: آدرس در JSON-LD نیست`);
    assert.ok(clinic.openingHoursSpecification?.length >= 1, `${p}: ساعات کاری نیست`);
    assert.ok(clinic.geo?.latitude, `${p}: مختصات نیست`);
    assert.equal(clinic.medicalSpecialty, 'https://schema.org/Otolaryngologic');
    assert.ok(nodeByType(data, 'Physician'), `${p}: گرهٔ Physician نیست`);
    assert.ok(nodeByType(data, 'WebSite'), `${p}: گرهٔ WebSite نیست`);
    // صفحهٔ اصلی مسیر (breadcrumb) ندارد؛ بقیه باید سه‌سطحی داشته باشند
    if (p !== '/') {
      assert.ok(nodeByType(data, 'BreadcrumbList'), `${p}: گرهٔ BreadcrumbList نیست`);
    }
  }
});

/* ═══ ۲. صفحه‌های خدمات ═══ */
test('هر صفحهٔ خدمت متن کافی، فهرست مطالب، هشدارها و پرسش‌های متداول دارد', async () => {
  for (const page of SERVICE_PAGES) {
    const p = `/khadamat/${page.slug}`;
    const { text } = await get(p);

    const plain = text.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
    assert.ok(plain.length > 4000, `${p}: متن صفحه کم است (${plain.length})`);
    assert.ok(plain.includes('پیرانشهر'), `${p}: اشاره‌ای به پیرانشهر نشده`);

    const h2s = (text.match(/<h2 id="[^"]+"/g) || []).length;
    assert.ok(h2s >= 5, `${p}: تعداد بخش‌ها = ${h2s}`);

    const faqItems = (text.match(/<details class="faq-item"/g) || []).length;
    assert.ok(faqItems >= 3, `${p}: تعداد پرسش‌ها = ${faqItems}`);

    const warnings = (text.match(/class="warn-list"/g) || []).length;
    assert.equal(warnings, 1, `${p}: بخش علائم هشدار نیست`);

    // لنگرهای فهرست مطالب باید به بخش‌های موجود اشاره کنند
    const anchors = [...text.matchAll(/<li><a href="#([^"]+)"/g)].map((m) => m[1]);
    assert.ok(anchors.length >= 3, `${p}: فهرست مطالب ناقص است`);
    for (const id of anchors) {
      assert.ok(text.includes(`id="${id}"`), `${p}: لنگر #${id} به بخشی اشاره نمی‌کند`);
    }

    const data = jsonLd(text);
    const webPage = nodeByType(data, 'MedicalWebPage');
    assert.ok(webPage, `${p}: گرهٔ MedicalWebPage نیست`);
    assert.ok(nodeByType(data, 'MedicalProcedure'), `${p}: گرهٔ MedicalProcedure نیست`);
    assert.ok(nodeByType(data, 'FAQPage'), `${p}: گرهٔ FAQPage نیست`);
    const crumbs = nodeByType(data, 'BreadcrumbList');
    assert.equal(crumbs.itemListElement.length, 3, `${p}: مسیر باید سه سطح باشد`);

    assert.ok(text.includes('جای معاینهٔ حضوری'), `${p}: سلب مسئولیت پزشکی نیست`);
  }
});

/* ═══ ۳. لینک‌های داخلی ═══ */
test('صفحهٔ اصلی به همهٔ صفحه‌های خدمات لینک می‌دهد', async () => {
  const { text } = await get('/');
  for (const p of SERVICE_PATHS) {
    assert.ok(text.includes(`href="${p}"`), `لینک ${p} در صفحهٔ اصلی نیست`);
  }
  // صفحه‌های اصلی محتوایی (لینک تک‌تک مقاله‌ها از فهرست مقالات می‌آید)
  for (const p of ['/khadamat', '/tamas', '/darbare', '/soalat-motadavval', '/maghalat']) {
    assert.ok(text.includes(`href="${p}"`), `لینک ${p} در صفحهٔ اصلی نیست`);
  }
  assert.match(text, /id="faqList"[\s\S]*<details class="faq-item"/, 'پرسش‌های متداول سمت سرور نیست');
});

test('لینک‌های داخلی صفحه‌ها به مسیرهای موجود اشاره می‌کنند', async () => {
  const known = new Set([
    ...ALL_PATHS,
    '/',
    '/admin',
    '/status',
    '/ku',
    '/offline.html',
    '/maghalat',
    '/favicon.svg',
    '/favicon-32.png',
    '/apple-touch-icon.png',
    '/icon-192.png',
    '/icon-512.png',
    '/og-image.png',
    '/manifest.webmanifest',
  ]);
  for (const p of ALL_PATHS) {
    const { text } = await get(p);
    const hrefs = [...text.matchAll(/href="(\/[^"#]*)"/g)].map((m) => m[1]);
    const local = [...new Set(hrefs)].filter((h) => !h.startsWith('/fonts/') && !h.startsWith('/css/') && !h.startsWith('/js/'));
    for (const href of local) {
      const normalized = href.replace(/\/+$/, '') || '/';
      assert.ok(known.has(normalized) || known.has(href), `${p}: لینک شکسته «${href}»`);
    }
  }
});

/* ═══ ۴. sitemap و robots ═══ */
test('sitemap.xml همهٔ صفحه‌ها را با آدرس کامل دارد', async () => {
  const res = await get('/sitemap.xml');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /xml/);

  for (const p of ALL_PATHS) {
    const loc = p === '/' ? `${base}/` : `${base}${p}`;
    assert.ok(res.text.includes(`<loc>${loc}</loc>`), `در sitemap نیست: ${loc}`);
  }
  const locs = (res.text.match(/<loc>/g) || []).length;
  assert.ok(locs >= ALL_PATHS.length, `تعداد نشانی‌های sitemap: ${locs} < ${ALL_PATHS.length}`);
  assert.match(res.text, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  assert.match(res.text, /<priority>1\.0<\/priority>/);
});

test('robots.txt پویا است و sitemap را معرفی می‌کند', async () => {
  const res = await get('/robots.txt');
  assert.equal(res.status, 200);
  assert.match(res.text, /User-agent: \*/);
  assert.match(res.text, /Disallow: \/admin/);
  assert.match(res.text, /Disallow: \/api\//);
  assert.match(res.text, new RegExp(`Sitemap: ${base.replace(/\./g, '\\.')}/sitemap\\.xml`));
});

/* ═══ ۵. ۴۰۴ و یکسان‌سازی آدرس ═══ */
test('صفحهٔ ۴۰۴ به‌صورت HTML با کد ۴۰۴ و noindex سرو می‌شود', async () => {
  for (const p of ['/inja-nist', '/khadamat/nope', '/some/deep/page']) {
    const res = await get(p);
    assert.equal(res.status, 404, p);
    assert.match(res.headers.get('content-type') || '', /text\/html/, p);
    assert.match(res.text, /noindex/, p);
    assert.match(res.text, /<h1>این صفحه پیدا نشد<\/h1>/, p);
    assert.ok(res.text.includes('href="/khadamat"'), p);
    assert.ok(!res.text.includes('"error"'), 'نباید JSON برگرداند');
  }
});

test('/index.html به / هدایت می‌شود (جلوگیری از محتوای تکراری)', async () => {
  const res = await get('/index.html');
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), '/');
});

test('مسیرهای نامعتبر خدمات به ۴۰۴ می‌رسند و فایل خوانده نمی‌شود', async () => {
  const attempts = [
    '/khadamat/../../etc/passwd',
    '/khadamat/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
    '/khadamat/SINUZIT',
    '/khadamat/sinuzit%00',
    `/khadamat/${'a'.repeat(120)}`,
    '/khadamat/sinuzit/extra',
  ];
  for (const p of attempts) {
    const res = await get(p);
    assert.ok([400, 404].includes(res.status), `${p} → ${res.status}`);
    assert.ok(!res.text.includes('root:'), `${p}: محتوای فایل لو رفت`);
  }
});

/* ═══ ۶. فایل‌های سئو ═══ */
test('تصویر پیش‌نمایش، آیکون‌ها و manifest سرو می‌شوند', async () => {
  const files = [
    ['/og-image.png', 'image/png'],
    ['/apple-touch-icon.png', 'image/png'],
    ['/icon-192.png', 'image/png'],
    ['/icon-512.png', 'image/png'],
    ['/favicon-32.png', 'image/png'],
    ['/favicon.svg', 'image/svg+xml'],
    ['/manifest.webmanifest', 'application/manifest+json'],
  ];
  for (const [p, type] of files) {
    const res = await get(p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('content-type') || '', new RegExp(type.split('/')[1].split('+')[0]), p);
  }

  const og = await get('/og-image.png');
  assert.ok(Number(og.headers.get('content-length') || 0) > 20000, 'og-image باید تصویر واقعی باشد');

  const manifest = await get('/manifest.webmanifest');
  const parsed = JSON.parse(manifest.text);
  assert.equal(parsed.lang, 'fa-IR');
  assert.equal(parsed.dir, 'rtl');
  assert.ok(parsed.icons.length >= 3);

  const home = (await get('/')).text;
  assert.match(home, /<meta property="og:image" content="[^"]*og-image\.png"/);
  assert.match(home, /rel="manifest" href="\/manifest\.webmanifest"/);
});

/* ═══ ۷. مقاوم‌سازی ═══ */
test('تنظیمات مخرب باعث اجرای اسکریپت یا شکستن JSON-LD نمی‌شود', async () => {
  const prev = getSetting('clinic');
  setSetting('clinic', {
    ...prev,
    doctorName: 'دکتر ">><script>alert(1)</script>',
    address: '"><img src=x onerror=alert(1)>',
    about: '</script><script>alert(2)</script>',
  });
  try {
    for (const p of ['/', '/khadamat', '/tamas']) {
      const { text } = await get(p);
      assert.ok(!text.includes('<script>alert(1)'), `${p}: اسکریپت تزریق شد`);
      assert.ok(!text.includes('<script>alert(2)'), `${p}: اسکریپت در about اجرا شد`);
      const data = jsonLd(text);
      assert.ok(data, `${p}: JSON-LD شکست`);
    }
  } finally {
    setSetting('clinic', prev);
  }
});

test('هدر Host جعلی نمی‌تواند canonical را آلوده کند', async () => {
  // حالت ایمن: دامنهٔ تنظیم‌شده اولویت دارد
  const prevSeo = getSetting('seo');
  setSetting('seo', { ...prevSeo, siteUrl: 'https://drellyasi.ir' });
  try {
    const res = await get('/khadamat', { headers: { Host: 'evil.example.com' } });
    assert.ok(res.text.includes('href="https://drellyasi.ir/khadamat"'), 'canonical باید دامنهٔ تنظیم‌شده باشد');
    assert.ok(!res.text.includes('evil.example.com'), 'میزبان جعلی نباید در صفحه بیاید');
  } finally {
    setSetting('seo', prevSeo);
  }

  // تابع خالص: میزبان نامعتبر پذیرفته نمی‌شود
  assert.equal(sanitizeHost('evil<>.com'), '');
  assert.equal(sanitizeHost(''), '');
  assert.equal(sanitizeHost('a'.repeat(400)), '');
  assert.equal(sanitizeHost('مطب.ir'), '');
  assert.equal(sanitizeHost('clinic.example:4321'), 'clinic.example:4321');

  // فهرست میزبان‌های مجاز
  const before = config.allowedHosts.slice();
  config.allowedHosts.push('clinic.example');
  try {
    assert.equal(siteOrigin({ headers: { host: 'other.example' } }, { siteUrl: '' }), 'http://localhost');
    assert.equal(siteOrigin({ headers: { host: 'clinic.example' } }, { siteUrl: '' }), 'http://clinic.example');
  } finally {
    config.allowedHosts.length = 0;
    config.allowedHosts.push(...before);
  }
});

test('صفحهٔ پنل مدیریت و پاسخ‌های API با X-Robots-Tag مسدود می‌شوند', async () => {
  const admin = await get('/admin');
  assert.equal(admin.status, 200);
  assert.match(admin.headers.get('x-robots-tag') || '', /noindex/);

  const api = await get('/api/health');
  assert.equal(api.status, 200);
  assert.match(api.headers.get('x-robots-tag') || '', /noindex/);
});

test('حالت noindex کل سایت را از گوگل پنهان می‌کند', async () => {
  const prev = getSetting('seo');
  setSetting('seo', { ...prev, indexable: false });
  try {
    const home = (await get('/')).text;
    assert.match(home, /<meta name="robots" content="noindex, nofollow"/);
    for (const p of SERVICE_PATHS.slice(0, 2)) {
      const res = await get(p);
      assert.equal(res.status, 200, p);
      assert.match(res.text, /noindex, nofollow/, p);
    }
    const robots = await get('/robots.txt');
    assert.match(robots.text, /Disallow: \//);
    assert.ok(!/Sitemap:/.test(robots.text));
    const sitemap = await get('/sitemap.xml');
    assert.ok(!/<loc>/.test(sitemap.text));
  } finally {
    setSetting('seo', prev);
  }
});
