/**
 * تعامل‌های سبک صفحات محتوایی (خدمات، پرسش‌های متداول، تماس، درباره):
 * تم روشن/تاریک، منوی موبایل و کشویی خدمات.
 * این صفحات بدون جاوااسکریپت هم کامل خوانده می‌شوند؛ این فایل فقط تجربه را بهتر می‌کند.
 */
import { initTheme } from '../core/theme.js';

function setupTheme() {
  initTheme();
}

function setupNav() {
  const nav = document.getElementById('nav');
  const onScroll = () => nav && nav.classList.toggle('is-scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const toggle = document.getElementById('navToggle');
  const menu = document.getElementById('mobileMenu');
  if (toggle && menu) {
    toggle.addEventListener('click', () => {
      const open = menu.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(open));
    });
    for (const link of menu.querySelectorAll('a')) {
      link.addEventListener('click', () => menu.classList.remove('is-open'));
    }
  }

  const drop = document.querySelector('.nav-drop');
  const dropToggle = drop ? drop.querySelector('.nav-drop-toggle') : null;
  if (drop && dropToggle) {
    const close = () => {
      drop.classList.remove('is-open');
      dropToggle.setAttribute('aria-expanded', 'false');
    };
    dropToggle.addEventListener('click', (event) => {
      event.stopPropagation();
      const open = drop.classList.toggle('is-open');
      dropToggle.setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('click', (event) => {
      if (drop.classList.contains('is-open') && !drop.contains(event.target)) close();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') close();
    });
  }
}

/** پیمایش نرم برای لینک‌های درون‌صفحه‌ای (فهرست مطالب) با درنظرگرفتن نوار چسبان */
function setupAnchors() {
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (!link) return;
    const id = link.getAttribute('href').slice(1);
    if (!id) return;
    const target = document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    const top = target.getBoundingClientRect().top + window.scrollY - 84;
    window.scrollTo({ top, behavior: 'smooth' });
    history.replaceState(null, '', `#${id}`);
  });
}

function boot() {
  setupTheme();
  setupNav();
  setupAnchors();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
