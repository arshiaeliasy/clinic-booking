/** ابزارهای مشترک پنل مدیریت */
import { api, query } from '../core/api.js';
import {
  $,
  el,
  fa,
  icon,
  toast,
  statusBadge,
  setBusy,
  openModal,
  confirmDialog,
  escapeHtml,
  STATUS_META,
} from '../core/ui.js';
import { createCalendar, isoFromJalali } from '../core/calendar.js';
import { toJalali, addDaysISO, formatJalaliLong, WEEKDAYS } from '/js/lib/jalali.js';

const tehranFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tehran',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const todayISO = () => tehranFmt.format(new Date());

export function jalaliOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return toJalali(y, m, d);
}

export function longLabel(iso) {
  try {
    return `${WEEKDAYS[weekday(iso)]} ${formatJalaliLong(iso)}`;
  } catch {
    return iso;
  }
}

export function weekday(iso) {
  return (new Date(`${iso}T00:00:00Z`).getUTCDay() + 1) % 7;
}

/** شنبهٔ هفتهٔ شامل این تاریخ */
export function startOfWeek(iso) {
  return addDaysISO(iso, -weekday(iso));
}

export const state = {
  settings: null,
  settingsPromise: null,
  pendingCount: 0,
};

export async function loadSettings(force = false) {
  if (state.settings && !force) return state.settings;
  if (!state.settingsPromise || force) {
    state.settingsPromise = api.get('/api/admin/settings').then((res) => {
      state.settings = res;
      return res;
    });
  }
  return state.settingsPromise;
}

/* ─── کارت آماری ──────────────────────────────────────────────────────── */
export function statCard({ label, value, foot = '', iconName = 'calendar', tone = '' }) {
  return `
    <div class="stat">
      <div class="stat-label">${icon(iconName)}<span>${escapeHtml(label)}</span></div>
      <div class="stat-value" ${tone ? `style="color:${tone}"` : ''}>${fa(value)}</div>
      ${foot ? `<div class="stat-foot">${foot}</div>` : ''}
    </div>`;
}

/* ─── دکمه‌های اقدام نوبت ─────────────────────────────────────────────── */
export function actionsHtml(appt) {
  const id = appt.id;
  const bits = [];
  if (appt.status === 'pending') {
    bits.push(`<button class="btn btn-sm btn-soft" data-act="confirmed" data-id="${id}">تأیید</button>`);
  }
  if (appt.status === 'pending' || appt.status === 'confirmed') {
    bits.push(`<button class="btn btn-sm btn-success" data-act="done" data-id="${id}">انجام شد</button>`);
    bits.push(`<button class="btn btn-sm" data-act="no_show" data-id="${id}">عدم مراجعه</button>`);
    bits.push(`<button class="btn btn-sm btn-danger" data-act="cancelled" data-id="${id}">لغو</button>`);
  }
  if (appt.status === 'cancelled' || appt.status === 'done' || appt.status === 'no_show') {
    bits.push(`<button class="btn btn-sm btn-ghost" data-act="reopen" data-id="${id}">بازگردانی</button>`);
  }
  bits.push(
    `<button class="btn btn-sm btn-ghost btn-icon" data-act="delete" data-id="${id}" title="حذف نوبت" aria-label="حذف">${icon('trash')}</button>`
  );
  return `<div class="row-actions">${bits.join('')}</div>`;
}

