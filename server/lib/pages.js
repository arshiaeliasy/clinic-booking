/**
 * صفحات محتوایی سئو — سمت سرور رندر می‌شوند تا گوگل بدون اجرای جاوااسکریپت
 * عنوان، متن کامل، مسیر (breadcrumb) و داده‌های ساخت‌یافته را ببیند.
 *
 * نشانی‌ها:
 *   /                     صفحهٔ اصلی (SPA)
 *   /khadamat             فهرست خدمات
 *   /khadamat/<slug>      ۸ صفحهٔ خدمات
 *   /soalat-motadavval    پرسش‌های متداول (همه)
 *   /tamas                تماس، آدرس و نقشه
 *   /darbare              دربارهٔ پزشک و مطب
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getSetting } from '../db.js';
import { reviewStats, listPublicReviews } from './reviews.js';
import { siteOrigin, defaultOgImage, metaTitle, metaDescription } from './seo.js';
import {
  escapeAttr,
  clean,
  cleanBody,
  headTags,
  renderDocument,
  breadcrumbNode,
  webPageNode,
  medicalProcedureNode,
  faqNode,
  clinicNode,
  physicianNode,
  websiteNode,
  collectionNode,
  scheduleLabels,
  icon,
  settingsUpdatedAt,
} from './seo-schema.js';

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/;

const CONTENT_TTL_MS = 60_000;
let contentCache = { at: 0, list: [] };

/* ─── بارگذاری و اعتبارسنجی محتوای صفحات ─────────────────────────────────── */

function sanitizePage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const slug = String(raw.slug || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug)) return null;

  const serviceKey = String(raw.serviceKey || '').replace(/[^a-z0-9_-]/gi, '');
  const title = clean(raw.title, 120);
  const h1 = clean(raw.h1, 140) || title;
  if (!title || !h1) return null;

  const sections = (Array.isArray(raw.sections) ? raw.sections : [])
    .slice(0, 8)
    .map((s) => ({
      heading: clean(s?.heading, 140),
      body: (Array.isArray(s?.body) ? s.body : [])
        .slice(0, 6)
        .map((p) => cleanBody(p, 1200))
        .filter(Boolean),
    }))
    .filter((s) => s.heading && s.body.length);

  const faq = (Array.isArray(raw.faq) ? raw.faq : [])
    .slice(0, 10)
    .map((f) => ({ q: clean(f?.q, 220), a: clean(f?.a, 1200) }))
    .filter((f) => f.q && f.a);

  const whenToSeeDoctor = (Array.isArray(raw.whenToSeeDoctor) ? raw.whenToSeeDoctor : [])
    .slice(0, 8)
    .map((x) => clean(x, 220))
    .filter(Boolean);

  return {
    slug,
    path: `/khadamat/${slug}`,
    serviceKey,
    title,
    h1,
    metaDescription: clean(raw.metaDescription, 300),
    keywords: (Array.isArray(raw.keywords) ? raw.keywords : []).slice(0, 10).map((k) => clean(k, 60)).filter(Boolean),
    summary: cleanBody(raw.summary, 700),
    sections,
    faq,
    whenToSeeDoctor,
  };
}

/** محتوای صفحات خدمات (با کش کوتاه‌مدت تا فایل تازه بماند) */
export async function loadServiceContent() {
  if (contentCache.list.length && Date.now() - contentCache.at < CONTENT_TTL_MS) return contentCache.list;
  let list = [];
  try {
    const file = path.join(config.root, 'server', 'content', 'services.js');
    if (fs.existsSync(file)) {
      const mod = await import(`file://${file.replace(/\\/g, '/')}`);
      list = (Array.isArray(mod?.SERVICE_PAGES) ? mod.SERVICE_PAGES : []).map(sanitizePage).filter(Boolean);
    }
  } catch (err) {
    console.error('[pages] بارگذاری محتوای خدمات ناموفق بود:', err?.message || err);
    list = [];
  }
  // یکتا کردن slug
  const seen = new Set();
  list = list.filter((p) => (seen.has(p.slug) ? false : (seen.add(p.slug), true)));
  contentCache = { at: Date.now(), list };
  return list;
}

/** محتوای خدمات + عنوان‌های قابل ویرایش از تنظیمات پنل */
export async function servicePages() {
  const content = await loadServiceContent();
  const settings = getSetting('services') || [];
  return content.map((page) => {
    const s = settings.find((x) => x.key === page.serviceKey);
    return {
      ...page,
      settingTitle: s?.title || '',
      short: page.summary.split(/[.،؛]/)[0]?.slice(0, 80) || page.title,
    };
  });
}

/* ─── دادهٔ مشترک صفحه ───────────────────────────────────────────────────── */

function siteData(req) {
  const clinic = getSetting('clinic');
  const schedule = getSetting('schedule');
  const services = getSetting('services');
  const seo = getSetting('seo');
  const origin = siteOrigin(req, seo);
  const { hoursLabel, daysLabel } = scheduleLabels(schedule);
  const stats = reviewStats();
  const { reviews } = listPublicReviews({ limit: 5 });
  return {
    clinic,
    schedule,
    services,
    seo,
    origin,
    hoursLabel,
    daysLabel,
    stats,
    reviews,
    indexable: seo.indexable !== false,
    image: defaultOgImage(origin, seo),
    lastmod: settingsUpdatedAt(),
  };
}

function baseGraph(data, { path, name, description, type, about, crumbs, faq, extra = [] }) {
  const { origin, clinic, schedule, services, stats, reviews, image } = data;
  const breadcrumb = breadcrumbNode(origin, crumbs, { path });
  const nodes = [
    clinicNode(origin, { clinic, schedule, services, stats, reviews, image }),
    physicianNode(origin, clinic),
    websiteNode(origin, metaTitle(clinic)),
    webPageNode({
      origin,
      path,
      name,
      description,
      type,
      about,
      breadcrumb: breadcrumb ? breadcrumb['@id'] : null,
      primaryImage: image,
      datePublished: data.lastmod,
    }),
    breadcrumb,
    ...extra,
  ];
  const faqNodeObj = faqNode(origin, faq, { path, id: 'faq' });
  if (faqNodeObj) nodes.push(faqNodeObj);
  return nodes.filter(Boolean);
}

