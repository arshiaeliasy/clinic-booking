/**
 * سئو: تولید تگ‌های متا، داده‌های ساخت‌یافته (JSON-LD)، robots.txt و sitemap.xml
 * از روی همان تنظیماتی که در پنل مدیریت ویرایش می‌شوند.
 *
 * هدف: وقتی کسی «مطب دکتر الیاسی» را در گوگل جست‌وجو می‌کند، گوگل بتواند
 * نام، تخصص، آدرس، تلفن، ساعات کاری و امتیاز بیماران را از همین صفحه بخواند.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getSetting } from '../db.js';
import { isSecureRequest } from './http.js';
import { reviewStats, listPublicReviews, createdLabel } from './reviews.js';
import {
  escapeAttr,
  clean,
  clinicNode,
  physicianNode,
  websiteNode,
  faqNode,
  headTags,
} from './seo-schema.js';

export { escapeAttr, clean };

const SEO_START = '<!-- SEO:START -->';
const SEO_END = '<!-- SEO:END -->';
const FAQ_START = '<!-- FAQ:START -->';
const FAQ_END = '<!-- FAQ:END -->';
const LINKS_START = '<!-- LINKS:START -->';
const LINKS_END = '<!-- LINKS:END -->';

let cachedHtml = null;
let cachedMtime = -1;

function readIndexHtml() {
  const file = path.join(config.publicDir, 'index.html');
  const stat = fs.statSync(file);
  if (!cachedHtml || stat.mtimeMs !== cachedMtime) {
    cachedHtml = fs.readFileSync(file, 'utf8');
    cachedMtime = stat.mtimeMs;
  }
  return cachedHtml;
}

/** نام میزبان معتبر (ضد Host header injection در canonical و sitemap) */
export function sanitizeHost(host) {
  const value = String(host || '').trim().toLowerCase();
  if (!value || value.length > 190) return '';
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/.test(value)) return '';
  return value;
}

/**
 * آدرس پایهٔ سایت.
 * اول از تنظیمات («تنظیمات مطب → سئو → دامنهٔ نهایی»)، بعد از هدر میزبان درخواست.
 * اگر متغیر محیطی ALLOWED_HOSTS تعیین شده باشد، فقط همان میزبان‌ها پذیرفته می‌شوند تا
 * مهاجم نتواند با هدر جعلی، آدرس canonical و sitemap را آلوده کند.
 */
export function siteOrigin(req, seo = getSetting('seo')) {
  const configured = clean(seo.siteUrl, 200).replace(/\/+$/, '');
  if (/^https?:\/\/[^\s]+$/i.test(configured)) return configured;

  const host = sanitizeHost(req?.headers?.host);
  if (!host) return 'http://localhost';

  if (config.allowedHosts.length && !config.allowedHosts.includes(host)) {
    return config.publicOrigin || 'http://localhost';
  }
  const proto = isSecureRequest(req) ? 'https' : 'http';
  return `${proto}://${host}`;
}

/**
 * آدرس پایهٔ عمومی سایت (برای لینک‌های داخل پیامک).
 * اول دامنهٔ تنظیم‌شده، بعد PUBLIC_ORIGIN و در نهایت آدرس محلی.
 */
export function publicBaseUrl() {
  const seo = getSetting('seo');
  const configured = clean(seo.siteUrl, 200).replace(/\/+$/, '');
  if (/^https?:\/\/[^\s]+$/i.test(configured)) return configured;
  if (config.publicOrigin) return config.publicOrigin;
  const host = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
  return `http://${host}:${config.port}`;
}

/** تصویر پیش‌نمایش پیش‌فرض (اگر ساخته شده باشد) */export function defaultOgImage(origin, seo = getSetting('seo')) {
  const custom = clean(seo.ogImage, 300);
  if (custom) return custom;
  try {
    if (fs.existsSync(path.join(config.publicDir, 'og-image.png'))) return `${origin}/og-image.png`;
  } catch {
    /* noop */
  }
  return `${origin}/favicon.svg`;
}

/** متنی که در نتایج گوگل زیر عنوان نمایش داده می‌شود */
export function metaDescription(clinic) {
  const parts = [
    `${clean(clinic.doctorName, 60)}، ${clean(clinic.specialty, 60)} در ${clean(clinic.city, 40)}`,
    clean(clinic.address, 90),
    'رزرو نوبت آنلاین، ساعت کاری، آدرس روی نقشه و مسیریابی',
  ].filter(Boolean);
  return clean(parts.join(' — '), 300);
}

export function metaTitle(clinic) {
  return `مطب ${clean(clinic.doctorName, 60)} | ${clean(clinic.specialty, 60)} ${clean(clinic.city, 40)} | رزرو نوبت آنلاین`;
}

