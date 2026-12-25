/**
 * بخش «نظرات بیماران»: نمایش میانگین امتیاز، فهرست نظرات تأییدشده
 * و فرم ثبت نظر + ستاره‌دهی.
 */
import { api, query } from '../core/api.js';
import { $, el, fa, en, icon, toast, setBusy, escapeHtml } from '../core/ui.js';

const PAGE_SIZE = 6;

const state = {
  enabled: true,
  average: 0,
  count: 0,
  distribution: {},
  reviews: [],
  offset: 0,
  hasMore: false,
  rating: 0,
  loading: false,
};

const STARS = [5, 4, 3, 2, 1];
const REVIEW_FIELDS = {
  rating: '#starPicker',
  name: '#rvName',
  mobile: '#rvMobile',
  body: '#rvBody',
};
let reviewFocusTimer = null;

export const starsHtml = (rating, { size = 'sm' } = {}) =>
  `<span class="stars stars-${size}" role="img" aria-label="امتیاز ${fa(rating)} از ۵">${[1, 2, 3, 4, 5]
    .map((i) => `<span class="star-glyph${i <= Math.round(rating) ? ' is-on' : ''}" aria-hidden="true">★</span>`)
    .join('')}</span>`;

/* ─── خلاصهٔ امتیازها ─────────────────────────────────────────────────── */
function renderSummary() {
  const avg = state.average || 0;

  $('#ratingAverage').textContent = avg ? fa(avg.toFixed(1)) : '—';
  $('#ratingStars').innerHTML = avg
    ? `<span class="stars stars-lg" aria-hidden="true">${[1, 2, 3, 4, 5]
        .map((i) => `<span class="star-glyph${i <= Math.round(avg) ? ' is-on' : ''}">★</span>`)
        .join('')}</span>`
    : '';
  $('#ratingCount').textContent = state.count
    ? `از ${fa(state.count)} نظر ثبت‌شده`
    : 'هنوز امتیازی ثبت نشده است';

  const host = $('#ratingBars');
  if (!state.count) {
    host.innerHTML = `<p class="field-hint">با ثبت اولین نظر، امتیاز مطب اینجا نمایش داده می‌شود.</p>`;
  } else {
    host.innerHTML = STARS.map((star) => {
      const n = state.distribution?.[star] || 0;
      const pct = state.count ? Math.round((n / state.count) * 100) : 0;
      return `
        <div class="rating-bar">
          <span class="rating-bar-label">${fa(star)} ★</span>
          <span class="rating-bar-track"><span class="rating-bar-fill" style="width:${pct}%"></span></span>
          <span class="rating-bar-value">${fa(n)}</span>
        </div>`;
    }).join('');
  }

  // نشان امتیاز در هیرو
  const hero = $('#heroRating');
  if (hero) {
    hero.classList.toggle('hidden', !state.count);
    if (state.count) {
      $('#heroRatingStars').innerHTML = starsHtml(state.average, { size: 'sm' });
      $('#heroRatingValue').textContent = fa(state.average.toFixed(1));
      $('#heroRatingCount').textContent = fa(state.count);
    }
  }
}

/* ─── فهرست نظرات ─────────────────────────────────────────────────────── */
function reviewCard(review) {
  return `
    <article class="review-item">
      <div class="review-head">
        <span class="review-avatar" aria-hidden="true">${escapeHtml((review.author || 'ب').trim().charAt(0))}</span>
        <div class="review-meta">
          <div class="review-author">
            ${escapeHtml(review.author)}
            ${review.verified ? `<span class="review-verified">${icon('check-circle')} بیمار تأییدشده</span>` : ''}
          </div>
          <div class="review-date">${escapeHtml(review.createdLabel || '')}</div>
        </div>
        <div class="review-score">${starsHtml(review.rating)}</div>
      </div>
      <p class="review-body">${escapeHtml(review.body)}</p>
      ${
        review.reply
          ? `<div class="review-reply">
               <b>${icon('chat')} پاسخ مطب</b>
               <p>${escapeHtml(review.reply)}</p>
             </div>`
          : ''
      }
    </article>`;
}

function renderList() {
  const host = $('#reviewsList');
  if (!state.reviews.length) {
    host.innerHTML = `
      <div class="empty">
        ${icon('quote')}
        <div class="empty-title">هنوز نظری منتشر نشده است</div>
        <div class="text-xs">اولین نفری باشید که تجربهٔ خود را می‌نویسد.</div>
      </div>`;
  } else {
    host.innerHTML = state.reviews.map(reviewCard).join('');
  }
  $('#loadMoreReviews').classList.toggle('hidden', !state.hasMore);
}

