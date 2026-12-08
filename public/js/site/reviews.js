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
        <div style="color:var(--text);font-weight:700;margin-bottom:4px">هنوز نظری منتشر نشده است</div>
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
  for (const btn of document.querySelectorAll('#starPicker .star')) {
    const n = Number(btn.dataset.star);
    btn.classList.toggle('is-on', n <= value);
    btn.setAttribute('aria-checked', String(n === value));
  }
  const label = document.querySelector('#starPicker');
  if (label) label.dataset.value = String(value);
}

function openForm(scroll = true) {
  $('#reviewFormCard').classList.remove('hidden');
  if (scroll) $('#reviewFormCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => $('#rvName')?.focus(), 250);
}

function closeForm() {
  $('#reviewFormCard').classList.add('hidden');
  $('#reviewFormCard')?.reset();
}

function setError(name, message) {
  const node = document.querySelector(`[data-error="${name}"]`);
  if (!node) return;
  node.closest('.field')?.classList.add('has-error');
  node.textContent = message;
}

function clearErrors() {
  document.querySelectorAll('#reviewFormCard .field.has-error').forEach((f) => f.classList.remove('has-error'));
  document.querySelectorAll('#reviewFormCard .field-error').forEach((n) => (n.textContent = ''));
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
    state.rating = 0;
    paintStars(0);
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
      toast('اطلاعات نظر کامل نیست.', 'warn');
    } else {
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
  $('#loadMoreReviews')?.addEventListener('click', () => loadReviews());

  const picker = $('#starPicker');
  if (picker) {
    picker.addEventListener('click', (event) => {
      const btn = event.target.closest('.star');
      if (!btn) return;
      state.rating = Number(btn.dataset.star);
      paintStars(state.rating);
    });
    // پیمایش با کلیدهای جهت‌دار برای دسترس‌پذیری
    picker.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const step = event.key === 'ArrowRight' ? 1 : -1;
      state.rating = Math.min(5, Math.max(1, (state.rating || 0) + step));
      paintStars(state.rating);
    });
  }

  paintStars(0);
  return loadReviews({ reset: true });
}