function crumbsHtml(crumbs) {
  return `<nav class="crumbs" aria-label="مسیر صفحه"><ol>${crumbs
    .map((c, i) =>
      i === crumbs.length - 1
        ? `<li aria-current="page">${escapeAttr(c.name)}</li>`
        : `<li><a href="${escapeAttr(c.path)}">${escapeAttr(c.name)}</a></li>`
    )
    .join('')}</ol></nav>`;
}

function ctaCard(data, { title = 'رزرو نوبت آنلاین' } = {}) {
  const { clinic, hoursLabel, daysLabel } = data;
  const coords =
    Number.isFinite(Number(clinic.latitude)) && Number.isFinite(Number(clinic.longitude))
      ? `${Number(clinic.latitude)},${Number(clinic.longitude)}`
      : '';
  const mapQuery = coords || encodeURIComponent([clinic.address, clinic.city].filter(Boolean).join('، '));
  return `<aside class="doc-side">
    <div class="side-card">
      <div class="side-card-title">${icon('i-calendar')} ${escapeAttr(title)}</div>
      <p class="side-card-text">برای کوتاه‌شدن زمان انتظار، پیش از مراجعه نوبت خود را آنلاین رزرو کنید.</p>
      <a class="btn btn-primary btn-block" href="/#booking">رزرو نوبت آنلاین</a>
      <a class="btn btn-block" href="/tamas" style="margin-top:8px">آدرس و مسیریابی</a>
    </div>
    <div class="side-card">
      <div class="side-card-title">${icon('i-info')} اطلاعات مطب</div>
      <div class="mini-row"><span>ساعت کاری</span><b>${escapeAttr(hoursLabel)}</b></div>
      <div class="mini-row"><span>روزهای فعال</span><b>${escapeAttr(daysLabel)}</b></div>
      <div class="mini-row"><span>شهر</span><b>${escapeAttr(clinic.city)}</b></div>
      ${clinic.phone ? `<div class="mini-row"><span>تلفن</span><b dir="ltr">${escapeAttr(clinic.phone)}</b></div>` : ''}
      <div class="mini-row"><span>آدرس</span><b class="side-address">${escapeAttr(clinic.address)}</b></div>
      <div class="side-actions">
        <a class="btn btn-sm" href="https://www.google.com/maps/dir/?api=1&destination=${escapeAttr(mapQuery)}" target="_blank" rel="noopener noreferrer">مسیریابی گوگل</a>
        ${
          coords
            ? `<a class="btn btn-sm" href="https://waze.com/ul?ll=${escapeAttr(coords)}&navigate=yes" target="_blank" rel="noopener noreferrer">Waze</a>`
            : ''
        }
      </div>
    </div>
  </aside>`;
}

function faqBlock(items, { heading = 'پرسش‌های متداول' } = {}) {
  const list = (items || []).filter((f) => f?.q && f?.a);
  if (!list.length) return '';
  return `<h2 id="faq">${escapeAttr(heading)}</h2>
      <div class="faq-list">
        ${list
          .map(
            (f, i) =>
              `<details class="faq-item"${i === 0 ? ' open' : ''}><summary>${escapeAttr(f.q)}</summary><p>${escapeAttr(
                f.a
              )}</p></details>`
          )
          .join('')}
      </div>`;
}

function disclaimer() {
  return `<p class="doc-note">${icon('i-alert')} این مطلب فقط جنبهٔ آموزشی دارد و جای معاینهٔ حضوری پزشک را نمی‌گیرد.
      برای تشخیص و درمان، حتماً با پزشک متخصص مشورت کنید.</p>`;
}

/* ─── رندر صفحه‌ها ───────────────────────────────────────────────────────── */

function renderServiceShell(data, { title, description, path, crumbs, jsonLd, body, active, keywords }) {
  const head = headTags({
    title,
    description,
    canonical: `${data.origin}${path}`,
    keywords,
    image: data.image,
    robots: data.indexable ? undefined : 'noindex, nofollow',
    verification: data.seo.googleVerification,
    city: data.clinic.city,
    latitude: data.clinic.latitude,
    longitude: data.clinic.longitude,
    jsonLd,
  });
  return renderDocument({
    head,
    body,
    clinic: data.clinic,
    schedule: data.schedule,
    servicePages: data.servicePages,
    active,
    hoursLabel: data.hoursLabel,
    daysLabel: data.daysLabel,
  });
}

async function renderServicesIndex(req, data) {
  const pages = await servicePages();
  const path = '/khadamat';
  const title = `خدمات تخصصی گوش، حلق و بینی در ${data.clinic.city} | ${data.clinic.doctorName}`;
  const description = clean(
    `فهرست خدمات مطب ${data.clinic.doctorName}: جراحی بینی، سینوزیت، بیماری‌های گوش، شنوایی و وزوز، لوزه و آدنوئید، حنجره، آلرژی و خروپف — همراه با توضیح هر خدمت و امکان رزرو نوبت آنلاین.`,
    300
  );
  const crumbs = [
    { name: 'خانه', path: '/' },
    { name: 'خدمات', path },
  ];

  const cards = pages
    .map(
      (p) => `<article class="svc-card">
        <h2 class="svc-card-title"><a href="${escapeAttr(p.path)}">${escapeAttr(p.h1)}</a></h2>
        <p>${escapeAttr(p.summary)}</p>
        <a class="svc-card-more" href="${escapeAttr(p.path)}">توضیح کامل ${icon('i-arrow-left', 'icon icon-sm')}</a>
      </article>`
    )
    .join('');

  const body = `<section class="doc-hero">
      <div class="container">
        ${crumbsHtml(crumbs)}
        <span class="eyebrow">${icon('i-stethoscope')} خدمات تخصصی</span>
        <h1>خدمات درمانی مطب ${escapeAttr(data.clinic.doctorName)}</h1>
        <p class="doc-lead">${escapeAttr(description)}</p>
      </div>
    </section>
    <section class="section">
      <div class="container doc-layout">
        <article class="doc-body">
          <div class="svc-grid">${cards}</div>
          ${disclaimer()}
        </article>
        ${ctaCard(data)}
      </div>
    </section>`;

  const jsonLd = baseGraph(data, {
    path,
    name: title,
    description,
    type: 'CollectionPage',
    crumbs,
    extra: [
      collectionNode(data.origin, {
        path,
        name: title,
        description,
        items: pages.map((p) => ({ title: p.h1, path: p.path })),
      }),
    ],
  });

  return {
    html: renderServiceShell(data, { title, description, path, crumbs, jsonLd, body, active: 'services' }),
    path,
  };
}

