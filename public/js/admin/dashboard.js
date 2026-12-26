/** داشبورد: نمای روز، هفته و ماه + آمار */
import { api, query } from '../core/api.js';
import { $, el, fa, icon, toast, escapeHtml, statusBadge } from '../core/ui.js';
import {
  todayISO,
  longLabel,
  weekday,
  startOfWeek,
  statCard,
  actionsHtml,
  bindActions,
  openAppointmentDetail,
  openBookingModal,
  emptyState,
  jalaliOf,
} from './shared.js';
import { addDaysISO, toJalali, jalaliMonthLength, jalaliMonthGrid, WEEKDAYS, WEEKDAYS_SHORT } from '/js/lib/jalali.js';
import { isoFromJalali } from '../core/calendar.js';

const dash = {
  mode: 'day',
  date: todayISO(),
  appts: new Map(),
};

const MODE_LABELS = { day: 'روز', week: 'هفته', month: 'ماه' };

function monthRange(jy, jm) {
  return { from: isoFromJalali(jy, jm, 1), to: isoFromJalali(jy, jm, jalaliMonthLength(jy, jm)) };
}

function shiftDate(iso, mode, dir) {
  if (mode === 'week') return addDaysISO(iso, 7 * dir);
  if (mode === 'month') {
    const j = jalaliOf(iso);
    let jm = j.jm + dir;
    let jy = j.jy;
    if (jm < 1) {
      jm = 12;
      jy -= 1;
    } else if (jm > 12) {
      jm = 1;
      jy += 1;
    }
    return isoFromJalali(jy, jm, 1);
  }
  return addDaysISO(iso, dir);
}

function rangeFor(date, mode) {
  if (mode === 'week') {
    const start = startOfWeek(date);
    return { from: start, to: addDaysISO(start, 6) };
  }
  if (mode === 'month') {
    const j = jalaliOf(date);
    return monthRange(j.jy, j.jm);
  }
  return { from: date, to: date };
}

export async function renderDashboard(host, ctx = {}) {
  const paint = async () => {
    ctx.setSub?.(`${longLabel(dash.date)} — نمای ${MODE_LABELS[dash.mode]}`);
    const range = rangeFor(dash.date, dash.mode);

    host.innerHTML = `
      <div class="toolbar">
        <div class="segmented" id="modeSeg">
          ${['day', 'week', 'month']
            .map(
              (m) =>
                `<button data-mode="${m}" class="${dash.mode === m ? 'is-active' : ''}">${MODE_LABELS[m]}</button>`
            )
            .join('')}
        </div>
        <div class="datebar-main">
          <button class="btn btn-ghost btn-icon" id="prevBtn" aria-label="قبلی">${icon('chevron-right')}</button>
          <button class="btn btn-ghost btn-icon" id="nextBtn" aria-label="بعدی">${icon('chevron-left')}</button>
          <div class="datebar-label"><b id="dashDate">${escapeHtml(longLabel(dash.date))}</b><span id="dashRange"></span></div>
          <button class="btn btn-sm" id="todayBtn">امروز</button>
        </div>
        <div class="row gap-8">
          <button class="btn btn-primary btn-sm" id="dashNewBtn">${icon('plus')} ثبت نوبت</button>
          <button class="btn btn-sm" id="dashCloseBtn">${icon('ban')} بستن روز</button>
        </div>
      </div>
      <div class="stat-grid" id="statHost">${'<div class="skeleton" style="height:96px"></div>'.repeat(4)}</div>
      <div id="dashBody"><div class="skeleton" style="height:320px"></div></div>`;

    wireStatic();

    try {
      const [overview, availability] = await Promise.all([
        api.get(`/api/admin/overview${query({ date: dash.date })}`),
        dash.mode === 'day'
          ? Promise.resolve(null)
          : api.get(`/api/admin/availability${query(range)}`),
      ]);

      dash.appts = new Map();
      for (const a of overview.day.appointments) dash.appts.set(a.id, a);
      if (availability) {
        for (const d of availability.days) for (const a of d.appointments) dash.appts.set(a.id, a);
      }

      $('#dashRange').textContent = range.from === range.to ? '' : `${range.from} → ${range.to}`;
      $('#statHost').innerHTML = statsMarkup(overview.stats);
      $('#dashBody').innerHTML = bodyMarkup(overview, availability);
      wireBody();
      updatePendingBadge(overview.stats.today.pending);
    } catch (err) {
      $('#dashBody').innerHTML = emptyState(err.message, 'alert');
    }
  };

  function wireStatic() {
    host.querySelectorAll('#modeSeg button').forEach((btn) => {
      btn.addEventListener('click', () => {
        dash.mode = btn.dataset.mode;
        paint();
      });
    });
    $('#prevBtn', host).addEventListener('click', () => {
      dash.date = shiftDate(dash.date, dash.mode, -1);
      paint();
    });
    $('#nextBtn', host).addEventListener('click', () => {
      dash.date = shiftDate(dash.date, dash.mode, 1);
      paint();
    });
    $('#todayBtn', host).addEventListener('click', () => {
      dash.date = todayISO();
      paint();
    });
    $('#dashNewBtn', host).addEventListener('click', () => {
      openBookingModal({ date: dash.date, onSaved: paint });
    });
    $('#dashCloseBtn', host).addEventListener('click', () => {
      location.hash = `#/closures?date=${dash.date}`;
    });
  }

  function wireBody() {
    bindActions(host, (id) => dash.appts.get(id), () => paint());

    host.querySelectorAll('[data-free]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openBookingModal({
          date: dash.date,
          startMinute: Number(btn.dataset.free),
          onSaved: paint,
        });
      });
    });

    host.querySelectorAll('[data-day]').forEach((node) => {
      node.addEventListener('click', () => {
        dash.date = node.dataset.day;
        dash.mode = 'day';
        paint();
      });
    });

    host.querySelectorAll('[data-appt]').forEach((node) => {
      node.addEventListener('click', (event) => {
        if (event.target.closest('[data-act]')) return;
        const appt = dash.appts.get(Number(node.dataset.appt));
        if (appt) openAppointmentDetail(appt, { onChanged: paint });
      });
    });
  }

  await paint();
}