export async function applyAction(act, appt, onDone) {
  if (act === 'delete') {
    const yes = await confirmDialog({
      title: 'حذف نوبت',
      message: `نوبت «${appt.patient.fullName}» در ${appt.jalaliLabel} ساعت ${appt.time} برای همیشه حذف شود؟`,
      confirmText: 'حذف کن',
    });
    if (!yes) return;
    try {
      await api.del(`/api/admin/appointments/${appt.id}`);
      toast('نوبت حذف شد.', 'success');
      onDone?.();
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }

  const status = act === 'reopen' ? 'pending' : act;
  if (act === 'cancelled') {
    const yes = await confirmDialog({
      title: 'لغو نوبت',
      message: `نوبت ${appt.patient.fullName} ساعت ${appt.time} لغو شود؟ این ساعت برای دیگران آزاد می‌شود.`,
      confirmText: 'بله، لغو کن',
    });
    if (!yes) return;
  }

  try {
    const res = await api.patch(`/api/admin/appointments/${appt.id}`, { status });
    toast(`وضعیت به «${STATUS_META[status]?.label || status}» تغییر کرد.`, 'success');
    onDone?.(res.appointment);
  } catch (err) {
    toast(err.message, 'error');
  }
}

/**
 * اتصال دکمه‌های اقدام در یک ناحیهٔ DOM.
 * فقط یک شنونده برای هر ریشه نصب می‌شود؛ تماس‌های بعدی (مثلاً پس از هر رندر
 * دوبارهٔ داشبورد یا جدول نوبت‌ها) فقط مرجع getAppt/onDone را به‌روز می‌کنند تا
 * اقدام‌ها چندبار اجرا نشوند.
 */
const actionBindings = new WeakMap();
export function bindActions(root, getAppt, onDone) {
  actionBindings.set(root, { getAppt, onDone });
  if (root.__actionsBound) return;
  root.__actionsBound = true;
  root.addEventListener('click', (event) => {
    const binding = actionBindings.get(root);
    if (!binding) return;
    const btn = event.target.closest('[data-act]');
    if (!btn || !root.contains(btn)) return;
    const appt = binding.getAppt(Number(btn.dataset.id));
    if (!appt) return;
    event.stopPropagation();
    applyAction(btn.dataset.act, appt, binding.onDone);
  });
}

/* ─── جزئیات نوبت ─────────────────────────────────────────────────────── */
export function openAppointmentDetail(appt, { onChanged } = {}) {
  const rows = [
    ['کد پیگیری', `<span style="direction:ltr;display:inline-block">${escapeHtml(appt.trackingCode)}</span>`],
    ['بیمار', escapeHtml(appt.patient.fullName)],
    ['موبایل', `<span style="direction:ltr;display:inline-block">${escapeHtml(appt.patient.mobile || '—')}</span>`],
    ...(appt.patient.nationalCode
      ? [['کد ملی', `<span style="direction:ltr;display:inline-block">${escapeHtml(appt.patient.nationalCode)}</span>`]]
      : []),
    ['سن', appt.patient.age ? `${fa(appt.patient.age)} ساله` : '—'],
    ['تاریخ', escapeHtml(appt.jalaliLabel)],
    ['ساعت', `${fa(appt.time)} تا ${fa(appt.endTime)}`],
    ['نوع ویزیت', escapeHtml(appt.visitTypeLabel)],
    ['وضعیت', statusBadge(appt.status)],
    ['منبع', appt.source === 'online' ? 'رزرو آنلاین' : 'ثبت دستی'],
    ...(appt.bookedForSelf
      ? []
      : [['رزروکننده', `${escapeHtml(appt.bookerName || '—')} — ${escapeHtml(appt.bookerMobile || '')}`]]),
    ...(appt.complaint ? [['مشکل', escapeHtml(appt.complaint)]] : []),
    ...(appt.note ? [['یادداشت', escapeHtml(appt.note)]] : []),
  ];

  const body = el('div', {
    html: `
      <div class="summary" style="border-style:solid">
        ${rows
          .map(
            ([k, v]) =>
              `<div class="summary-row"><span>${k}</span><b style="text-align:left;max-width:65%">${v}</b></div>`
          )
          .join('')}
      </div>
      ${
        appt.status !== 'cancelled'
          ? `<div class="row wrap" style="gap:8px;margin-top:16px">
               ${
                 appt.status === 'pending'
                   ? '<button class="btn btn-soft" data-act="confirmed">تأیید نوبت</button>'
                   : ''
               }
               ${
                 appt.status === 'confirmed' || appt.status === 'pending'
                   ? '<button class="btn btn-success" data-act="done">انجام شد</button><button class="btn" data-act="no_show">عدم مراجعه</button>'
                   : ''
               }
               <button class="btn btn-danger" data-act="cancelled">لغو نوبت</button>
             </div>`
          : ''
      }`,
  });

  const modal = openModal({ title: 'جزئیات نوبت', body, width: '480px' });

  body.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-act]');
    if (!btn) return;
    await applyAction(btn.dataset.act, appt, () => {
      modal.close();
      onChanged?.();
    });
  });
}