async function renderServicePage(req, data, page) {
  const path = page.path;
  const title = page.title;
  const description = page.metaDescription || page.summary.slice(0, 200);
  const crumbs = [
    { name: 'خانه', path: '/' },
    { name: 'خدمات', path: '/khadamat' },
    { name: page.h1, path },
  ];

  const toc = page.sections
    .map((s, i) => `<li><a href="#s${i + 1}">${escapeAttr(s.heading)}</a></li>`)
    .join('');

  const sectionsHtml = page.sections
    .map(
      (s, i) => `<section class="doc-section">
        <h2 id="s${i + 1}">${escapeAttr(s.heading)}</h2>
        ${s.body.map((p) => `<p>${escapeAttr(p)}</p>`).join('')}
      </section>`
    )
    .join('');

  const redFlags = page.whenToSeeDoctor.length
    ? `<section class="doc-section">
        <h2 id="when">چه زمانی باید به پزشک مراجعه کرد؟</h2>
        <ul class="warn-list">${page.whenToSeeDoctor
          .map((x) => `<li>${icon('i-alert', 'icon icon-sm')}<span>${escapeAttr(x)}</span></li>`)
          .join('')}</ul>
      </section>`
    : '';

  const otherServices = data.servicePages
    .filter((p) => p.slug !== page.slug)
    .slice(0, 6)
    .map((p) => `<a href="${escapeAttr(p.path)}">${escapeAttr(p.h1)}</a>`)
    .join('');

  const body = `<section class="doc-hero">
      <div class="container">
        ${crumbsHtml(crumbs)}
        <span class="eyebrow">${icon('i-stethoscope')} ${escapeAttr(page.settingTitle || 'خدمات تخصصی')}</span>
        <h1>${escapeAttr(page.h1)}</h1>
        <p class="doc-lead">${escapeAttr(page.summary)}</p>
        <div class="doc-cta-row">
          <a class="btn btn-primary" href="/#booking">${icon('i-calendar')} رزرو نوبت آنلاین</a>
          <a class="btn" href="/tamas">${icon('i-pin')} آدرس و مسیریابی مطب</a>
        </div>
      </div>
    </section>
    <section class="section">
      <div class="container doc-layout">
        <article class="doc-body">
          ${toc ? `<nav class="toc" aria-label="فهرست مطالب"><b>در این صفحه می‌خوانید</b><ol>${toc}</ol></nav>` : ''}
          ${sectionsHtml}
          ${redFlags}
          ${faqBlock(page.faq, { heading: 'پرسش‌های متداول دربارهٔ این خدمت' })}
          ${disclaimer()}
          ${
            otherServices
              ? `<section class="doc-section"><h2 id="others">سایر خدمات مطب</h2><div class="doc-links">${otherServices}</div></section>`
              : ''
          }
        </article>
        ${ctaCard(data)}
      </div>
    </section>`;

  const jsonLd = baseGraph(data, {
    path,
    name: title,
    description,
    type: 'MedicalWebPage',
    crumbs,
    faq: page.faq,
    extra: [
      medicalProcedureNode(data.origin, {
        path,
        name: page.settingTitle || page.h1,
        description: page.summary,
      }),
    ],
  });

  return { html: renderServiceShell(data, { title, description, path, crumbs, jsonLd, body, active: 'services', keywords: page.keywords.join(', ') }), path };
}

async function renderFaqPage(req, data) {
  const path = '/soalat-motadavval';
  const title = `پرسش‌های متداول مطب ${data.clinic.doctorName} | نوبت‌دهی و آدرس`;
  const description = clean(
    `پاسخ پرتکرارترین پرسش‌های بیماران دربارهٔ نوبت‌دهی آنلاین، ساعات کاری، آدرس مطب ${data.clinic.doctorName} در ${data.clinic.city}، مدارک لازم برای مراجعه و خدمات گوش، حلق و بینی.`,
    300
  );
  const crumbs = [
    { name: 'خانه', path: '/' },
    { name: 'پرسش‌های متداول', path },
  ];

  const general = (data.seo.faq || []).filter((f) => f?.q && f?.a);
  const allPages = await servicePages();
  const byService = allPages
    .filter((p) => p.faq.length)
    .map((p) => ({ page: p, items: p.faq }));

  const body = `<section class="doc-hero">
      <div class="container">
        ${crumbsHtml(crumbs)}
        <span class="eyebrow">${icon('i-chat')} پرسش‌های متداول</span>
        <h1>سؤال‌های پرتکرار بیماران</h1>
        <p class="doc-lead">آدرس، ساعات کاری، نحوهٔ نوبت‌گیری، مدارک لازم و پاسخ سؤال‌های رایج دربارهٔ بیماری‌های گوش، حلق و بینی.</p>
      </div>
    </section>
    <section class="section">
      <div class="container doc-layout">
        <article class="doc-body">
          ${faqBlock(general, { heading: 'پرسش‌های عمومی' })}
          ${byService
            .map(
              (g) => `<section class="doc-section">
              <h2 id="faq-${escapeAttr(g.page.slug)}">${escapeAttr(g.page.h1)}</h2>
              <div class="faq-list">${g.items
                .map(
                  (f, i) =>
                    `<details class="faq-item"${i === 0 ? ' open' : ''}><summary>${escapeAttr(
                      f.q
                    )}</summary><p>${escapeAttr(f.a)}</p></details>`
                )
                .join('')}</div>
              <p class="doc-more"><a href="${escapeAttr(g.page.path)}">توضیح کامل ${escapeAttr(
                g.page.h1
              )} ${icon('i-arrow-left', 'icon icon-sm')}</a></p>
            </section>`
            )
            .join('')}
          ${disclaimer()}
        </article>
        ${ctaCard(data)}
      </div>
    </section>`;

  const allFaq = [...general, ...byService.flatMap((g) => g.items)];
  const jsonLd = baseGraph(data, {
    path,
    name: title,
    description,
    type: 'FAQPage',
    crumbs,
    faq: allFaq,
  });

  return { html: renderServiceShell(data, { title, description, path, crumbs, jsonLd, body, active: 'faq' }), path };
}