function updatePendingBadge(count) {
  const badge = document.getElementById('pendingBadge');
  if (!badge) return;
  badge.textContent = fa(count);
  badge.classList.toggle('hidden', !count);
}

function statsMarkup(stats) {
  const t = stats.today;
  return [
    statCard({
      label: 'نوبت‌های امروز',
      value: t.total,
      foot: `${fa(stats.week.total)} نوبت در این هفته`,
      iconName: 'calendar',
    }),
    statCard({
      label: 'در انتظار تأیید',
      value: t.pending,
      foot: 'نیازمند بررسی منشی',
      iconName: 'clock',
      tone: t.pending ? 'var(--warn)' : '',
    }),
    statCard({
      label: 'انجام‌شده امروز',
      value: t.done,
      foot: `${fa(t.noShow)} عدم مراجعه`,
      iconName: 'check-circle',
      tone: t.done ? 'var(--success)' : '',
    }),
    statCard({
      label: 'کل بیماران',
      value: stats.totalPatients,
      foot: `${fa(stats.upcoming)} نوبت پیش رو`,
      iconName: 'users',
    }),
  ].join('');
}

function bodyMarkup(overview, availability) {
  if (dash.mode === 'week') return weekMarkup(availability.days);
  if (dash.mode === 'month') return monthMarkup(availability.days);
  return dayMarkup(overview);
}

/* ─── نمای روز ────────────────────────────────────────────────────────── */
function dayMarkup(overview) {
  const day = overview.day;
  const appts = day.appointments;
  const freeCount = day.slots.filter((s) => s.status === 'free').length;

  const rows = [];
  const usedAppts = new Set();

  for (const slot of day.slots) {
    const appt = appts.find((a) => a.start === slot.start);
    if (slot.status === 'closed') {
      rows.push(`
        <div class="tl-row is-closed">
          <div class="tl-time">${fa(slot.time)}</div>
          <div class="tl-body"><span class="tl-free">${icon('ban')} ${escapeHtml(day.closedReason || 'تعطیل')}</span></div>
          <div></div>
        </div>`);
      continue;
    }

    if (appt) {
      usedAppts.add(appt.id);
      rows.push(`
        <div class="tl-row is-booked" data-appt="${appt.id}" style="cursor:pointer">
          <div class="tl-time">${fa(appt.time)}</div>
          <div class="tl-body">
            <div style="min-width:0">
              <div class="tl-name">${escapeHtml(appt.patient.fullName)}</div>
              <div class="tl-meta">
                <span>${escapeHtml(appt.visitTypeLabel)}</span>
                ${appt.patient.age ? '<span>' + fa(appt.patient.age) + ' ساله</span>' : ''}
                <span style="direction:ltr">${escapeHtml(appt.patient.mobile || '—')}</span>
                ${appt.complaint ? '<span>· ' + escapeHtml(appt.complaint.slice(0, 32)) + '</span>' : ''}
                ${statusBadge(appt.status)}
              </div>
            </div>
          </div>
          <div class="tl-actions">${actionsHtml(appt)}</div>
        </div>`);
      continue;
    }

    if (slot.status === 'past') {
      rows.push(`
        <div class="tl-row">
          <div class="tl-time" style="opacity:.5">${fa(slot.time)}</div>
          <div class="tl-body"><span class="tl-free" style="opacity:.5">ساعت گذشته</span></div>
          <div></div>
        </div>`);
      continue;
    }

    rows.push(`
      <div class="tl-row">
        <div class="tl-time">${fa(slot.time)}</div>
        <div class="tl-body">
          <span class="tl-free">آزاد
            <button class="btn btn-sm btn-soft" data-free="${slot.start}">ثبت نوبت</button>
          </span>
        </div>
        <div></div>
      </div>`);
  }

  for (const appt of appts.filter((a) => !usedAppts.has(a.id))) {
    rows.push(`
      <div class="tl-row is-booked" data-appt="${appt.id}" style="cursor:pointer">
        <div class="tl-time">${fa(appt.time)}</div>
        <div class="tl-body">
          <div style="min-width:0">
            <div class="tl-name">${escapeHtml(appt.patient.fullName)}</div>
            <div class="tl-meta"><span>${escapeHtml(appt.visitTypeLabel)}</span>${statusBadge(appt.status)}</div>
          </div>
        </div>
        <div class="tl-actions">${actionsHtml(appt)}</div>
      </div>`);
  }

  const nextDays = (overview.nextDays || [])
    .map(
      (d) => `
      <div class="week-day${d.date === dash.date ? ' is-selected' : ''}${d.open ? '' : ' is-closed'}" data-day="${d.date}">
        <span class="week-day-name">${escapeHtml(d.weekdayLabel)}</span>
        <span class="week-day-num">${fa(d.jalali.jd)}</span>
        <span class="week-day-count">${d.open ? `${fa(d.counts.booked)} نوبت` : 'تعطیل'}</span>
      </div>`
    )
    .join('');

  return `
    <div class="card card-pad">
      <div class="card-head">
        <div>
          <div class="card-title">برنامهٔ روز</div>
          <div class="text-xs muted">${fa(appts.length)} نوبت — ${fa(freeCount)} ساعت آزاد${day.open ? '' : ' — تعطیل'}</div>
        </div>
        <button class="btn btn-sm" id="dayNewBtn">${icon('plus')} نوبت جدید</button>
      </div>
      <div class="timeline">${rows.length ? rows.join('') : emptyState('برای این روز نوبتی ثبت نشده است.')}</div>
    </div>

    <div class="card card-pad">
      <div class="card-head">
        <div class="card-title">هفتهٔ پیش رو</div>
        <span class="text-xs muted">برای دیدن روز، کلیک کنید</span>
      </div>
      <div class="week-strip">${nextDays}</div>
    </div>`;
}

