/** فهرست بیماران و سوابق مراجعه */
import { api, query } from '../core/api.js';
import { $, fa, icon, toast, escapeHtml, statusBadge, debounce, openModal } from '../core/ui.js';
import { emptyState } from './shared.js';

const PAGE_SIZE = 50;
const view = { q: '', items: [], total: 0, hasMore: false };

export async function renderPatients(host, ctx = {}) {
  ctx.setSub?.('جستجو در بیماران و مشاهدهٔ سوابق');

  host.innerHTML = `
    <div class="card card-pad">
      <div class="toolbar" style="margin-bottom:14px">
        <div class="field" style="flex:1;max-width:360px">
          <label>جستجوی بیمار</label>
          <input class="input" id="pq" placeholder="نام، نام خانوادگی، موبایل یا کد ملی" value="${escapeHtml(view.q)}" />
        </div>
        <span class="text-xs muted" id="pcount"></span>
      </div>
      <div id="pList">${'<div class="skeleton" style="height:52px;margin-bottom:8px"></div>'.repeat(6)}</div>
      <div id="pMore" style="margin-top:12px;text-align:center"></div>
    </div>`;

  const input = $('#pq', host);
  input.addEventListener(
    'input',
    debounce((e) => {
      view.q = e.target.value.trim();
      load();
    }, 350)
  );

  const patientRow = (p) => `
    <div class="patient-row" data-pid="${p.id}" style="cursor:pointer">
      <span class="avatar">${escapeHtml((p.firstName || '?').slice(0, 1) + (p.lastName || '').slice(0, 1))}</span>
      <div style="flex:1;min-width:0">
        <div class="cell-strong" style="font-size:13.5px">${escapeHtml(p.fullName)}</div>
        <div class="text-xs muted" style="direction:ltr;text-align:right">${escapeHtml(p.mobile || '—')}</div>
      </div>
      <div class="text-xs muted" style="text-align:left;min-width:120px">
        <div>${fa(p.visits)} مراجعه</div>
        <div>${p.lastDateLabel ? escapeHtml(p.lastDateLabel) : '—'}</div>
      </div>
    </div>`;

  const bindClicks = (list) => {
    list.querySelectorAll('[data-pid]').forEach((row) => {
      row.addEventListener('click', () => {
        const patient = view.items.find((p) => p.id === Number(row.dataset.pid));
        if (patient) openPatient(patient, load);
      });
    });
  };

  const paint = () => {
    const list = $('#pList', host);
    const more = $('#pMore', host);
    $('#pcount', host).textContent = view.total ? `${fa(view.total)} بیمار` : '';
    if (!view.items.length) {
      list.innerHTML = emptyState('بیماری با این مشخصات پیدا نشد.', 'users');
      more.innerHTML = '';
      return;
    }
    list.innerHTML = view.items.map(patientRow).join('');
    bindClicks(list);
    more.innerHTML = view.hasMore
      ? `<button class="btn ghost" id="pMoreBtn">نمایش بیماران بیشتر</button>`
      : '';
    $('#pMoreBtn', host)?.addEventListener('click', () => load({ append: true }));
  };

  const load = async ({ append = false } = {}) => {
    const list = $('#pList', host);
    const offset = append ? view.items.length : 0;
    if (append) $('#pMoreBtn', host).textContent = 'در حال بارگذاری…';
    else list.innerHTML = '<div class="skeleton" style="height:52px;margin-bottom:8px"></div>'.repeat(4);

    try {
      const res = await api.get(`/api/admin/patients${query({ q: view.q, limit: PAGE_SIZE, offset })}`);
      view.items = append ? view.items.concat(res.patients) : res.patients;
      view.total = res.total ?? view.items.length;
      view.hasMore = Boolean(res.hasMore);
      paint();
    } catch (err) {
      if (!append) {
        view.items = [];
        view.total = 0;
        view.hasMore = false;
      }
      list.innerHTML = append ? list.innerHTML : emptyState(err.message, 'alert');
      if (append) toast(err.message, 'error');
      $('#pMore', host).innerHTML = '';
    }
  };

  await load();
}

async function openPatient(patient, onChanged) {
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="summary" style="border-style:solid">
      <div class="summary-row"><span>نام</span><b>${escapeHtml(patient.fullName)}</b></div>
      <div class="summary-row"><span>موبایل</span><b style="direction:ltr">${escapeHtml(patient.mobile || '—')}</b></div>
      <div class="summary-row"><span>کد ملی</span><b style="direction:ltr">${escapeHtml(patient.nationalCode || '—')}</b></div>
      <div class="summary-row"><span>تعداد مراجعه</span><b>${fa(patient.visits)}</b></div>
      <div class="summary-row"><span>آخرین نوبت</span><b>${patient.lastDateLabel ? escapeHtml(patient.lastDateLabel) : '—'}</b></div>
    </div>
    <div class="form-section-title" style="margin-top:16px">سوابق نوبت</div>
    <div id="hist">در حال بارگذاری…</div>`;

  openModal({ title: 'پروندهٔ بیمار', body, width: '560px' });

  try {
    const res = await api.get(`/api/admin/appointments${query({ q: patient.mobile || patient.nationalCode || patient.fullName })}`);
    const items = res.items.filter((a) => a.patient.id === patient.id);
    const host = body.querySelector('#hist');
    if (!items.length) {
      host.innerHTML = '<p class="text-xs muted">سابقه‌ای ثبت نشده است.</p>';
      return;
    }
    host.innerHTML = items
      .map(
        (a) => `
        <div class="tl-row" style="grid-template-columns:1fr auto;margin-bottom:6px">
          <div>
            <div class="cell-strong" style="font-size:12.5px">${escapeHtml(a.jalaliLabel)} — ${fa(a.time)}</div>
            <div class="text-xs muted">${escapeHtml(a.visitTypeLabel)} ${a.note ? `— ${escapeHtml(a.note)}` : ''}</div>
          </div>
          <div>${statusBadge(a.status)}</div>
        </div>`
      )
      .join('');
  } catch (err) {
    body.querySelector('#hist').innerHTML = `<p class="text-xs" style="color:var(--danger)">${escapeHtml(err.message)}</p>`;
  }
}