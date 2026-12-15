/**
 * tilt.js — تیلت سه‌بعدی سبک برای کارت‌ها (کلاس fx-tilt)
 *
 * فقط کارتی که نشانگر روی آن است محاسبه و به‌روزرسانی می‌شود (نه همهٔ کارت‌ها)
 * تا هزینهٔ محاسباتی و رسم هر فریم ناچیز بماند. روی دستگاه لمسی و برای
 * کاربرانی که prefers-reduced-motion دارند، هیچ کاری انجام نمی‌شود.
 */

const SELECTOR = '.fx-tilt';
const MAX_TILT = 9; // درجه
const SCALE = 1.015;
const PERSPECTIVE = 900;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const coarsePointer = window.matchMedia('(hover: none)');

let enabled = !reduceMotion.matches && !coarsePointer.matches;
let active = null; // کارت در حال تیلت
let pendingPointer = null;
let rafId = null;

function shouldSkip() {
  return !enabled;
}

/** اعمال چرخش بر اساس موقعیت نشانگر نسبت به مرکز کارت */
function applyTilt(card, clientX, clientY) {
  const rect = card.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  // نسبت موقعیت نشانگر داخل کارت: ‎-1 تا 1‎
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ny = ((clientY - rect.top) / rect.height) * 2 - 1;

  // محور Y با حرکت افقی و محور X با حرکت عمودی خم می‌شود
  const rotateY = Math.max(-1, Math.min(1, nx)) * MAX_TILT;
  const rotateX = -Math.max(-1, Math.min(1, ny)) * MAX_TILT;

  card.style.transition = 'transform 0.12s cubic-bezier(0.25, 0.46, 0.45, 0.94)';
  card.style.transform =
    `perspective(${PERSPECTIVE}px) translateY(-3px) ` +
    `rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) ` +
    `scale3d(${SCALE}, ${SCALE}, ${SCALE})`;
}

/** بازگرداندن کارت به حالت عادی */
function resetTilt(card) {
  if (!card) return;
  card.classList.remove('is-tilting');
  card.style.transition = 'transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)';
  card.style.transform = '';
}

function flush() {
  rafId = null;
  if (!active || !pendingPointer) return;
  applyTilt(active, pendingPointer.x, pendingPointer.y);
}

/** جایگزینی نامزد فعال و پاک‌کردن قبلی */
function setActive(card) {
  if (active === card) return;
  if (active) {
    const previous = active;
    // اگر کارت تازه همان کارت نیست، قبلی را رها کن
    if (!card || !previous.contains(card)) resetTilt(previous);
  }
  active = card;
  if (active) active.classList.add('is-tilting');
}

function onPointerMove(event) {
  if (shouldSkip() || event.pointerType === 'touch') return;

  const card = event.target instanceof Element ? event.target.closest(SELECTOR) : null;
  if (!card) {
    if (active) {
      resetTilt(active);
      active = null;
    }
    return;
  }

  setActive(card);
  pendingPointer = { x: event.clientX, y: event.clientY };
  if (rafId === null) rafId = requestAnimationFrame(flush);
}

function onPointerOut(event) {
  if (!active) return;
  // فقط وقتی که واقعاً از کارت بیرون می‌رویم (نه بین فرزندان)
  const next = event.relatedTarget;
  if (next instanceof Node && active.contains(next)) return;
  resetTilt(active);
  active = null;
}

function clearAll() {
  document.querySelectorAll(SELECTOR).forEach((card) => {
    card.style.transform = '';
    card.style.transition = '';
    card.classList.remove('is-tilting');
  });
  active = null;
}

function start() {
  if (shouldSkip()) return;
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerout', onPointerOut, { passive: true });
}

function stop() {
  document.removeEventListener('pointermove', onPointerMove);
  document.removeEventListener('pointerout', onPointerOut);
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = null;
  clearAll();
}

function onPreferenceChange() {
  const next = !reduceMotion.matches && !coarsePointer.matches;
  if (next === enabled) return;
  enabled = next;
  if (enabled) start();
  else stop();
}

/** راه‌اندازی — بی‌اثر اگر کتابخانه‌ای نباشد؛ هرگز خطا پرتاب نمی‌کند */
export function init() {
  start();
  reduceMotion.addEventListener?.('change', onPreferenceChange);
  coarsePointer.addEventListener?.('change', onPreferenceChange);
  // پس از رندر دوبارهٔ کارت‌ها (مثلاً تغییر فهرست خدمات) نیازی به کار خاصی نیست،
  // چون شنونده‌ها روی document کار می‌کنند و کارت‌های تازه را هم می‌گیرند.
}

export function destroy() {
  stop();
  reduceMotion.removeEventListener?.('change', onPreferenceChange);
  coarsePointer.removeEventListener?.('change', onPreferenceChange);
}
