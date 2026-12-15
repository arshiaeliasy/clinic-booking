/**
 * سازنده‌های سئو: هد صفحه، داده‌های ساخت‌یافته (JSON-LD) و پوستهٔ HTML صفحات محتوایی.
 *
 * همهٔ این توابع «خالص» هستند و فقط از داده‌هایی که به آن‌ها داده می‌شود استفاده می‌کنند؛
 * به همین دلیل هم برای صفحهٔ اصلی (SPA) و هم برای صفحات محتوایی سمت سرور قابل استفاده‌اند.
 */
import { formatMinutes, toPersianDigits } from './jalali.js';

/* ۰ = شنبه … ۶ = جمعه  ←→  نام روزها در schema.org */
export const SCHEMA_DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

export const escapeAttr = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const clean = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** حذف کاراکترهای کنترلی و خطرناک از متن محتوایی */
export const cleanBody = (v, max = 6000) =>
  String(v ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, max);

/** آخرین تاریخ به‌روزرسانی تنظیمات (برای lastmod درخشان sitemap) */
export function settingsUpdatedAt() {
  return new Date().toISOString().slice(0, 10);
}

/** شکل‌های رایج نام پزشک: نام کامل، بدون لقب، و «دکتر + فامیل» */
export function nameVariants(doctorName) {
  const full = clean(doctorName, 60);
  if (!full) return [];
  const words = full.split(' ').filter(Boolean);
  const family = words.length > 1 ? words[words.length - 1] : '';
  return [...new Set([full, words.join(' '), family && `دکتر ${family}`].filter(Boolean))];
}

/* ─── گره‌های schema.org ─────────────────────────────────────────────────── */

export function postalAddress(clinic) {
  return {
    '@type': 'PostalAddress',
    streetAddress: clean(clinic.address, 200),
    addressLocality: clean(clinic.city, 60),
    addressRegion: 'آذربایجان غربی',
    addressCountry: 'IR',
  };
}

export function openingHoursSpecification(schedule) {
  const days = Array.isArray(schedule.workDays) ? schedule.workDays : [];
  const opens = formatMinutes(Number(schedule.startMinute) || 0);
  const closes = formatMinutes(Number(schedule.endMinute) || 0);
  return days
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    .map((d) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: `https://schema.org/${SCHEMA_DAYS[d]}`,
      opens,
      closes,
    }));
}

/** گرهٔ اصلی مطب (MedicalClinic + LocalBusiness) */
export function clinicNode(origin, { clinic, schedule, services, stats, reviews, image }) {
  const url = `${origin}/`;
  const node = {
    '@type': ['MedicalClinic', 'LocalBusiness'],
    '@id': `${url}#clinic`,
    name: `مطب ${clean(clinic.doctorName, 60)}`,
    alternateName: [
      ...nameVariants(clinic.doctorName),
      ...nameVariants(clinic.doctorName).map((n) => `مطب ${n}`),
    ],
    description: clean(clinic.about, 900),
    url,
    image: clean(image, 300) || `${origin}/og-image.png`,
    logo: `${origin}/favicon.svg`,
    inLanguage: 'fa-IR',
    medicalSpecialty: 'https://schema.org/Otolaryngologic',
    address: postalAddress(clinic),
    areaServed: [
      { '@type': 'City', name: clean(clinic.city, 60) },
      { '@type': 'AdministrativeArea', name: 'آذربایجان غربی' },
    ],
    openingHoursSpecification: openingHoursSpecification(schedule),
    availableService: (services || [])
      .slice(0, 12)
      .filter((s) => s.title)
      .map((s) => ({
        '@type': 'MedicalProcedure',
        name: clean(s.title, 80),
        description: clean(s.description, 200),
      })),
    employee: { '@id': `${url}#physician` },
    isAcceptingNewPatients: true,
  };

  const hasCoords = Number.isFinite(Number(clinic.latitude)) && Number.isFinite(Number(clinic.longitude));
  if (hasCoords) {
    node.geo = {
      '@type': 'GeoCoordinates',
      latitude: Number(clinic.latitude),
      longitude: Number(clinic.longitude),
    };
    node.hasMap = `https://www.google.com/maps?q=${Number(clinic.latitude)},${Number(clinic.longitude)}`;
  }
  if (clinic.phone) node.telephone = clean(clinic.phone, 30);

  const sameAs = [clinic.instagram, clinic.whatsapp]
    .map((v) => clean(v, 200))
    .filter(Boolean)
    .map((v) => (/^https?:\/\//i.test(v) ? v : `https://instagram.com/${v.replace(/^@/, '')}`));
  if (sameAs.length) node.sameAs = sameAs;

  if (stats?.count > 0) {
    node.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: stats.average,
      reviewCount: stats.count,
      bestRating: 5,
      worstRating: 1,
    };
    node.review = (reviews || []).slice(0, 5).map((r) => ({
      '@type': 'Review',
      author: { '@type': 'Person', name: r.author },
      datePublished: String(r.createdAt || '').slice(0, 10),
      reviewBody: clean(r.body, 600),
      reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5, worstRating: 1 },
    }));
  }

  return node;
}