async function renderContactPage(req, data) {
  const { clinic, hoursLabel, daysLabel } = data;
  const path = '/tamas';
  const title = `آدرس و تلفن مطب ${clinic.doctorName} در ${clinic.city} | مسیریابی`;
  const description = clean(
    `آدرس دقیق مطب ${clinic.doctorName}: ${clinic.address}. ساعات کاری ${daysLabel}، ${hoursLabel}. نقشهٔ گوگل و مسیریابی با گوگل‌مپ، Waze، نشان و بلد.`,
    300
  );
  const crumbs = [
    { name: 'خانه', path: '/' },
    { name: 'تماس و آدرس', path },
  ];

  const coords =
    Number.isFinite(Number(clinic.latitude)) && Number.isFinite(Number(clinic.longitude))
      ? `${Number(clinic.latitude)},${Number(clinic.longitude)}`
      : '';
  const query = [clinic.address, clinic.city].filter(Boolean).join('، ');
  const encoded = encodeURIComponent(query);
  const mapSrc = `https://www.google.com/maps?q=${coords ? encodeURIComponent(coords) : encoded}&z=17&hl=fa&output=embed`;

  const body = `<section class="doc-hero">
      <div class="container">
        ${crumbsHtml(crumbs)}
        <span class="eyebrow">${icon('i-pin')} تماس و آدرس</span>
        <h1>آدرس و راه‌های تماس با مطب</h1>
        <p class="doc-lead">${escapeAttr(clinic.address)} — ${escapeAttr(daysLabel)}، ساعت ${escapeAttr(hoursLabel)}</p>
      </div>
    </section>
    <section class="section">
      <div class="container doc-layout">
        <article class="doc-body">
          <div class="contact-grid">
            <div class="contact-item"><b>${icon('i-pin')} آدرس</b><span>${escapeAttr(clinic.address)}</span></div>
            <div class="contact-item"><b>${icon('i-clock')} ساعات کاری</b><span>${escapeAttr(daysLabel)}، ${escapeAttr(
    hoursLabel
  )}</span></div>
            <div class="contact-item"><b>${icon('i-phone')} تلفن</b><span dir="ltr">${
              clinic.phone ? escapeAttr(clinic.phone) : 'در پنل مدیریت ثبت شود'
            }</span></div>
            ${
              coords
                ? `<div class="contact-item"><b>${icon('i-info')} مختصات</b><span dir="ltr">${escapeAttr(coords)}</span></div>`
                : ''
            }
          </div>

          <h2 id="map">موقعیت مطب روی نقشه</h2>
          <div class="doc-map">
            <iframe title="نقشهٔ موقعیت مطب ${escapeAttr(clinic.doctorName)}" src="${escapeAttr(
    mapSrc
  )}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>
          </div>
          <div class="doc-links" style="margin-top:14px">
            <a href="https://www.google.com/maps/dir/?api=1&destination=${escapeAttr(
              coords ? encodeURIComponent(coords) : encoded
            )}" target="_blank" rel="noopener noreferrer">مسیریابی با گوگل‌مپ</a>
            ${
              coords
                ? `<a href="https://waze.com/ul?ll=${escapeAttr(coords)}&navigate=yes" target="_blank" rel="noopener noreferrer">مسیریابی با Waze</a>`
                : ''
            }
            <a href="https://neshan.org/maps/search/${escapeAttr(encoded)}" target="_blank" rel="noopener noreferrer">نمایش در نشان</a>
            <a href="https://balad.ir/search?query=${escapeAttr(encoded)}" target="_blank" rel="noopener noreferrer">نمایش در بلد</a>
          </div>

          <h2 id="how">چطور نوبت بگیرم؟</h2>
          <ol class="doc-steps">
            <li>در سایت روی «رزرو نوبت آنلاین» بزنید.</li>
            <li>نام، شمارهٔ موبایل، سن و کد ملی خود را وارد کنید و مشکل را کوتاه بنویسید.</li>
            <li>روز و ساعت را از تقویم شمسی انتخاب کنید.</li>
            <li>کد رزرو را دریافت کنید و در ساعت مقرر مراجعه فرمایید.</li>
          </ol>
          ${disclaimer()}
        </article>
        ${ctaCard(data, { title: 'رزرو نوبت آنلاین' })}
      </div>
    </section>`;

  const jsonLd = baseGraph(data, {
    path,
    name: title,
    description,
    type: 'ContactPage',
    crumbs,
    extra: [
      {
        '@type': 'Place',
        '@id': `${data.origin}/tamas#place`,
        name: `مطب ${clinic.doctorName}`,
        address: {
          '@type': 'PostalAddress',
          streetAddress: clean(clinic.address, 200),
          addressLocality: clean(clinic.city, 60),
          addressCountry: 'IR',
        },
      },
    ],
  });

  return { html: renderServiceShell(data, { title, description, path, crumbs, jsonLd, body, active: 'contact' }), path };
}