/** گراف داده‌های ساخت‌یافتهٔ صفحهٔ اصلی — قلب سئوی محلی */
export function buildStructuredData({ origin, clinic, schedule, services, seo, stats, reviews }) {
  const graph = [
    clinicNode(origin, {
      clinic: { ...clinic, about: clean(clinic.about, 900) || metaDescription(clinic) },
      schedule,
      services,
      stats,
      reviews,
      image: defaultOgImage(origin, seo),
    }),
    physicianNode(origin, clinic),
    websiteNode(origin, metaTitle(clinic)),
  ];

  const faq = faqNode(origin, seo.faq, { path: '/', id: 'faq' });
  if (faq) graph.push(faq);

  return { '@context': 'https://schema.org', '@graph': graph };
}

/** تگ‌هایی که داخل بلوک SEO:START … SEO:END قرار می‌گیرند */
export function buildSeoHead(req) {
  const clinic = getSetting('clinic');
  const schedule = getSetting('schedule');
  const services = getSetting('services');
  const seo = getSetting('seo');
  const origin = siteOrigin(req, seo);
  const url = `${origin}/`;
  const indexable = seo.indexable !== false;

  const stats = reviewStats();
  const { reviews } = listPublicReviews({ limit: 5 });

  const title = metaTitle(clinic);
  const description = metaDescription(clinic);
  const jsonLd = buildStructuredData({ origin, clinic, schedule, services, seo, stats, reviews });

  const head = headTags({
    title,
    description,
    canonical: url,
    keywords: seo.keywords,
    image: defaultOgImage(origin, seo),
    verification: seo.googleVerification,
    robots: indexable ? undefined : 'noindex, nofollow',
    ogType: 'website',
    city: clinic.city,
    latitude: clinic.latitude,
    longitude: clinic.longitude,
    extra: [
      `<meta name="author" content="${escapeAttr(clinic.doctorName)}" />`,
      '<meta name="geo.region" content="IR-04" />',
      `<meta property="og:site_name" content="${escapeAttr(`مطب ${clinic.doctorName}`)}" />`,
    ],
    jsonLd: Array.isArray(jsonLd?.['@graph']) ? jsonLd['@graph'] : [jsonLd],
  });

  return { head, origin, title, description };
}

/** فهرست لینک‌های داخلی که در فوتر صفحهٔ اصلی تزریق می‌شود (کمک به خزش گوگل) */
export function renderFooterLinks(links = []) {
  if (!links.length) return '';
  const services = links
    .map(
      (p) =>
        `                <a href="${escapeAttr(p.path)}">${escapeAttr(p.title)}</a>`
    )
    .join('\n');
  return `              <h2 class="footer-head">خدمات تخصصی</h2>
              <div class="footer-links">
${services}
              </div>
              <h2 class="footer-head" style="margin-top:14px">صفحه‌های سایت</h2>
              <div class="footer-links">
                <a href="/khadamat">فهرست خدمات</a>
                <a href="/maghalat">مقالات آموزشی</a>
                <a href="/darbare">دربارهٔ پزشک</a>
                <a href="/soalat-motadavval">پرسش‌های متداول</a>
                <a href="/tamas">آدرس و تماس</a>
              </div>`;
}

/** پرسش‌های متداول — سمت سرور در HTML قرار می‌گیرد تا گوگل بدون اجرای جاوااسکریپت هم آن را ببیند */
export function renderFaqHtml() {
  const seo = getSetting('seo');
  const faq = (seo.faq || []).filter((f) => f?.q && f?.a);
  if (!faq.length) {
    return '            <p class="field-hint">پرسش‌های متداول به‌زودی در همین بخش منتشر می‌شود.</p>';
  }
  return faq
    .map(
      (f, i) =>
        `            <details class="faq-item"${i === 0 ? ' open' : ''}>\n` +
        `              <summary>${escapeAttr(f.q)}</summary>\n` +
        `              <p>${escapeAttr(f.a)}</p>\n` +
        `            </details>`
    )
    .join('\n');
}

/**
 * صفحهٔ اصلی با تگ‌های سئوی تازه.
 * @param {import('node:http').IncomingMessage} req
 * @param {Array<{path:string,title:string}>} [links] لینک صفحات خدمات برای فوتر
 */