export function physicianNode(origin, clinic) {
  const node = {
    '@type': 'Physician',
    '@id': `${origin}/#physician`,
    name: clean(clinic.doctorName, 60),
    alternateName: nameVariants(clinic.doctorName),
    jobTitle: `متخصص ${clean(clinic.specialty, 60).replace(/^متخصص\s*/, '')}`,
    medicalSpecialty: 'https://schema.org/Otolaryngologic',
    description: clean(clinic.tagline, 300),
    knowsLanguage: ['fa-IR', 'ku'],
    worksFor: { '@id': `${origin}/#clinic` },
    url: `${origin}/darbare`,
  };
  if (clinic.phone) node.telephone = clean(clinic.phone, 30);
  return node;
}

export function websiteNode(origin, title) {
  return {
    '@type': 'WebSite',
    '@id': `${origin}/#website`,
    url: `${origin}/`,
    name: clean(title, 200),
    inLanguage: 'fa-IR',
    publisher: { '@id': `${origin}/#clinic` },
  };
}

/**
 * گرهٔ صفحه.
 * @param {{origin:string, path:string, name:string, description:string, type?:string|string[], about?:object, breadcrumb?:object}} opts
 */
export function webPageNode({ origin, path, name, description, type = 'WebPage', about, breadcrumb, primaryImage, datePublished }) {
  const node = {
    '@type': type,
    '@id': `${origin}${path}#webpage`,
    url: `${origin}${path}`,
    name: clean(name, 200),
    description: clean(description, 400),
    inLanguage: 'fa-IR',
    isPartOf: { '@id': `${origin}/#website` },
    about: about || { '@id': `${origin}/#clinic` },
    publisher: { '@id': `${origin}/#clinic` },
  };
  if (breadcrumb) node.breadcrumb = { '@id': breadcrumb };
  if (primaryImage) node.primaryImageOfPage = { '@type': 'ImageObject', url: clean(primaryImage, 300) };
  if (datePublished) node.dateModified = datePublished;
  return node;
}

/** گرهٔ روش درمانی/خدمت */
export function medicalProcedureNode(origin, { path, name, description }) {
  return {
    '@type': 'MedicalProcedure',
    '@id': `${origin}${path}#procedure`,
    name: clean(name, 120),
    description: clean(description, 400),
    howPerformed: 'معاینهٔ تخصصی و تشخیص بالینی توسط پزشک',
    bodyLocation: 'گوش، حلق و بینی',
    preparation: 'همراه داشتن مدارک پزشکی قبلی مثل سی‌تی‌اسکن و شنوایی‌سنجی',
  };
}