async function renderAboutPage(req, data) {
  const { clinic } = data;
  const path = '/darbare';
  const title = `دربارهٔ ${clinic.doctorName} | ${clinic.specialty} در ${clinic.city}`;
  const description = clean(
    `${clinic.doctorName}، ${clinic.specialty} در ${clinic.city}. ${clinic.tagline} — معرفی مطب، خدمات، ساعات کاری و راه‌های رزرو نوبت آنلاین.`,
    300
  );
  const crumbs = [
    { name: 'خانه', path: '/' },
    { name: 'دربارهٔ پزشک', path },
  ];

  const credentials = (clinic.credentials || [])
    .map((c) => `<li>${icon('i-check-circle', 'icon icon-sm')}<span>${escapeAttr(c)}</span></li>`)
    .join('');

  const services = (data.services || [])
    .map(
      (s) => `<div class="about-service"><b>${escapeAttr(s.title)}</b><span>${escapeAttr(s.description)}</span></div>`
    )
    .join('');

  const body = `<section class="doc-hero">
      <div class="container">
        ${crumbsHtml(crumbs)}
        <span class="eyebrow">${icon('i-user')} دربارهٔ پزشک و مطب</span>
        <h1>${escapeAttr(clinic.doctorName)} — ${escapeAttr(clinic.specialty)}</h1>
        <p class="doc-lead">${escapeAttr(clinic.tagline)}</p>
      </div>
    </section>
    <section class="section">
      <div class="container doc-layout">
        <article class="doc-body">
          <section class="doc-section">
            <h2 id="about">معرفی مطب</h2>
            <p>${escapeAttr(clinic.about)}</p>
            <p>مطب در ${escapeAttr(clinic.city)}، ${escapeAttr(
    clinic.address
  )} قرار دارد و پذیرای بیماران از شهرهای اطراف است. پذیرش با نوبت قبلی انجام می‌شود تا زمان انتظار کوتاه بماند.</p>
          </section>
          ${
            credentials
              ? `<section class="doc-section"><h2 id="cred">ویژگی‌های مطب</h2><ul class="check-list">${credentials}</ul></section>`
              : ''
          }
          <section class="doc-section">
            <h2 id="services">خدمات تخصصی</h2>
            <div class="about-services">${services}</div>
            <p class="doc-more"><a href="/khadamat">مشاهدهٔ توضیح کامل هر خدمت ${icon('i-arrow-left', 'icon icon-sm')}</a></p>
          </section>
          <section class="doc-section">
            <h2 id="visit">ساعات کاری و نحوهٔ مراجعه</h2>
            <p>مطب ${escapeAttr(data.daysLabel)} از ساعت ${escapeAttr(data.hoursLabel)} فعال است. برای مراجعه، پیش از حرکت نوبت آنلاین بگیرید یا با مطب تماس بگیرید.</p>
          </section>
          ${disclaimer()}
        </article>
        ${ctaCard(data)}
      </div>
    </section>`;

  const jsonLd = baseGraph(data, {
    path,
    name: title,
    description,
    type: 'AboutPage',
    crumbs,
    extra: [
      {
        '@type': 'MedicalOrganization',
        '@id': `${data.origin}/darbare#organization`,
        name: `مطب ${clinic.doctorName}`,
        medicalSpecialty: 'https://schema.org/Otolaryngologic',
        address: {
          '@type': 'PostalAddress',
          streetAddress: clean(clinic.address, 200),
          addressLocality: clean(clinic.city, 60),
          addressCountry: 'IR',
        },
      },
    ],
  });

  return { html: renderServiceShell(data, { title, description, path, crumbs, jsonLd, body, active: 'about' }), path };
}

/* ─── مقالات آموزشی ───────────────────────────────────────────────────── */

let articleCache = { at: 0, list: [] };

function sanitizeArticle(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const slug = String(raw.slug || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug)) return null;
  const title = clean(raw.title, 120);
  const h1 = clean(raw.h1, 140) || title;
  if (!title || !h1) return null;

  const sections = (Array.isArray(raw.sections) ? raw.sections : [])
    .slice(0, 10)
    .map((s) => ({
      heading: clean(s?.heading, 140),
      body: (Array.isArray(s?.body) ? s.body : []).slice(0, 6).map((p) => cleanBody(p, 1400)).filter(Boolean),
    }))
    .filter((s) => s.heading && s.body.length);

  return {
    slug,
    path: `/maghalat/${slug}`,
    title,
    h1,
    metaDescription: clean(raw.metaDescription, 300),
    keywords: (Array.isArray(raw.keywords) ? raw.keywords : []).slice(0, 10).map((k) => clean(k, 60)).filter(Boolean),
    excerpt: cleanBody(raw.excerpt, 400),
    readingMinutes: Math.min(20, Math.max(2, Number(raw.readingMinutes) || 5)),
    sections,
    faq: (Array.isArray(raw.faq) ? raw.faq : [])
      .slice(0, 8)
      .map((f) => ({ q: clean(f?.q, 220), a: clean(f?.a, 1200) }))
      .filter((f) => f.q && f.a),
    takeaways: (Array.isArray(raw.takeaways) ? raw.takeaways : []).slice(0, 8).map((t) => clean(t, 160)).filter(Boolean),
    related: (Array.isArray(raw.related) ? raw.related : []).slice(0, 4).map((r) => String(r || '').trim().toLowerCase()),
  };
}