/* ─── ثبت نوبت دستی ───────────────────────────────────────────────────── */
export async function openBookingModal({ date, startMinute, onSaved } = {}) {
  const settings = await loadSettings();
  const visitTypes = settings.visitTypes || [];
  let selectedDate = date || null;
  let selectedStart = startMinute ?? null;
  let dayData = null;

  // اگر روزی انتخاب نشده، اولین روز باز با نوبت آزاد را پیشنهاد بده
  if (!selectedDate) {
    try {
      const res = await api.get(
        `/api/admin/availability${query({ from: todayISO(), to: addDaysISO(todayISO(), 14) })}`
      );
      const firstOpen = res.days.find((d) => d.open && d.counts.free > 0);
      selectedDate = firstOpen?.date || todayISO();
    } catch {
      selectedDate = todayISO();
    }
  }

  const body = el('div', {
    html: `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start" class="booking-modal-grid">
        <div>
          <div class="form-section-title">۱. انتخاب روز</div>
          <div id="modalCalendar"></div>
          <div class="form-section-title" style="margin-top:14px">۲. ساعت آزاد</div>
          <select class="select" id="mSlot"><option value="">ابتدا روز را انتخاب کنید</option></select>
          <p class="field-hint" id="mSlotHint" style="margin-top:6px"></p>
        </div>
        <div>
          <div class="form-section-title">۳. مشخصات بیمار</div>
          <div class="stack gap-10">
            <div class="field"><label>نام <span class="req">*</span></label><input class="input" id="mFirst" /><span class="field-error"></span></div>
            <div class="field"><label>نام خانوادگی <span class="req">*</span></label><input class="input" id="mLast" /><span class="field-error"></span></div>
            <div class="field"><label>موبایل <span class="req">*</span></label><input class="input" id="mMobile" dir="ltr" style="text-align:left" maxlength="11" /><span class="field-error"></span></div>
            <div class="field"><label>سن</label><input class="input" id="mAge" inputmode="numeric" maxlength="3" /><span class="field-error"></span></div>
            <div class="field"><label>کد ملی</label><input class="input" id="mNc" dir="ltr" style="text-align:left" maxlength="10" /><span class="field-error"></span></div>
            <div class="field">
              <label>نوع ویزیت</label>
              <select class="select" id="mType">
                ${visitTypes.map((t) => `<option value="${escapeHtml(t.key)}">${escapeHtml(t.label)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>وضعیت</label>
              <select class="select" id="mStatus">
                <option value="confirmed" selected>تأیید شده</option>
                <option value="pending">در انتظار تأیید</option>
              </select>
            </div>
            <div class="field span-2"><label>مشکل به صورت خلاصه</label><input class="input" id="mComplaint" placeholder="مثلاً گلودرد از دو روز پیش" /></div>
            <div class="field span-2"><label>یادداشت</label><input class="input" id="mNote" placeholder="مثلاً مراجعه تلفنی" /></div>
          </div>
        </div>
      </div>`,
  });

  const footer = [
    el('button', { class: 'btn btn-primary', id: 'mSubmit', html: `${icon('check')} ثبت نوبت` }),
    el('button', { class: 'btn btn-ghost', text: 'انصراف', onClick: () => modal.close() }),
  ];

  const slotSelect = body.querySelector('#mSlot');
  const hint = body.querySelector('#mSlotHint');
  let modalOpen = true;
  let slotRequestVersion = 0;
  let slotLoad = null;

  const modal = openModal({
    title: 'ثبت نوبت دستی',
    body,
    footer,
    width: '720px',
    onClose: () => {
      modalOpen = false;
      slotRequestVersion += 1;
      slotLoad = null;
      slotSelect.disabled = true;
    },
  });

  const j = jalaliOf(selectedDate);
  const calendar = createCalendar(body.querySelector('#modalCalendar'), {
    jy: j.jy,
    jm: j.jm,
    today: todayISO(),
    min: addDaysISO(todayISO(), -365),
    max: addDaysISO(todayISO(), 120),
    selected: selectedDate,
    onSelect: (iso) => {
      selectedDate = iso;
      selectedStart = null;
      loadSlots(iso);
    },
    onMonthChange: () => {},
  });

  async function loadSlots(iso) {
    if (slotLoad?.iso === iso) return slotLoad.promise;
    const requestVersion = ++slotRequestVersion;

    dayData = null;
    selectedStart = null;
    slotSelect.value = '';
    slotSelect.disabled = true;
    slotSelect.innerHTML = '<option value="">در حال بارگذاری…</option>';
    hint.textContent = '';
    const promise = (async () => {
      try {
        const res = await api.get(`/api/admin/availability${query({ from: iso, to: iso })}`);
        if (!modalOpen || requestVersion !== slotRequestVersion || selectedDate !== iso) return;
        if (!Array.isArray(res?.days)) throw new Error('پاسخ ساعت‌های روز معتبر نیست.');
        const day = res.days.find((entry) => entry?.date === iso && Array.isArray(entry.slots));
        if (!day) throw new Error('پاسخ ساعت‌های روز معتبر نیست.');
        dayData = day;
        const free = day.slots.filter((s) => s.status === 'free');
        if (!day.open) {
          slotSelect.innerHTML = '<option value="">مطب تعطیل است</option>';
          hint.textContent = day.closedReason || 'این روز تعطیل است.';
          return;
        }
        if (!free.length) {
          slotSelect.innerHTML = '<option value="">ساعت آزادی نیست</option>';
          hint.textContent = 'برای این روز ساعت آزادی باقی نمانده است.';
          return;
        }
        slotSelect.innerHTML =
          '<option value="">انتخاب ساعت…</option>' +
          free.map((s) => `<option value="${s.start}">${fa(s.time)}</option>`).join('');
        if (selectedStart != null) slotSelect.value = String(selectedStart);
        hint.textContent = `${fa(free.length)} ساعت آزاد در ${escapeHtml(day.label)}`;
      } catch (err) {
        if (!modalOpen || requestVersion !== slotRequestVersion || selectedDate !== iso) return;
        slotSelect.innerHTML = '<option value="">خطا در دریافت ساعت‌ها</option>';
        hint.textContent = err.message;
      } finally {
        if (modalOpen && requestVersion === slotRequestVersion && selectedDate === iso) {
          slotSelect.disabled = false;
          if (slotLoad?.promise === promise) slotLoad = null;
        }
      }
    })();
    slotLoad = { iso, promise };
    return promise;
  }

  await loadSlots(selectedDate);

  modal.box.querySelector('#mSubmit').addEventListener('click', async (event) => {
    if (!modalOpen) return;
    const btn = event.currentTarget;
    const start = slotSelect.value ? Number(slotSelect.value) : null;
    const selectable = dayData?.date === selectedDate && dayData.slots.some((slot) => slot.status === 'free' && slot.start === start);
    if (!selectable) {
      toast(slotSelect.disabled ? 'لطفاً تا دریافت ساعت‌های روز صبر کنید.' : 'ساعت نوبت را انتخاب کنید.', 'warn');
      return;
    }
    const payload = {
      firstName: body.querySelector('#mFirst').value.trim(),
      lastName: body.querySelector('#mLast').value.trim(),
      mobile: body.querySelector('#mMobile').value.trim(),
      age: body.querySelector('#mAge').value.trim() || null,
      complaint: body.querySelector('#mComplaint').value.trim(),
      nationalCode: body.querySelector('#mNc').value.trim(),
      visitType: body.querySelector('#mType').value,
      status: body.querySelector('#mStatus').value,
      note: body.querySelector('#mNote').value.trim(),
      forSelf: true,
      date: selectedDate,
      startMinute: start,
    };

    if (!payload.startMinute && payload.startMinute !== 0) {
      toast('ساعت نوبت را انتخاب کنید.', 'warn');
      return;
    }

    setBusy(btn, true, 'در حال ثبت…');
    try {
      await api.post('/api/admin/appointments', payload);
      toast('نوبت با موفقیت ثبت شد.', 'success');
      modal.close();
      onSaved?.();
    } catch (err) {
      if (err.status === 422 && err.details) {
        for (const [field, message] of Object.entries(err.details)) {
          const input = { firstName: '#mFirst', lastName: '#mLast', mobile: '#mMobile', age: '#mAge', complaint: '#mComplaint', nationalCode: '#mNc' }[field];
          if (!input) continue;
          const wrap = body.querySelector(input)?.closest('.field');
          wrap?.classList.add('has-error');
          const errNode = wrap?.querySelector('.field-error');
          if (errNode) errNode.textContent = message;
        }
        toast('اطلاعات بیمار کامل نیست.', 'warn');
      } else {
        toast(err.message, 'error');
      }
      if (modalOpen && err.status === 409) loadSlots(selectedDate);
    } finally {
      setBusy(btn, false);
    }
  });

  return { modal, calendar };
}

/* ─── خالی/بارگذاری ───────────────────────────────────────────────────── */
export function skeletonRows(count = 4) {
  return Array.from({ length: count }, () => '<div class="skeleton" style="height:46px"></div>').join('');
}

export function emptyState(message, iconName = 'file') {
  return `<div class="empty">${icon(iconName)}<div>${escapeHtml(message)}</div></div>`;
}