async function loadReviews({ reset = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  if (reset) state.offset = 0;

  try {
    const res = await api.get(`/api/reviews${query({ limit: PAGE_SIZE, offset: state.offset })}`);
    state.enabled = res.enabled !== false;
    state.average = res.stats?.average || 0;
    state.count = res.stats?.count || 0;
    state.distribution = res.stats?.distribution || {};
    state.total = res.total || 0;
    state.hasMore = Boolean(res.hasMore);

    const list = res.reviews || [];
    state.reviews = reset || !state.offset ? list : state.reviews.concat(list);
    state.offset = state.reviews.length;

    document.querySelector('#reviews')?.classList.toggle('is-disabled', !state.enabled);
    renderSummary();
    renderList();
  } catch (err) {
    if (!state.reviews.length) {
      $('#reviewsList').innerHTML = `<div class="empty">${icon('alert')}<div>${escapeHtml(err.message)}</div></div>`;
    }
  } finally {
    state.loading = false;
  }
}

/* ─── فرم ثبت نظر ─────────────────────────────────────────────────────── */
function paintStars(value) {
  const tabStop = value || 1;
  for (const btn of document.querySelectorAll('#starPicker .star')) {
    const n = Number(btn.dataset.star);
    btn.classList.toggle('is-on', n <= value);
    btn.setAttribute('aria-checked', String(n === value));
    btn.tabIndex = n === tabStop ? 0 : -1;
  }
  const label = document.querySelector('#starPicker');
  if (label) label.dataset.value = String(value);
}

function openForm(scroll = true) {
  $('#reviewFormCard').classList.remove('hidden');
  clearTimeout(reviewFocusTimer);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (scroll) {
    const behavior = reducedMotion ? 'auto' : 'smooth';
    $('#reviewFormCard').scrollIntoView({ behavior, block: 'center' });
  }
  if (reducedMotion || !scroll) $('#rvName')?.focus({ preventScroll: true });
  else reviewFocusTimer = setTimeout(() => $('#rvName')?.focus({ preventScroll: true }), 250);
}

function closeForm() {
  clearTimeout(reviewFocusTimer);
  $('#reviewFormCard').classList.add('hidden');
  $('#reviewFormCard')?.reset();
  state.rating = 0;
  paintStars(0);
  clearErrors();
  $('#writeReview')?.focus({ preventScroll: true });
}

function setError(name, message) {
  const node = Array.from(document.querySelectorAll('#reviewFormCard [data-error]')).find(
    (item) => item.dataset.error === name
  );
  if (!node) return;
  node.closest('.field')?.classList.add('has-error');
  node.textContent = message;
  document.querySelector(REVIEW_FIELDS[name])?.setAttribute('aria-invalid', 'true');
}

function clearErrors() {
  document.querySelectorAll('#reviewFormCard .field.has-error').forEach((f) => f.classList.remove('has-error'));
  document.querySelectorAll('#reviewFormCard .field-error:not(#reviewError)').forEach((n) => (n.textContent = ''));
  Object.values(REVIEW_FIELDS).forEach((selector) => document.querySelector(selector)?.removeAttribute('aria-invalid'));
  const summary = $('#reviewError');
  if (summary) {
    summary.textContent = '';
    summary.classList.add('hidden');
  }
}

function clearFieldError(name) {
  const field = document.querySelector(REVIEW_FIELDS[name]);
  if (name === 'rating' && !state.rating) return;
  if (name === 'name' && field.value.trim().length < 2) return;
  if (name === 'mobile') {
    const mobile = en(field.value).replace(/[\s-]/g, '');
    if (mobile && !/^09\d{9}$/.test(mobile)) return;
  }
  if (name === 'body' && field.value.trim().length < (state.minLength || 10)) return;
  const node = Array.from(document.querySelectorAll('#reviewFormCard [data-error]')).find(
    (item) => item.dataset.error === name
  );
  if (node) {
    node.textContent = '';
    node.closest('.field')?.classList.remove('has-error');
  }
  document.querySelector(REVIEW_FIELDS[name])?.removeAttribute('aria-invalid');
  if (!document.querySelector('#reviewFormCard .field.has-error')) {
    const summary = $('#reviewError');
    if (summary) {
      summary.textContent = '';
      summary.classList.add('hidden');
    }
  }
}

function showReviewError(message, focus = true) {
  const summary = $('#reviewError');
  if (!summary) return;
  summary.textContent = message;
  summary.classList.remove('hidden');
  if (focus) summary.focus({ preventScroll: true });
}

function focusFirstError(errors) {
  const name = Object.keys(REVIEW_FIELDS).find((field) => errors[field]);
  if (!name) {
    showReviewError('اطلاعات نظر کامل نیست.');
    return;
  }
  let target = document.querySelector(REVIEW_FIELDS[name]);
  if (name === 'rating') target = target?.querySelector('.star[tabindex="0"], .star');
  target?.focus({ preventScroll: true });
}

async function submitReview(event) {
  event.preventDefault();
  clearErrors();

  const minLength = state.minLength || 10;
  const name = $('#rvName').value.trim();
  const mobile = en($('#rvMobile').value).replace(/[\s-]/g, '');
  const body = $('#rvBody').value.trim();
  const rating = state.rating;

  const errors = {};
  if (name.length < 2) errors.name = 'نام خود را وارد کنید.';
  if (!rating) errors.rating = 'امتیاز خود را انتخاب کنید.';
  if (body.length < minLength) errors.body = `متن نظر باید حداقل ${fa(minLength)} حرف باشد.`;
  if (mobile && !/^09\d{9}$/.test(mobile)) errors.mobile = 'شمارهٔ موبایل معتبر نیست.';

  if (Object.keys(errors).length) {
    for (const [k, v] of Object.entries(errors)) setError(k, v);
    showReviewError('لطفاً خطاهای فرم را برطرف کنید.', false);
    focusFirstError(errors);
    toast('لطفاً خطاهای فرم را برطرف کنید.', 'warn');
    return;
  }

  const btn = $('#submitReview');
  setBusy(btn, true, 'در حال ثبت…');

  try {
    const res = await api.post('/api/reviews', {
      name,
      mobile,
      rating,
      body,
      website: $('#rvWebsite')?.value || '',
    });
    toast(res.message, 'success', 7000);
    closeForm();
    if (res.pending) {
      // نظر در انتظار تأیید است و در فهرست عمومی دیده نمی‌شود
      const host = $('#reviewsList');
      if (!host.querySelector('.review-pending')) {
        host.insertAdjacentHTML(
          'afterbegin',
          `<div class="review-pending">${icon('clock')} نظر شما ثبت شد و پس از تأیید مطب در همین صفحه منتشر می‌شود.</div>`
        );
      }
    } else {
      await loadReviews({ reset: true });
    }
  } catch (err) {
    if (err.status === 422 && err.details) {
      for (const [field, message] of Object.entries(err.details)) setError(field, message);
      showReviewError('اطلاعات نظر کامل نیست.', false);
      focusFirstError(err.details);
      toast('اطلاعات نظر کامل نیست.', 'warn');
    } else {
      showReviewError(err.message);
      toast(err.message, 'error', 6000);
    }
  } finally {
    setBusy(btn, false);
  }
}

/* ─── راه‌اندازی ──────────────────────────────────────────────────────── */
export function initReviews(settings = {}) {
  state.enabled = settings?.enabled !== false;
  state.minLength = Number(settings?.minLength) || 10;

  if (state.enabled === false) {
    $('#reviews')?.classList.add('is-disabled');
    $('#writeReview')?.classList.add('hidden');
  }

  $('#writeReview')?.addEventListener('click', () => openForm());
  $('#cancelReview')?.addEventListener('click', closeForm);
  $('#reviewFormCard')?.addEventListener('submit', submitReview);
  for (const [name, selector] of Object.entries(REVIEW_FIELDS)) {
    if (name === 'rating') continue;
    document.querySelector(selector)?.addEventListener('input', () => clearFieldError(name));
  }
  $('#loadMoreReviews')?.addEventListener('click', () => loadReviews());

  const picker = $('#starPicker');
  if (picker) {
    const selectRating = (value, focus = false) => {
      state.rating = Math.min(5, Math.max(1, value));
      paintStars(state.rating);
      clearFieldError('rating');
      if (focus) picker.querySelector(`[data-star="${state.rating}"]`)?.focus({ preventScroll: true });
    };
    picker.addEventListener('click', (event) => {
      const btn = event.target.closest('.star');
      if (!btn) return;
      selectRating(Number(btn.dataset.star), true);
    });
    // جهت بصری ستاره‌ها LTR است؛ کلیدهای عمودی نیز همان افزایش/کاهش را دارند.
    picker.addEventListener('keydown', (event) => {
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        selectRating(event.key === 'Home' ? 1 : 5, true);
        return;
      }
      const moves = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };
      if (!(event.key in moves)) return;
      event.preventDefault();
      const current = Number(event.target.closest('.star')?.dataset.star) || state.rating || 1;
      const next = ((current - 1 + moves[event.key] + 5) % 5) + 1;
      selectRating(next, true);
    });
  }

  paintStars(0);
  return loadReviews({ reset: true });
}