export async function loadArticles() {
  if (articleCache.list.length && Date.now() - articleCache.at < CONTENT_TTL_MS) return articleCache.list;
  let list = [];
  try {
    const file = path.join(config.root, 'server', 'content', 'articles.js');
    if (fs.existsSync(file)) {
      const mod = await import(`file://${file.replace(/\\/g, '/')}`);
      list = (Array.isArray(mod?.ARTICLES) ? mod.ARTICLES : []).map(sanitizeArticle).filter(Boolean);
    }
  } catch (err) {
    console.error('[pages] بارگذاری مقالات ناموفق بود:', err?.message || err);
    list = [];
  }
  const seen = new Set();
  list = list.filter((a) => (seen.has(a.slug) ? false : (seen.add(a.slug), true)));
  articleCache = { at: Date.now(), list };
  return list;
}

/** لینک داخلی هوشمند: مقاله یا صفحهٔ خدمت */
function relatedLink(raw, articles, services) {
  const article = articles.find((a) => a.slug === raw);
  if (article) return { path: article.path, label: article.h1 };
  const service = services.find((s) => s.slug === raw);
  if (service) return { path: service.path, label: service.h1 };
  return null;
}

async function renderArticlesIndex(req, data) {
  const articles = await loadArticles();
  const path = '/maghalat';
  const title = `مقالات آموزشی گوش، حلق و بینی | مطب ${data.clinic.doctorName}`;
  const description = clean(
    'مقاله‌های آموزشی دربارهٔ مراقبت پس از جراحی بینی، گلودرد چرکی، وزوز گوش، لوزهٔ کودکان، سینوزیت مزمن و خروپف — نوشته‌شده برای بیماران مطب در پیرانشهر.',
    300
  );
  const crumbs = [
    { name: 'خانه', path: '/' },
    { name: 'مقالات', path },
  ];

  const cards = articles
    .map(
      (a) => `<article class="svc-card fx-lift">
        <h2 class="svc-card-title"><a href="${escapeAttr(a.path)}">${escapeAttr(a.h1)}</a></h2>
        <p>${escapeAttr(a.excerpt)}</p>
        <div class="doc-meta">${icon('i-clock', 'icon icon-sm')} ${escapeAttr(String(a.readingMinutes))} دقیقه مطالعه</div>
        <a class="svc-card-more" href="${escapeAttr(a.path)}">خواندن مقاله ${icon('i-arrow-left', 'icon icon-sm')}</a>
      </article>`
    )
    .join('');

  const body = `<section class="doc-hero">
      <div class="container">
        ${crumbsHtml(crumbs)}
        <span class="eyebrow">${icon('i-file')} مقالات آموزشی</span>
        <h1>مقالات آموزشی برای بیماران</h1>
        <p class="doc-lead">${escapeAttr(description)}</p>
      </div>
    </section>
    <section class="section">
      <div class="container doc-layout">
        <article class="doc-body">
          <div class="svc-grid">${cards || '<p class="field-hint">به‌زودی مقاله‌ها منتشر می‌شوند.</p>'}</div>
          ${disclaimer()}
        </article>
        ${ctaCard(data)}
      </div>
    </section>`;

  const jsonLd = baseGraph(data, {
    path,
    name: title,
    description,
    type: 'CollectionPage',
    crumbs,
    extra: [
      collectionNode(data.origin, {
        path,
        name: title,
        description,
        items: articles.map((a) => ({ title: a.h1, path: a.path })),
      }),
    ],
  });

  return { html: renderServiceShell(data, { title, description, path, crumbs, jsonLd, body, active: 'articles' }), path };
}

async function renderArticlePage(req, data, article) {
  const articles = await loadArticles();
  const services = await servicePages();
  const path = article.path;
  const title = article.title;
  const description = article.metaDescription || article.excerpt.slice(0, 200);
  const crumbs = [
    { name: 'خانه', path: '/' },
    { name: 'مقالات', path: '/maghalat' },
    { name: article.h1, path },
  ];

  const toc = article.sections
    .map((s, i) => `<li><a href="#s${i + 1}">${escapeAttr(s.heading)}</a></li>`)
    .join('');

  const sectionsHtml = article.sections
    .map(
      (s, i) => `<section class="doc-section">
        <h2 id="s${i + 1}">${escapeAttr(s.heading)}</h2>
        ${s.body.map((p) => `<p>${escapeAttr(p)}</p>`).join('')}
      </section>`
    )
    .join('');

  const takeaways = article.takeaways.length
    ? `<section class="doc-section">
        <h2 id="takeaways">نکته‌های کلیدی</h2>
        <ul class="check-list">${article.takeaways
          .map((t) => `<li>${icon('i-check-circle', 'icon icon-sm')}<span>${escapeAttr(t)}</span></li>`)
          .join('')}</ul>
      </section>`
    : '';

  const related = article.related
    .map((r) => relatedLink(r, articles, services))
    .filter(Boolean)
    .filter((l) => l.path !== path);

  const body = `<section class="doc-hero">
      <div class="container">
        ${crumbsHtml(crumbs)}
        <span class="eyebrow">${icon('i-file')} مقاله آموزشی</span>
        <h1>${escapeAttr(article.h1)}</h1>
        <p class="doc-lead">${escapeAttr(article.excerpt)}</p>
        <div class="doc-meta">${icon('i-clock', 'icon icon-sm')} زمان مطالعه: حدود ${escapeAttr(String(article.readingMinutes))} دقیقه</div>
        <div class="doc-cta-row">
          <a class="btn btn-primary" href="/#booking">${icon('i-calendar')} رزرو نوبت آنلاین</a>
          <a class="btn" href="/khadamat">${icon('i-stethoscope')} خدمات تخصصی</a>
        </div>
      </div>
    </section>
    <section class="section">
      <div class="container doc-layout">
        <article class="doc-body">
          ${toc ? `<nav class="toc" aria-label="فهرست مطالب"><b>در این مقاله می‌خوانید</b><ol>${toc}</ol></nav>` : ''}
          ${sectionsHtml}
          ${takeaways}
          ${faqBlock(article.faq, { heading: 'پرسش‌های متداول' })}
          ${disclaimer()}
          ${
            related.length
              ? `<section class="doc-section"><h2 id="related">مطالب مرتبط</h2><div class="doc-links">${related
                  .map((l) => `<a href="${escapeAttr(l.path)}">${escapeAttr(l.label)}</a>`)
                  .join('')}</div></section>`
              : ''
          }
        </article>
        ${ctaCard(data)}
      </div>
    </section>`;

  const jsonLd = baseGraph(data, {
    path,
    name: title,
    description,
    type: 'Article',
    crumbs,
    faq: article.faq,
    extra: [
      {
        '@type': 'Article',
        '@id': `${data.origin}${path}#article`,
        headline: clean(article.h1, 110),
        description: clean(description, 300),
        inLanguage: 'fa-IR',
        datePublished: data.lastmod,
        dateModified: data.lastmod,
        wordCount: article.sections.reduce((sum, s) => sum + s.body.join(' ').split(/\s+/).length, 0),
        timeRequired: `PT${article.readingMinutes}M`,
        author: { '@id': `${data.origin}/#physician` },
        publisher: { '@id': `${data.origin}/#clinic` },
        mainEntityOfPage: { '@id': `${data.origin}${path}#webpage` },
        image: data.image,
      },
    ],
  });

  return {
    html: renderServiceShell(data, {
      title,
      description,
      path,
      crumbs,
      jsonLd,
      body,
      active: 'articles',
      keywords: article.keywords.join(', '),
    }),
    path,
  };
}