export function faqNode(origin, items, { path = '/', id = 'faq' } = {}) {
  const list = (items || []).filter((f) => f?.q && f?.a).slice(0, 20);
  if (!list.length) return null;
  return {
    '@type': 'FAQPage',
    '@id': `${origin}${path}#${id}`,
    inLanguage: 'fa-IR',
    mainEntity: list.map((f) => ({
      '@type': 'Question',
      name: clean(f.q, 220),
      acceptedAnswer: { '@type': 'Answer', text: clean(f.a, 1200) },
    })),
  };
}

/** trail: [{ name, path }] — اولی خانه است */
export function breadcrumbNode(origin, trail, { path = '/' } = {}) {
  const items = (trail || []).filter((t) => t?.name);
  if (items.length < 2) return null;
  return {
    '@type': 'BreadcrumbList',
    '@id': `${origin}${path}#breadcrumb`,
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: clean(item.name, 120),
      item: `${origin}${item.path}`,
    })),
  };
}

export function collectionNode(origin, { path, name, description, items }) {
  return {
    '@type': 'CollectionPage',
    '@id': `${origin}${path}#collection`,
    url: `${origin}${path}`,
    name: clean(name, 200),
    description: clean(description, 400),
    inLanguage: 'fa-IR',
    isPartOf: { '@id': `${origin}/#website` },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: (items || []).length,
      itemListElement: (items || []).map((item, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: clean(item.title, 160),
        url: `${origin}${item.path}`,
      })),
    },
  };
}

/** JSON-LD به‌صورت تگ script امن (کاراکتر < خنثی می‌شود) */
export function jsonLdScript(nodes) {
  const list = (Array.isArray(nodes) ? nodes : [nodes]).filter(Boolean);
  if (!list.length) return '';
  const payload = { '@context': 'https://schema.org', '@graph': list };
  return `<script type="application/ld+json">${JSON.stringify(payload).replace(/</g, '\\u003c')}</script>`;
}

/* ─── هد صفحه ───────────────────────────────────────────────────────────── */

const PRELOAD_FONTS = [
  '/fonts/vazirmatn/vazirmatn-arabic-400-normal.woff2',
  '/fonts/vazirmatn/vazirmatn-arabic-700-normal.woff2',
];

/**
 * @param {{title:string, description:string, canonical:string, keywords?:string, image?:string,
 *          robots?:string, verification?:string, extra?:string[], jsonLd?:object[], ogType?:string,
 *          city?:string, latitude?:number, longitude?:number, preload?:boolean}} opts
 */
export function headTags({
  title,
  description,
  canonical,
  keywords = '',
  image = '',
  robots = 'index, follow, max-image-preview:large, max-snippet:-1',
  verification = '',
  extra = [],
  jsonLd = [],
  ogType = 'website',
  city = '',
  latitude = null,
  longitude = null,
  preload = true,
  publishedTime = '',
}) {
  const hasCoords = Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude));
  const tags = [
    `<title>${escapeAttr(title)}</title>`,
    `<meta name="description" content="${escapeAttr(description)}" />`,
    keywords ? `<meta name="keywords" content="${escapeAttr(clean(keywords, 700))}" />` : '',
    `<meta name="robots" content="${escapeAttr(robots)}" />`,
    verification ? `<meta name="google-site-verification" content="${escapeAttr(clean(verification, 200))}" />` : '',
    `<link rel="canonical" href="${escapeAttr(canonical)}" />`,
    '<link rel="alternate" hreflang="fa-IR" href="' + escapeAttr(canonical) + '" />',
    '<link rel="alternate" hreflang="x-default" href="' + escapeAttr(canonical) + '" />',
    `<meta property="og:type" content="${escapeAttr(ogType)}" />`,
    `<meta property="og:locale" content="fa_IR" />`,
    `<meta property="og:url" content="${escapeAttr(canonical)}" />`,
    `<meta property="og:title" content="${escapeAttr(title)}" />`,
    `<meta property="og:description" content="${escapeAttr(description)}" />`,
    image ? `<meta property="og:image" content="${escapeAttr(image)}" />` : '',
    image ? '<meta property="og:image:width" content="1200" />' : '',
    image ? '<meta property="og:image:height" content="630" />' : '',
    image ? '<meta property="og:image:alt" content="' + escapeAttr(title) + '" />' : '',
    publishedTime ? `<meta property="article:modified_time" content="${escapeAttr(publishedTime)}" />` : '',
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${escapeAttr(title)}" />`,
    `<meta name="twitter:description" content="${escapeAttr(description)}" />`,
    image ? `<meta name="twitter:image" content="${escapeAttr(image)}" />` : '',
    '<meta name="format-detection" content="telephone=no" />',
    city ? `<meta name="geo.placename" content="${escapeAttr(city)}" />` : '',
    hasCoords ? `<meta name="geo.position" content="${Number(latitude)};${Number(longitude)}" />` : '',
    hasCoords ? `<meta name="ICBM" content="${Number(latitude)}, ${Number(longitude)}" />` : '',
    ...(preload
      ? PRELOAD_FONTS.map(
          (href) =>
            `<link rel="preload" as="font" type="font/woff2" crossorigin href="${escapeAttr(href)}" />`
        )
      : []),
    ...extra,
    jsonLdScript(jsonLd),
  ].filter(Boolean);

  return tags.map((t) => `    ${t}`).join('\n');
}

