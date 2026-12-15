/**
 * لایهٔ افکت‌های حرکتی — افزودنی و بدون وابستگی.
 * هیچ اثری در زمان import اجرا نمی‌شود (بدون دسترسی به document/window در سطح ماژول)
 * تا صفحات بتوانند صریحاً initFx() را صدا بزنند.
 * همهٔ توابع در حالت prefers-reduced-motion: reduce بی‌اثرند (مقدار نهایی نوشته می‌شود).
 */

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const REDUCE_QUERY = '(prefers-reduced-motion: reduce)';
const DEFAULT_CONFETTI_COLORS = [
  'var(--brand)',
  'var(--brand-2)',
  'var(--brand-3)',
  'var(--success)',
  'var(--warn)',
  'var(--danger)',
];
/* تنها ورودِ مجاز: fade-up / fade-in / pop — سیستم حرکت یک ورود دارد، نه پنج */
const ENTRANCE_CLASSES = ['fx-fade-up', 'fx-fade-in', 'fx-pop'];
const RAFS = new WeakMap();

/* ─── ابزار درونی ─────────────────────────────────────────────────────── */
function toFa(input) {
  return String(input ?? '').replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]);
}

function reduced() {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(REDUCE_QUERY).matches
    );
  } catch {
    return false;
  }
}

function hasDom() {
  return typeof document !== 'undefined' && !!document.body;
}

/* ─── افکت ورود پلکانی ────────────────────────────────────────────────── */
export function revealStagger(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;

  const targets = new Set();
  for (const node of root.querySelectorAll('.reveal')) targets.add(node);
  for (const node of root.querySelectorAll('.fx-stagger > *')) targets.add(node);
  if (!targets.size) return;

  const show = (node) => {
    const host = node.parentElement && node.parentElement.closest('.fx-stagger');
    if (host) {
      const index = Array.prototype.indexOf.call(host.children, node);
      if (index >= 0 && index < 12) node.style.setProperty('--i', String(index));
    }
    if (ENTRANCE_CLASSES.some((cls) => node.classList.contains(cls))) node.classList.add('is-playing');
    node.classList.add('is-visible');
  };

  if (reduced() || typeof IntersectionObserver === 'undefined') {
    targets.forEach(show);
    return;
  }

  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        show(entry.target);
        io.unobserve(entry.target);
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
  );
  targets.forEach((node) => io.observe(node));
}

/* ─── شمارش صعودی اعداد ──────────────────────────────────────────────── */
export function countUp(node, target, { duration = 900, decimals = 0, suffix = '' } = {}) {
  if (!node || typeof node !== 'object') return;
  const end = Number(target);
  const finalValue = Number.isFinite(end) ? end : 0;
  const write = (value) => {
    const text = decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
    node.textContent = toFa(text) + suffix;
  };

  const previous = RAFS.get(node);
  if (previous) {
    cancelAnimationFrame(previous);
    RAFS.delete(node);
  }

  if (reduced() || !Number.isFinite(end) || duration <= 0 || typeof requestAnimationFrame !== 'function') {
    write(finalValue);
    return;
  }

  const start = performance.now();
  const step = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    if (progress < 1) {
      const eased = 1 - Math.pow(1 - progress, 3);
      write(finalValue * eased);
      RAFS.set(node, requestAnimationFrame(step));
      return;
    }
    RAFS.delete(node);
    write(finalValue);
  };
  RAFS.set(node, requestAnimationFrame(step));
}

/* ─── کاغذرنگی ───────────────────────────────────────────────────────── */
export function confetti({ count = 40, colors = DEFAULT_CONFETTI_COLORS } = {}) {
  if (!hasDom() || reduced()) return;
  const palette = Array.isArray(colors) && colors.length ? colors : DEFAULT_CONFETTI_COLORS;
  const total = Math.max(1, Math.min(200, Math.round(count)));

  const host = document.createElement('div');
  host.className = 'fx-confetti';
  host.setAttribute('aria-hidden', 'true');

  const fragment = document.createDocumentFragment();
  for (let i = 0; i < total; i += 1) {
    const bit = document.createElement('span');
    const width = 6 + Math.random() * 7;
    bit.className = 'fx-confetti__bit';
    bit.style.cssText =
      `inset-inline-start:${(Math.random() * 100).toFixed(2)}%;` +
      `width:${width.toFixed(1)}px;height:${(width * 1.5).toFixed(1)}px;` +
      `background:${palette[i % palette.length]};` +
      `--dx:${(Math.random() * 180 - 90).toFixed(0)}px;` +
      `--rot:${(Math.random() * 720 - 360).toFixed(0)}deg;` +
      `animation-delay:${(Math.random() * 0.5).toFixed(2)}s;` +
      `animation-duration:${(2 + Math.random() * 0.5).toFixed(2)}s;`;
    fragment.append(bit);
  }
  host.append(fragment);
  document.body.append(host);

  const kill = () => host.remove();
  host.addEventListener('animationend', kill, { once: true });
  window.setTimeout(kill, 2600);
}