export function renderIndexHtml(req, links = []) {
  const { head } = buildSeoHead(req);
  let html = readIndexHtml();
  const start = html.indexOf(SEO_START);
  const end = html.indexOf(SEO_END);
  if (start !== -1 && end > start) {
    html = html.slice(0, start + SEO_START.length) + '\n' + head + '\n    ' + html.slice(end);
  } else {
    // اگر نشانه‌ها نبودند، قبل از </head> درج می‌کنیم
    html = html.replace('</head>', `${head}\n  </head>`);
  }

  const faqStart = html.indexOf(FAQ_START);
  const faqEnd = html.indexOf(FAQ_END);
  if (faqStart !== -1 && faqEnd > faqStart) {
    html = html.slice(0, faqStart + FAQ_START.length) + '\n' + renderFaqHtml() + '\n            ' + html.slice(faqEnd);
  }

  const linksStart = html.indexOf(LINKS_START);
  const linksEnd = html.indexOf(LINKS_END);
  if (linksStart !== -1 && linksEnd > linksStart && links.length) {
    html = html.slice(0, linksStart + LINKS_START.length) + '\n' + renderFooterLinks(links) + '\n            ' + html.slice(linksEnd);
  }

  return html;
}

/** robots.txt پویا — با آدرس کامل sitemap */
export function renderRobots(req) {
  const seo = getSetting('seo');
  const origin = siteOrigin(req, seo);
  if (seo.indexable === false) {
    return ['# سایت آزمایشی است و نمایه‌سازی خاموش شده', 'User-agent: *', 'Disallow: /', ''].join('\n');
  }
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    'Disallow: /js/admin/',
    '',
    '# نقشهٔ سایت با همهٔ صفحه‌های خدمات و پرسش‌های متداول',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

/**
 * sitemap.xml — شامل صفحهٔ اصلی، صفحات خدمات، پرسش‌های متداول و تماس.
 * @param {import('node:http').IncomingMessage} req
 * @param {Array<{path:string, changefreq?:string, priority?:string, lastmod?:string}>} [entries]
 */
export function renderSitemap(req, entries) {
  const seo = getSetting('seo');
  const origin = siteOrigin(req, seo);
  const today = new Date().toISOString().slice(0, 10);

  if (seo.indexable === false) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>\n';
  }

  const list = (Array.isArray(entries) && entries.length ? entries : [{ path: '/' }]).map((e) => ({
    loc: `${origin}${e.path === '/' ? '/' : e.path}`,
    changefreq: e.changefreq || 'weekly',
    priority: typeof e.priority === 'number' ? e.priority.toFixed(1) : e.priority || '0.8',
    lastmod: e.lastmod || today,
  }));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...list.map(
      (u) =>
        `  <url><loc>${escapeAttr(u.loc)}</loc><lastmod>${u.lastmod}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`
    ),
    '</urlset>',
    '',
  ].join('\n');
}

/** خلاصهٔ وضعیت سئو برای نمایش در پنل مدیریت */
export function seoReport(req) {
  const clinic = getSetting('clinic');
  const seo = getSetting('seo');
  const origin = siteOrigin(req, seo);
  const stats = reviewStats();
  const faq = (seo.faq || []).filter((f) => f?.q && f?.a);

  const checks = [
    {
      key: 'title',
      label: 'عنوان صفحه شامل نام پزشک و تخصص است',
      ok:
        metaTitle(clinic).includes(clinic.doctorName || '\u0000') &&
        metaTitle(clinic).includes(clinic.specialty || '\u0000'),
    },
    { key: 'description', label: 'توضیح متا نوشته شده است', ok: metaDescription(clinic).length > 80 },
    { key: 'address', label: 'آدرس مطب ثبت شده است', ok: Boolean(clinic.address) },
    { key: 'phone', label: 'شمارهٔ تلفن مطب ثبت شده است', ok: Boolean(clinic.phone) },
    {
      key: 'coords',
      label: 'مختصات جغرافیایی مطب ثبت شده است',
      ok: Number.isFinite(Number(clinic.latitude)) && Number.isFinite(Number(clinic.longitude)),
    },
    { key: 'hours', label: 'ساعات کاری مشخص است', ok: (getSetting('schedule').workDays || []).length > 0 },
    { key: 'faq', label: 'پرسش‌های متداول نوشته شده است', ok: faq.length >= 3 },
    { key: 'siteUrl', label: 'دامنهٔ نهایی سایت ثبت شده است', ok: Boolean(seo.siteUrl) },
    {
      key: 'verification',
      label: 'کد تأیید Google Search Console ثبت شده است',
      ok: Boolean(seo.googleVerification),
    },
    { key: 'reviews', label: 'حداقل ۵ نظر تأییدشده در سایت هست', ok: stats.count >= 5 },
    { key: 'indexable', label: 'نمایه‌سازی گوگل فعال است', ok: seo.indexable !== false },
  ];

  return {
    origin,
    canonical: `${origin}/`,
    title: metaTitle(clinic),
    description: metaDescription(clinic),
    stats,
    faqCount: faq.length,
    checks,
    score: Math.round((checks.filter((c) => c.ok).length / checks.length) * 100),
    sitemap: `${origin}/sitemap.xml`,
    robots: `${origin}/robots.txt`,
    previewDate: createdLabel(new Date().toISOString()),
  };
}