/* ─── پوستهٔ HTML صفحات ─────────────────────────────────────────────────── */

const SPRITE_ICONS = {
  'i-pin': '<path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11z" /><circle cx="12" cy="10" r="2.6" />',
  'i-clock': '<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.2 2" />',
  'i-phone':
    '<path d="M6.5 3h3l1.5 4-2 1.5a12 12 0 0 0 6.5 6.5L17 13l4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4 5.2 2 2 0 0 1 6 3z" />',
  'i-calendar': '<rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M8 3v4M16 3v4M3 10h18" />',
  'i-check': '<path d="M20 6 9 17l-5-5" />',
  'i-check-circle': '<circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.5 2.5 4.5-5" />',
  'i-arrow-left': '<path d="M19 12H5m7-7-7 7 7 7" />',
  'i-arrow-right': '<path d="M5 12h14m-7-7 7 7-7 7" />',
  'i-chevron-left': '<path d="m14 6-6 6 6 6" />',
  'i-star': '<path d="m12 3.6 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.8l5.9-.9z" />',
  'i-chat': '<path d="M21 12a8 8 0 0 1-8 8H7l-4 3V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z" /><path d="M9 11h6M9 15h4" />',
  'i-alert': '<path d="M12 4 2.8 20h18.4z" /><path d="M12 10v4M12 17h.01" />',
  'i-user': '<circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" />',
  'i-stethoscope':
    '<path d="M6 3v6a4 4 0 0 0 8 0V3" /><path d="M10 13v3a5 5 0 0 0 10 0v-2" /><circle cx="20" cy="10" r="2.2" />',
  'i-moon': '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />',
  'i-sun':
    '<circle cx="12" cy="12" r="4.2" /><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6" />',
  'i-menu': '<path d="M4 7h16M4 12h16M4 17h16" />',
  'i-close': '<path d="M6 6l12 12M18 6 6 18" />',
  'i-shield': '<path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6z" /><path d="m9 12 2 2 4-4" />',
  'i-info': '<circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" />',
};

export const icon = (name, cls = 'icon') =>
  `<svg class="${cls}" aria-hidden="true"><use href="#${name}" /></svg>`;

export function sprite() {
  const symbols = Object.entries(SPRITE_ICONS)
    .map(([id, body]) => `<symbol id="${id}" viewBox="0 0 24 24">${body}</symbol>`)
    .join('');
  return `<svg width="0" height="0" style="position: absolute" aria-hidden="true"><defs>${symbols}</defs></svg>`;
}