/* ─── انفجار ستاره (ثبت امتیاز) ──────────────────────────────────────── */
export function burstStars(host, { count = 10 } = {}) {
  if (!host || !hasDom() || reduced()) return;
  const total = Math.max(1, Math.min(40, Math.round(count)));

  try {
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  } catch {
    /* عنصر جداشده از سند */
  }

  const box = document.createElement('div');
  box.className = 'fx-burst';
  box.setAttribute('aria-hidden', 'true');

  for (let i = 0; i < total; i += 1) {
    const star = document.createElement('span');
    const angle = (Math.PI * 2 * i) / total + Math.random() * 0.4;
    const distance = 34 + Math.random() * 34;
    star.className = 'fx-burst__star';
    star.textContent = '★';
    star.style.cssText =
      `--dx:${(Math.cos(angle) * distance).toFixed(1)}px;` +
      `--dy:${(Math.sin(angle) * distance).toFixed(1)}px;` +
      `--rot:${(Math.random() * 260 - 130).toFixed(0)}deg;` +
      `animation-delay:${i * 12}ms;`;
    box.append(star);
  }
  host.append(box);
  window.setTimeout(() => box.remove(), 900);
}

/* ─── موج کلیک ───────────────────────────────────────────────────────── */
export function ripple(event) {
  const target = event && event.currentTarget;
  if (!target || !hasDom() || reduced() || typeof target.append !== 'function') return;
  if (target.hasAttribute && target.hasAttribute('data-no-ripple')) return;

  const rect = target.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  target.classList.add('fx-ripple');

  const size = Math.max(rect.width, rect.height) * 2;
  const clientX = typeof event.clientX === 'number' ? event.clientX : rect.left + rect.width / 2;
  const clientY = typeof event.clientY === 'number' ? event.clientY : rect.top + rect.height / 2;

  const wave = document.createElement('span');
  wave.className = 'fx-ripple__wave';
  wave.setAttribute('aria-hidden', 'true');
  wave.style.cssText =
    `width:${size}px;height:${size}px;` +
    `left:${(clientX - rect.left - size / 2).toFixed(1)}px;` +
    `top:${(clientY - rect.top - size / 2).toFixed(1)}px;`;
  target.append(wave);

  const kill = () => wave.remove();
  wave.addEventListener('animationend', kill, { once: true });
  window.setTimeout(kill, 800);
}

export function initRipples(root = document, selector = '.btn, .slot, .visit-type, .next-day') {
  if (!root || typeof root.addEventListener !== 'function' || reduced()) return () => {};
  const handler = (event) => {
    const start = event.target;
    if (!start || typeof start.closest !== 'function') return;
    if (start.closest('[data-no-ripple]')) return;
    const node = start.closest(selector);
    if (!node || node.hasAttribute('data-no-ripple') || node.disabled) return;
    if (root !== document && !root.contains(node)) return;
    ripple({ currentTarget: node, clientX: event.clientX, clientY: event.clientY });
  };
  root.addEventListener('click', handler);
  return () => root.removeEventListener('click', handler);
}

/* ─── پاپ‌شدن یک‌بارهٔ یک عنصر (مثلاً نشان موفقیت) ───────────────────── */
export function popIn(node) {
  if (!node || !node.classList || reduced()) return;
  const onEnd = () => {
    node.classList.remove('fx-pop', 'is-playing');
    node.removeEventListener('animationend', onEnd);
  };
  node.classList.remove('fx-pop', 'is-playing');
  void node.offsetWidth; // ری‌استارت انیمیشن
  node.classList.add('fx-pop', 'is-playing');
  node.addEventListener('animationend', onEnd);
}

/* ─── نوار بارگذاری بالای صفحه ───────────────────────────────────────── */
export function initProgressBar() {
  const api = { start() {}, done() {} };
  if (!hasDom()) return api;

  let bar = null;
  let timer = null;
  let hideTimer = null;

  const ensure = () => {
    if (bar && bar.isConnected) return bar;
    bar = document.querySelector('.fx-progress');
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'fx-progress';
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-hidden', 'true');
      document.body.append(bar);
    }
    return bar;
  };

  api.start = () => {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    const node = ensure();
    if (!node) return;
    node.classList.remove('is-done');
    node.style.setProperty('--p', '6%');
    if (timer) clearInterval(timer);
    if (reduced()) return;
    timer = setInterval(() => {
      const current = parseFloat(node.style.getPropertyValue('--p')) || 0;
      if (current >= 80) return;
      const next = Math.min(80, current + Math.max(1.5, (80 - current) * 0.14));
      node.style.setProperty('--p', `${next.toFixed(1)}%`);
    }, 200);
  };

  api.done = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    const node = ensure();
    if (!node) return;
    node.style.setProperty('--p', '100%');
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(
      () => {
        node.classList.add('is-done');
        hideTimer = setTimeout(() => {
          node.style.setProperty('--p', '0%');
          node.classList.remove('is-done');
          hideTimer = null;
        }, 420);
      },
      reduced() ? 0 : 220
    );
  };

  return api;
}

/* ─── شمارنده‌های عددی هنگام ورود به دید ─────────────────────────────── */
function initCounts(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const nodes = Array.from(root.querySelectorAll('.fx-count[data-count]'));
  if (!nodes.length) return;

  const run = (node) => {
    const target = Number(node.dataset.count);
    if (!Number.isFinite(target)) return;
    countUp(node, target, {
      duration: Number(node.dataset.duration) || 900,
      decimals: Number(node.dataset.decimals) || 0,
      suffix: node.dataset.suffix || '',
    });
  };

  if (reduced() || typeof IntersectionObserver === 'undefined') {
    nodes.forEach(run);
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        run(entry.target);
        io.unobserve(entry.target);
      }
    },
    { threshold: 0.35 }
  );
  nodes.forEach((node) => io.observe(node));
}

/* ─── نقطهٔ ورود ─────────────────────────────────────────────────────── */
export function initFx() {
  if (typeof document === 'undefined') return;
  revealStagger(document);
  initRipples(document);
  initCounts(document);
}