/* ─── صفحهٔ کردی (سورانی) ─────────────────────────────────────────────── */

async function renderKurdishLanding(req, data) {
  const { KU, KU_META } = await import('../content/i18n-ku.js').catch(() => ({ KU: {}, KU_META: {} }));
  const tr = (key, fallback) => KU[key] || fallback;
  const path = '/ku';
  const title = `${tr('nav.home', 'سەرەتا')} | ${data.clinic.doctorName} — ${data.clinic.city}`;
  const description = tr(
    'hero.lead',
    'نۆبەتگرتنی ئۆنلاین لە کلینیکی گوێ، لووت و قوڕگ لە پیرانشار.'
  );
  const crumbs = [
    { name: 'سەرەتا', path: '/ku' },
  ];

  const coords =
    Number.isFinite(Number(data.clinic.latitude)) && Number.isFinite(Number(data.clinic.longitude))
      ? `${Number(data.clinic.latitude)},${Number(data.clinic.longitude)}`
      : '';

  const body = `<section class="doc-hero">
      <div class="container">
        ${crumbsHtml(crumbs)}
        <span class="eyebrow">${icon('i-stethoscope')} ${escapeAttr(KU_META.label || 'کوردی')}</span>
        <h1>${escapeAttr(tr('hero.badge', 'نۆبەتگرتنی ئۆنلاین کارایە'))}</h1>
        <p class="doc-lead">${escapeAttr(data.clinic.doctorName)} — ${escapeAttr(data.clinic.specialty)}</p>
        <div class="doc-cta-row">
          <a class="btn btn-primary" href="/#booking">${icon('i-calendar')} ${escapeAttr(tr('action.bookOnline', 'نۆبەتگرتنی ئۆنلاین'))}</a>
          <a class="btn" href="/tamas">${icon('i-pin')} ${escapeAttr(tr('contact.address', 'ناونیشان'))}</a>
        </div>
        <p class="doc-note" style="margin-top:16px">
          ${icon('i-info')}
          <span>ناوەڕۆکی پزیشکی و فۆرمی نۆبەتگرتن بە زمانی فارسییە؛ ئەم لاپەڕە تەنها ڕێنماییە بۆ دەستپێکردن.</span>
        </p>
      </div>
    </section>
    <section class="section">
      <div class="container doc-layout">
        <article class="doc-body">
          <section class="doc-section">
            <h2 id="info">${escapeAttr(tr('section.about', 'دەربارەی کلینیک'))}</h2>
            <ul class="check-list">
              <li>${icon('i-clock', 'icon icon-sm')}<span>${escapeAttr(tr('facts.hours', 'کاتژمێری کار'))}: ${escapeAttr(
    data.daysLabel
  )} — ${escapeAttr(data.hoursLabel)}</span></li>
              <li>${icon('i-pin', 'icon icon-sm')}<span>${escapeAttr(tr('facts.address', 'ناونیشان'))}: ${escapeAttr(
    data.clinic.address
  )}</span></li>
              ${data.clinic.phone ? `<li>${icon('i-phone', 'icon icon-sm')}<span>${escapeAttr(tr('contact.phone', 'تەلەفۆن'))}: ${escapeAttr(data.clinic.phone)}</span></li>` : ''}
            </ul>
          </section>
          <section class="doc-section">
            <h2 id="how">${escapeAttr(tr('contact.howToBook', 'چۆن نۆبەت بگرم؟'))}</h2>
            <ol class="doc-steps">
              <li>${escapeAttr(tr('booking.firstName', 'ناو'))} + ${escapeAttr(tr('booking.mobile', 'ژمارەی مۆبایل'))}</li>
              <li>${escapeAttr(tr('booking.pickDay', 'ڕۆژ هەڵبژێرە'))} — ${escapeAttr(tr('booking.pickTime', 'کاتژمێر هەڵبژێرە'))}</li>
              <li>${escapeAttr(tr('booking.confirm', 'دڵنیاکردنەوە'))} → ${escapeAttr(tr('track.code', 'کۆدی نۆبەت'))}</li>
            </ol>
            <p class="doc-more"><a href="/#booking">${escapeAttr(tr('action.bookOnline', 'نۆبەتگرتنی ئۆنلاین'))} ${icon('i-arrow-left', 'icon icon-sm')}</a></p>
          </section>
        </article>
        ${ctaCard(data)}
      </div>
    </section>`;

  const jsonLd = baseGraph(data, {
    path,
    name: title,
    description,
    type: 'WebPage',
    crumbs,
  });

  const head = headTags({
    title,
    description,
    canonical: `${data.origin}${path}`,
    keywords: 'نۆبەتگرتن, کلینیک, پیرانشار, گوێ و لووت و قوڕگ',
    image: data.image,
    robots: data.indexable ? undefined : 'noindex, nofollow',
    verification: data.seo.googleVerification,
    city: data.clinic.city,
    latitude: data.clinic.latitude,
    longitude: data.clinic.longitude,
    extra: [
      `<link rel="alternate" hreflang="fa-IR" href="${escapeAttr(`${data.origin}/`)}" />`,
      `<link rel="alternate" hreflang="ckb" href="${escapeAttr(`${data.origin}/ku`)}" />`,
    ],
    jsonLd,
  });

  return {
    html: renderDocument({
      head,
      body,
      clinic: data.clinic,
      schedule: data.schedule,
      servicePages: data.servicePages,
      active: 'home',
      hoursLabel: data.hoursLabel,
      daysLabel: data.daysLabel,
      lang: 'ku',
      dir: 'rtl',
    }),
    path,
  };
}