/** منوی بالای صفحات محتوایی */
export function navHtml({ clinic, active = '', servicePages = [], t = null, lang = 'fa' }) {
  const tr = typeof t === 'function' ? t : (_key, fallback) => fallback;
  const prefix = lang === 'ku' ? '/ku' : '';
  const links = [
    ['/', tr('nav.home', 'خانه'), 'home'],
    [`${prefix}/khadamat`, tr('nav.services', 'خدمات'), 'services'],
    [`${prefix}/darbare`, tr('nav.about', 'دربارهٔ پزشک'), 'about'],
    [`${prefix}/soalat-motadavval`, tr('nav.faq', 'پرسش‌های متداول'), 'faq'],
    [`${prefix}/tamas`, tr('nav.contact', 'تماس و آدرس'), 'contact'],
  ];
  const dropdown = servicePages.length
    ? `<div class="nav-drop">
         <button type="button" class="nav-link nav-drop-toggle" aria-expanded="false" aria-haspopup="true">
           خدمات تخصصی ${icon('chevron-left', 'icon icon-sm')}
         </button>
         <div class="nav-drop-menu">
           ${servicePages
             .map(
               (p) =>
                 `<a href="${escapeAttr(p.path)}"><b>${escapeAttr(p.title)}</b><span>${escapeAttr(p.short)}</span></a>`
             )
             .join('')}
         </div>
       </div>`
    : '';

  return `<header class="nav" id="nav">
    <div class="container nav-inner">
      <a href="/" class="brand" aria-label="صفحه اصلی">
        <span class="brand-mark"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 4v16M4 12h16" /></svg></span>
        <span class="brand-text">
          <span class="brand-name">${escapeAttr(clinic.doctorName)}</span>
          <span class="brand-role">${escapeAttr(clinic.specialty)}</span>
        </span>
      </a>
      <nav class="nav-links" aria-label="منوی اصلی">
        ${links
          .map(
            ([href, label, key]) =>
              `<a class="nav-link${active === key ? ' is-current' : ''}" href="${href}"${
                active === key ? ' aria-current="page"' : ''
              }>${label}</a>`
          )
          .join('')}
        ${dropdown}
      </nav>
      <div class="nav-actions">
        <button class="theme-toggle" data-theme-toggle type="button" aria-label="تغییر تم">
          <svg class="icon-moon" aria-hidden="true"><use href="#i-moon" /></svg>
          <svg class="icon-sun" aria-hidden="true"><use href="#i-sun" /></svg>
        </button>
        <a href="/#booking" class="btn btn-primary btn-sm">${icon('i-calendar')} رزرو نوبت</a>
        <button class="btn btn-ghost btn-icon nav-toggle" id="navToggle" aria-label="منو" aria-expanded="false">
          ${icon('i-menu')}
        </button>
      </div>
    </div>
    <div class="mobile-menu" id="mobileMenu">
      <div class="container">
        ${links.map(([href, label]) => `<a href="${href}">${label}</a>`).join('')}
        <a href="/#booking">رزرو نوبت آنلاین</a>
        <a href="/#reviews">نظرات بیماران</a>
        <a href="/#account">نوبت‌های من</a>
      </div>
    </div>
  </header>`;
}