/* ─── نمای هفته ───────────────────────────────────────────────────────── */
function weekMarkup(days) {
  const cols = days
    .map((day) => {
      const items = day.appointments
        .map(
          (a) => `
        <button class="board-item" data-appt="${a.id}">
          <b>${fa(a.time)}</b>
          <span>${escapeHtml(a.patient.fullName)}</span>
        </button>`
        )
        .join('');

      return `
      <div class="board-col">
        <div class="board-col-head">
          <div>
            <b>${escapeHtml(day.weekdayLabel)}</b>
            <span style="display:block">${fa(day.jalali.jd)} ${escapeHtml(day.jalali.jm === 0 ? '' : '')}</span>
          </div>
          <span>${day.open ? `${fa(day.counts.booked)} نوبت` : 'تعطیل'}</span>
        </div>
        ${items || `<div class="board-empty">${day.open ? 'خالی' : 'تعطیل'}</div>`}
      </div>`;
    })
    .join('');

  return `<div class="card card-pad"><div class="week-board">${cols}</div></div>`;
}

/* ─── نمای ماه ────────────────────────────────────────────────────────── */
function monthMarkup(days) {
  const map = new Map(days.map((d) => [d.date, d]));
  const j = jalaliOf(dash.date);
  const weeks = jalaliMonthGrid(j.jy, j.jm);

  const head = WEEKDAYS_SHORT.map((w) => `<div class="calendar-weekday">${w}</div>`).join('');

  const cells = weeks
    .flat()
    .map((dayNum) => {
      if (!dayNum) return '<div class="calendar-day is-empty"></div>';
      const iso = isoFromJalali(j.jy, j.jm, dayNum);
      const info = map.get(iso);
      const isToday = iso === todayISO();
      const booked = info?.counts.booked || 0;
      const free = info?.counts.free || 0;

      return `
        <div class="calendar-day${isToday ? ' is-today' : ''}${info && !info.open ? ' is-closed' : ''}${iso === dash.date ? ' is-selected' : ''}"
             data-day="${iso}" style="min-height:64px;aspect-ratio:auto;justify-content:flex-start;padding-top:8px">
          <span>${fa(dayNum)}</span>
          ${
            info
              ? info.open
                ? `<span class="cell-count">${fa(booked)} نوبت</span><span class="cell-count" style="color:var(--muted)">${fa(free)} آزاد</span>`
                : '<span class="cell-count" style="color:var(--muted)">تعطیل</span>'
              : ''
          }
        </div>`;
    })
    .join('');

  return `
    <div class="card card-pad">
      <div class="card-head">
        <div class="card-title">تقویم ماه</div>
        <span class="text-xs muted">برای مشاهدهٔ برنامهٔ روز کلیک کنید</span>
      </div>
      <div class="calendar">
        <div class="calendar-grid" style="gap:6px">${head}${cells}</div>
      </div>
    </div>`;
}