/* ─── API عمومی این ماژول ────────────────────────────────────────────────── */

/** همهٔ نشانی‌های قابل خزش برای sitemap */
export async function sitemapEntries() {
  const pages = await servicePages();
  const articles = await loadArticles();
  const entries = [
    { path: '/', changefreq: 'weekly', priority: 1.0 },
    { path: '/khadamat', changefreq: 'monthly', priority: 0.9 },
    ...pages.map((p) => ({ path: p.path, changefreq: 'monthly', priority: 0.8 })),
    { path: '/tamas', changefreq: 'monthly', priority: 0.8 },
    { path: '/darbare', changefreq: 'monthly', priority: 0.7 },
    { path: '/soalat-motadavval', changefreq: 'monthly', priority: 0.7 },
  ];
  if (articles.length) {
    entries.push({ path: '/maghalat', changefreq: 'weekly', priority: 0.8 });
    for (const a of articles) entries.push({ path: a.path, changefreq: 'monthly', priority: 0.7 });
  }
  if (getSetting('kurdish').enabled === true) {
    entries.push({ path: '/ku', changefreq: 'monthly', priority: 0.6 });
  }
  return entries;
}

/** فهرست کوتاه صفحات خدمات برای منو، فوتر و کارت‌های سایت */
export async function servicePageLinks() {
  const pages = await servicePages();
  return pages.map((p) => ({
    key: p.serviceKey,
    slug: p.slug,
    path: p.path,
    title: p.h1,
    h1: p.h1,
    short: p.short,
    summary: p.summary,
  }));
}

/**
 * رندر یک صفحهٔ محتوایی.
 * @returns {Promise<{html:string, path:string}|null>}
 */
export async function renderContentPage(req, pathname) {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const known = ['/khadamat', '/soalat-motadavval', '/tamas', '/darbare', '/maghalat', '/ku'];
  if (!known.includes(cleanPath) && !cleanPath.startsWith('/khadamat/') && !cleanPath.startsWith('/maghalat/')) {
    return null;
  }

  const data = siteData(req);
  data.servicePages = await servicePageLinks();

  if (cleanPath === '/khadamat') return renderServicesIndex(req, data);
  if (cleanPath === '/soalat-motadavval') return renderFaqPage(req, data);
  if (cleanPath === '/tamas') return renderContactPage(req, data);
  if (cleanPath === '/darbare') return renderAboutPage(req, data);
  if (cleanPath === '/maghalat') return renderArticlesIndex(req, data);
  if (cleanPath === '/ku') {
    if (getSetting('kurdish').enabled !== true) return null;
    return renderKurdishLanding(req, data);
  }

  if (cleanPath.startsWith('/maghalat/')) {
    const slug = cleanPath.slice('/maghalat/'.length);
    if (!SLUG_RE.test(slug)) return null;
    const article = (await loadArticles()).find((a) => a.slug === slug);
    if (!article) return null;
    return renderArticlePage(req, data, article);
  }

  const slug = cleanPath.slice('/khadamat/'.length);
  if (!SLUG_RE.test(slug)) return null;
  const pages = await servicePages();
  const page = pages.find((p) => p.slug === slug);
  if (!page) return null;
  return renderServicePage(req, data, page);
}

/** صفحهٔ ۴۰۴ با ظاهر سایت (به‌جای پاسخ JSON برای مسیرهای HTML) */
export function renderNotFound(req) {
  const clinic = getSetting('clinic');
  const schedule = getSetting('schedule');
  const origin = siteOrigin(req, getSetting('seo'));
  const image = defaultOgImage(origin, getSetting('seo'));
  const { hoursLabel, daysLabel } = scheduleLabels(schedule);

  const head = headTags({
    title: `صفحه پیدا نشد | مطب ${clinic.doctorName}`,
    description: 'این صفحه وجود ندارد یا جابه‌جا شده است. از لینک‌های زیر به بخش‌های اصلی سایت بروید.',
    canonical: `${origin}/404`,
    image,
    robots: 'noindex, follow',
    city: clinic.city,
    preload: false,
    jsonLd: [],
  });

  const body = `<section class="doc-hero">
      <div class="container">
        <span class="eyebrow">${icon('i-alert')} خطای ۴۰۴</span>
        <h1>این صفحه پیدا نشد</h1>
        <p class="doc-lead">ممکن است نشانی را اشتباه وارد کرده باشید یا صفحه جابه‌جا شده باشد. از بخش‌های زیر ادامه دهید.</p>
        <div class="doc-cta-row">
          <a class="btn btn-primary" href="/">${icon('i-calendar')} صفحهٔ اصلی و رزرو نوبت</a>
          <a class="btn" href="/khadamat">خدمات تخصصی</a>
          <a class="btn" href="/tamas">آدرس و تلفن مطب</a>
        </div>
      </div>
    </section>`;

  return renderDocument({
    head,
    body,
    clinic,
    schedule,
    servicePages: [],
    hoursLabel,
    daysLabel,
  });
}