/** فوتر مشترک با لینک‌های داخلی به همهٔ صفحات (کمک به خزش گوگل) */
export function footerHtml({ clinic, schedule, servicePages = [], hoursLabel = '', daysLabel = '' }) {
  return `<footer class="footer">
    <div class="container">
      <div class="footer-grid">
        <div>
          <div class="brand" style="margin-bottom:12px">
            <span class="brand-mark"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 4v16M4 12h16" /></svg></span>
            <span class="brand-text">
              <span class="brand-name">${escapeAttr(clinic.doctorName)}</span>
              <span class="brand-role">${escapeAttr(clinic.specialty)}</span>
            </span>
          </div>
          <p>${escapeAttr(clinic.tagline)}</p>
        </div>
        <div>
          <h2 class="footer-head">صفحات سایت</h2>
          <div class="footer-links">
            <a href="/">صفحهٔ اصلی</a>
            <a href="/khadamat">خدمات تخصصی</a>
            <a href="/darbare">دربارهٔ پزشک</a>
            <a href="/soalat-motadavval">پرسش‌های متداول</a>
            <a href="/tamas">تماس و آدرس مطب</a>
            <a href="/#booking">رزرو نوبت آنلاین</a>
            <a href="/#reviews">نظرات بیماران</a>
          </div>
        </div>
        <div>
          <h2 class="footer-head">خدمات</h2>
          <div class="footer-links">
            ${servicePages
              .slice(0, 8)
              .map((p) => `<a href="${escapeAttr(p.path)}">${escapeAttr(p.title)}</a>`)
              .join('')}
          </div>
        </div>
        <div>
          <h2 class="footer-head">اطلاعات تماس</h2>
          <ul>
            <li>${escapeAttr(clinic.address)}</li>
            <li>${escapeAttr(daysLabel)}${hoursLabel ? `، ${escapeAttr(hoursLabel)}` : ''}</li>
            ${clinic.phone ? `<li>تلفن: ${escapeAttr(clinic.phone)}</li>` : ''}
          </ul>
        </div>
      </div>
      <div class="footer-bottom">
        <span>© ${escapeAttr(clinic.doctorName)} — همهٔ حقوق محفوظ است.</span>
        <span>مطب تخصصی ${escapeAttr(clinic.specialty)} در ${escapeAttr(clinic.city)}</span>
      </div>
    </div>
  </footer>`;
}

/**
 * پوستهٔ کامل یک صفحهٔ محتوایی.
 * @param {{head:string, body:string, clinic:object, schedule:object, servicePages:Array,
 *          active?:string, hoursLabel?:string, daysLabel?:string, bodyClass?:string, mainId?:string}} opts
 */
export function renderDocument({
  head,
  body,
  clinic,
  schedule,
  servicePages = [],
  active = '',
  hoursLabel = '',
  daysLabel = '',
  bodyClass = '',
  mainId = 'main-content',
  lang = 'fa',
  dir = 'rtl',
  t = null,
}) {
  return `<!DOCTYPE html>
<html lang="${escapeAttr(lang)}" dir="${escapeAttr(dir)}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
${head}
    <meta name="theme-color" content="#070c18" media="(prefers-color-scheme: dark)" />
    <meta name="theme-color" content="#f4f7fd" media="(prefers-color-scheme: light)" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <script src="/js/theme-boot.js"></script>
    <link rel="stylesheet" href="/css/base.css" />
    <link rel="stylesheet" href="/css/site.css" />
    <link rel="stylesheet" href="/css/pages.css" />
    <link rel="stylesheet" href="/css/animations.css" />
  </head>
  <body${bodyClass ? ` class="${escapeAttr(bodyClass)}"` : ''}>
    <a class="skip-link" href="#${escapeAttr(mainId)}">${t ? t('action.more', 'پرش به محتوا') : 'پرش به محتوای اصلی'}</a>
    ${sprite()}
    ${navHtml({ clinic, active, servicePages, t, lang })}
    <main id="${escapeAttr(mainId)}">
${body}
    </main>
    ${footerHtml({ clinic, schedule, servicePages, hoursLabel, daysLabel, t })}
    <div class="toast-stack" id="toastStack" role="status" aria-live="polite"></div>
    <script type="module" src="/js/site/pages.js"></script>
  </body>
</html>`;
}

/** ساعات کاری و روزها به‌صورت متن فارسی (با ارقام فارسی) */
export function scheduleLabels(schedule) {
  const fmt = (m) => toPersianDigits(formatMinutes(Number(m) || 0));
  const hoursLabel = `${fmt(schedule.startMinute)} تا ${fmt(schedule.endMinute)}`;
  const names = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
  const set = new Set(schedule.workDays || []);
  const standard = [0, 1, 2, 3, 4, 5];
  const daysLabel =
    standard.every((d) => set.has(d)) && set.size === 6
      ? 'شنبه تا پنجشنبه'
      : (schedule.workDays || [])
          .slice()
          .sort((a, b) => a - b)
          .map((d) => names[d])
          .join('، ');
  return { hoursLabel, daysLabel };
}
