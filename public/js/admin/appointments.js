/** مدیریت نوبت‌ها: فهرست، جستجو، فیلتر، تغییر وضعیت و خروجی اکسل */
import { api, query } from '../core/api.js';
import { $, fa, icon, toast, escapeHtml, statusBadge, debounce, STATUS_META } from '../core/ui.js';
import { todayISO, longLabel, jalaliOf, startOfWeek, bindActions, openAppointmentDetail, openBookingModal, emptyState } from './shared.js';
import { addDaysISO, jalaliMonthLength } from '/js/lib/jalali.js';
import { isoFromJalali } from '../core/calendar.js';

const view = { q: '', status: 'all', range: 'month', limit: 150 };

function rangeDates() {
  const today = todayISO();
  if (view.range === 'today') return { from: today, to: today };
  if (view.range === 'week') {
    const start = startOfWeek(today);
    return { from: start, to: addDaysISO(start, 6) };
  }
  if (view.range === 'month') {
    const j = jalaliOf(today);
    return { from: isoFromJalali(j.jy, j.jm, 1), to: isoFromJalali(j.jy, j.jm, jalaliMonthLength(j.jy, j.jm)) };
  }
  if (view.range === 'future') return { from: today, to: addDaysISO(today, 60) };
  return {};
}

export async function renderAppointments(host, ctx = {}) {
  ctx.setSub?.('جستجو، فیلتر و مدیریت وضعیت نوبت‌ها');

  const paint = async () => {
    const { from, to } = rangeDates();
    host.innerHTML = `
      <div class="toolbar">
        <div class="filters" style="flex:1">
          <div class="field">
            <label>جستجو</label>
            <input class="input" id="qInput" placeholder="نام، موبایل، کد ملی یا کد پیگیری" value="${escapeHtml(view.q)}" />
          </div>
          <div class="field">
            <label>وضعیت</label>
            <select class="select" id="statusSelect">
              ${['all', 'pending', 'confirmed', 'done', 'no_show', 'cancelled']
                .map(
                  (s) =>
                    `<option value="${s}" ${view.status === s ? 'selected' : ''}>${
                      s === 'all' ? 'همه' : STATUS_META[s].label
                    }</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="field">
            <label>بازهٔ زمانی</label>
            <select class="select" id="rangeSelect">
              ${[
                ['month', 'این ماه'],
                ['today', 'امروز'],
                ['week', 'این هفته'],
                ['future', '۶۰ روز آینده'],
                ['all', 'همه'],
              ]
                .map(([v, l]) => `<option value="${v}" ${view.range === v ? 'selected' : ''}>${l}</option>`)
                .join('')}
            </select>
          </div>
          <div class="field">
            <label>&nbsp;</label>
            <a class="btn" id="exportBtn" href="/api/admin/export.csv${query({ ...rangeDates(), status: view.status })}">
              ${icon('download')} خروجی اکسل
            </a>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head" style="padding:16px 18px 0;margin-bottom:12px">
          <div class="card-title" id="countTitle">در حال بارگذاری…</div>
          <button class="btn btn-primary btn-sm" id="newBtn">${icon('plus')} ثبت نوبت</button>
        </div>
        <div id="tableHost" style="padding:0 0 6px">${'<div class="skeleton" style="height:44px;margin:8px 18px"></div>'.repeat(5)}</div>
      </div>`;

    $('#newBtn', host).addEventListener('click', () => openBookingModal({ onSaved: paint }));

    $('#qInput', host).addEventListener(
      'input',
      debounce((e) => {
        view.q = e.target.value.trim();
        load();
      }, 350)
    );

    $('#statusSelect', host).addEventListener('change', (e) => {
      view.status = e.target.value;
      $('#exportBtn', host)?.setAttribute(
        'href',
        `/api/admin/export.csv${query({ ...rangeDates(), status: view.status })}`
      );
      load();
    });

    $('#rangeSelect', host).addEventListener('change', (e) => {
      view.range = e.target.value;
      $('#exportBtn', host)?.setAttribute(
        'href',
        `/api/admin/export.csv${query({ ...rangeDates(), status: view.status })}`
      );
      load();
    });

    const load = async () => {
      const hostTable = $('#tableHost', host);
      try {
        const res = await api.get(`/api/admin/appointments${query({ ...rangeDates(), status: view.status, q: view.q, limit: view.limit })}`);
        $('#countTitle', host).textContent = `${fa(res.total)} نوبت`;
        if (!res.items.length) {
          hostTable.innerHTML = emptyState('نوبتی با این مشخصات پیدا نشد.', 'search');
          return;
        }
        hostTable.innerHTML = tableMarkup(res.items, res.total);
        bindActions(hostTable, (id) => res.items.find((a) => a.id === id), () => load());
        hostTable.querySelectorAll('[data-appt]').forEach((row) => {
          row.addEventListener('click', (event) => {
            if (event.target.closest('[data-act]')) return;
            const appt = res.items.find((a) => a.id === Number(row.dataset.appt));
            if (appt) openAppointmentDetail(appt, { onChanged: load });
          });
        });
        const moreBtn = $('#moreBtn', hostTable);
        if (moreBtn) {
          moreBtn.addEventListener('click', () => {
            view.limit += 150;
            load();
          });
        }
      } catch (err) {
        hostTable.innerHTML = emptyState(err.message, 'alert');
      }
    };

    await load();
  };

  await paint();
}

function tableMarkup(items, total) {
  const rows = items
    .map(
      (a) => `
      <tr data-appt="${a.id}" style="cursor:pointer">
        <td><span class="cell-strong" style="direction:ltr;display:inline-block">${escapeHtml(a.trackingCode)}</span></td>
        <td>${escapeHtml(a.jalaliLabel)}</td>
        <td class="cell-strong" style="font-variant-numeric:tabular-nums">${fa(a.time)}</td>
        <td>
          <div class="cell-strong">${escapeHtml(a.patient.fullName)}${a.patient.age ? ' <span class="text-xs muted">(' + fa(a.patient.age) + ' ساله)</span>' : ''}</div>
          <div class="text-xs muted" style="direction:ltr;text-align:right">${escapeHtml(a.patient.mobile || '—')}</div>
        </td>
        <td>${escapeHtml(a.visitTypeLabel)}</td>
        <td class="text-xs">${a.complaint ? escapeHtml(a.complaint.slice(0, 40)) : '—'}</td>
        <td>${statusBadge(a.status)}</td>
        <td>${a.source === 'online' ? '<span class="text-xs">آنلاین</span>' : '<span class="text-xs muted">دستی</span>'}</td>
        <td>${actionsMarkup(a)}</td>
      </tr>`
    )
    .join('');

  return `
    <div class="table-wrap">
      <table class="data">
        <thead>
          <tr>
            <th>کد پیگیری</th>
            <th>تاریخ</th>
            <th>ساعت</th>
            <th>بیمار</th>
            <th>نوع ویزیت</th>
            <th>مشکل</th>
            <th>وضعیت</th>
            <th>منبع</th>
            <th>اقدام</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    ${
      total > items.length
        ? `<div style="padding:12px;text-align:center"><button class="btn btn-sm" id="moreBtn">نمایش بیشتر (${fa(total - items.length)} نوبت دیگر)</button></div>`
        : ''
    }`;
}

function actionsMarkup(a) {
  const bits = [];
  if (a.status === 'pending') bits.push(`<button class="btn btn-sm btn-soft" data-act="confirmed" data-id="${a.id}">تأیید</button>`);
  if (a.status === 'pending' || a.status === 'confirmed') {
    bits.push(`<button class="btn btn-sm btn-success" data-act="done" data-id="${a.id}">انجام شد</button>`);
    bits.push(`<button class="btn btn-sm btn-danger" data-act="cancelled" data-id="${a.id}">لغو</button>`);
  }
  bits.push(
    `<button class="btn btn-sm btn-ghost btn-icon" data-act="delete" data-id="${a.id}" aria-label="حذف">${icon('trash')}</button>`
  );
  return `<div class="row-actions">${bits.join('')}</div>`;
}