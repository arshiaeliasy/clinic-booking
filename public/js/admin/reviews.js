/** مدیریت نظرات بیماران: بررسی، تأیید، رد، پاسخ مطب و حذف */
import { api, query } from '../core/api.js';
import { $, $$, fa, icon, toast, escapeHtml, setBusy, confirmDialog, openModal, el } from '../core/ui.js';
import { emptyState, skeletonRows, statCard } from './shared.js';

const view = { status: 'pending', q: '' };

const STATUS_META = {
  pending: { label: 'در انتظار تأیید', cls: 'badge-pending' },
  approved: { label: 'منتشر شده', cls: 'badge-done' },
  rejected: { label: 'رد شده', cls: 'badge-no_show' },
};

const TABS = [
  ['pending', 'در انتظار تأیید'],
  ['approved', 'منتشرشده'],
  ['rejected', 'رد شده'],
  ['', 'همه'],
];

const stars = (n) =>
  `<span class="stars" style="direction:ltr;display:inline-flex;gap:2px" aria-label="امتیاز ${fa(n)} از ۵">${[1, 2, 3, 4, 5]
    .map((i) => `<span class="star-glyph${i <= n ? ' is-on' : ''}">★</span>`)
    .join('')}</span>`;

export async function renderReviews(host, ctx = {}) {
  ctx.setSub?.('تأیید، رد و پاسخ به نظرات بیماران');
  if (ctx.query?.status !== undefined) view.status = ctx.query.status;

  host.innerHTML = `
    <div class="stat-grid" id="reviewStats">
      <div class="skeleton" style="height:96px"></div>
      <div class="skeleton" style="height:96px"></div>
      <div class="skeleton" style="height:96px"></div>
    </div>

    <div class="card card-pad" style="margin-top:16px">
      <div class="toolbar">
        <div class="segmented" id="reviewTabs">
          ${TABS.map(
            ([value, label]) =>
              `<button type="button" class="${view.status === value ? 'is-active' : ''}" data-status="${value}">
                 ${label} <span class="tab-count" data-count="${value}">۰</span>
               </button>`
          ).join('')}
        </div>
        <div class="filters" style="flex:1">
          <div class="field">
            <label>جست‌وجو</label>
            <input class="input" id="reviewSearch" placeholder="نام، متن نظر یا شمارهٔ موبایل" value="${escapeHtml(view.q)}" />
          </div>
        </div>
        <button class="btn btn-ghost btn-icon" id="refreshReviews" title="به‌روزرسانی">${icon('refresh')}</button>
      </div>

      <div id="reviewsList" style="margin-top:14px">${skeletonRows(4)}</div>
    </div>`;

  const list = $('#reviewsList', host);

  const load = async () => {
    list.innerHTML = skeletonRows(3);
    try {
      const res = await api.get(`/api/admin/reviews${query({ status: view.status, q: view.q, limit: 100 })}`);
      renderStats(res);
      renderList(res);
    } catch (err) {
      list.innerHTML = emptyState(err.message, 'alert');
    }
  };

  const renderStats = (res) => {
    const box = $('#reviewStats', host);
    const pending = res.counts?.pending || 0;
    box.innerHTML = [
      statCard({
        label: 'میانگین امتیاز منتشرشده',
        value: res.stats?.count ? `${res.stats.average} از ۵` : '—',
        foot: `${fa(res.stats?.count || 0)} نظر تأییدشده`,
        iconName: 'star',
      }),
      statCard({
        label: 'در انتظار تأیید',
        value: pending,
        foot: pending ? 'نیاز به بررسی دارد' : 'همه بررسی شده‌اند',
        iconName: 'clock',
        tone: pending ? 'var(--warn)' : '',
      }),
      statCard({
        label: 'کل نظرات ثبت‌شده',
        value: (res.counts?.pending || 0) + (res.counts?.approved || 0) + (res.counts?.rejected || 0),
        foot: `${fa(res.counts?.approved || 0)} منتشرشده · ${fa(res.counts?.rejected || 0)} رد شده`,
        iconName: 'chat',
      }),
    ].join('');

    $$('.tab-count', host).forEach((node) => {
      const key = node.dataset.count;
      const value = key === '' ? (res.counts?.pending || 0) + (res.counts?.approved || 0) + (res.counts?.rejected || 0) : res.counts?.[key] || 0;
      node.textContent = fa(value);
    });
  };

  const renderList = (res) => {
    if (!res.reviews.length) {
      list.innerHTML = emptyState(
        view.status === 'pending' ? 'نظر جدیدی در انتظار تأیید نیست.' : 'نظری با این فیلتر پیدا نشد.',
        'chat'
      );
      return;
    }

    list.innerHTML = res.reviews
      .map((r) => {
        const meta = STATUS_META[r.status] || STATUS_META.pending;
        return `
        <article class="review-row" data-id="${r.id}">
          <div class="review-row-head">
            <div class="review-row-main">
              <div class="row gap-8 wrap">
                <b>${escapeHtml(r.rawName || r.author)}</b>
                <span class="badge ${meta.cls}">${meta.label}</span>
                ${r.verified ? `<span class="badge badge-confirmed">بیمار تأییدشده</span>` : ''}
                ${stars(r.rating)}
              </div>
              <div class="text-xs muted" style="margin-top:4px">
                ${escapeHtml(r.createdLabel || '')}
                ${r.mobile ? ` · موبایل: <span style="direction:ltr;display:inline-block">${escapeHtml(r.mobile)}</span>` : ''}
                ${r.patientId ? ` · پروندهٔ بیمار #${fa(r.patientId)}` : ''}
              </div>
            </div>
            <div class="row-actions">
              ${r.status !== 'approved' ? `<button class="btn btn-sm btn-success" data-act="approved">${icon('check')} انتشار</button>` : ''}
              ${r.status !== 'rejected' ? `<button class="btn btn-sm btn-soft" data-act="rejected">رد</button>` : ''}
              <button class="btn btn-sm btn-ghost" data-act="reply">${icon('chat')} پاسخ</button>
              <button class="btn btn-sm btn-ghost btn-icon" data-act="delete" title="حذف">${icon('trash')}</button>
            </div>
          </div>
          <p class="review-row-body">${escapeHtml(r.body)}</p>
          ${
            r.reply
              ? `<div class="review-row-reply"><b>پاسخ مطب:</b> ${escapeHtml(r.reply)}</div>`
              : ''
          }
        </article>`;
      })
      .join('');

    list.querySelectorAll('.review-row').forEach((row) => {
      const id = Number(row.dataset.id);
      const review = res.reviews.find((x) => x.id === id);
      row.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'delete') return remove(review);
        if (act === 'reply') return openReply(review, load);
        return setStatus(review, act);
      });
    });
  };

  const setStatus = async (review, status) => {
    try {
      await api.patch(`/api/admin/reviews/${review.id}`, { status });
      toast(status === 'approved' ? 'نظر منتشر شد.' : 'نظر رد شد.', 'success');
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const remove = async (review) => {
    const yes = await confirmDialog({
      title: 'حذف نظر',
      message: `نظر «${review.rawName || review.author}» برای همیشه حذف شود؟`,
      confirmText: 'حذف کن',
    });
    if (!yes) return;
    try {
      await api.del(`/api/admin/reviews/${review.id}`);
      toast('نظر حذف شد.', 'success');
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const openReply = (review, onSaved) => {
    const body = el('div', {
      html: `
        <p class="text-xs muted" style="margin-bottom:8px">پاسخ شما با برچسب «پاسخ مطب» زیر نظر بیمار نمایش داده می‌شود.</p>
        <textarea class="textarea" id="replyText" rows="4" placeholder="مثلاً: ممنون از اعتماد شما؛ خوشحالیم که راضی بودید.">${escapeHtml(review.reply || '')}</textarea>`,
    });
    const modal = openModal({
      title: `پاسخ به ${review.rawName || review.author}`,
      body,
      width: '520px',
      footer: [
        el('button', {
          class: 'btn btn-primary',
          text: 'ذخیرهٔ پاسخ',
          onClick: async (event) => {
            const btn = event.currentTarget;
            const reply = body.querySelector('#replyText').value.trim();
            setBusy(btn, true, 'ذخیره…');
            try {
              await api.patch(`/api/admin/reviews/${review.id}`, { reply });
              toast('پاسخ ثبت شد.', 'success');
              modal.close();
              onSaved?.();
            } catch (err) {
              toast(err.message, 'error');
              setBusy(btn, false);
            }
          },
        }),
        el('button', { class: 'btn btn-ghost', text: 'انصراف', onClick: () => modal.close() }),
      ],
    });
  };

  $('#reviewTabs', host).addEventListener('click', (event) => {
    const tab = event.target.closest('button[data-status]');
    if (!tab) return;
    view.status = tab.dataset.status;
    $$('#reviewTabs button', host).forEach((t) => t.classList.toggle('is-active', t === tab));
    load();
  });

  let searchTimer = null;
  $('#reviewSearch', host).addEventListener('input', (event) => {
    view.q = event.target.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(load, 320);
  });

  $('#refreshReviews', host).addEventListener('click', load);

  await load();
}
