/** حساب بیمار: ورود با کد پیامکی، نوبت‌های من، اعضای خانواده، پیوست‌ها، جابه‌جایی و لغو نوبت */
import { api } from '../core/api.js';
import { $, el, fa, en, icon, toast, setBusy, statusBadge, escapeHtml, copyText, confirmDialog, openModal } from '../core/ui.js';
import { createCalendar } from '../core/calendar.js';
import { toJalali, addDaysISO } from '/js/lib/jalali.js';

const isoToJalali = (iso) => {
  const [y, m, d] = String(iso).split('-').map(Number);
  return toJalali(y, m, d);
};

const state = {
  patient: null,
  appointments: [],
  family: [],
  attachments: [],
  mobile: '',
  onLogin: null,
};

export function currentPatient() {
  return state.patient;
}

function showLoginStep(step) {
  $('#loginStep1')?.classList.toggle('hidden', step !== 1);
  $('#loginStep2')?.classList.toggle('hidden', step !== 2);
}

function paintAccount() {
  const loggedIn = Boolean(state.patient);
  $('#accountAuth')?.classList.toggle('hidden', loggedIn);
  $('#accountPanel')?.classList.toggle('hidden', !loggedIn);
  if (!loggedIn) {
    showLoginStep(1);
    return;
  }

  $('#accName').textContent = state.patient.fullName;
  $('#accMeta').textContent = `${fa(state.patient.mobile)}${state.patient.age ? ` • ${fa(state.patient.age)} ساله` : ''}`;
  $('#pfName').value = state.patient.firstName === 'بیمار' ? '' : state.patient.firstName;
  $('#pfAge').value = state.patient.age || '';
}

function appointmentCard(appt, { past = false } = {}) {
  const canCancel = !past && ['pending', 'confirmed'].includes(appt.status);
  const canMove = !past && appt.canReschedule === true;
  const forSelf = appt.bookedForSelf;
  const links = appt.links || {};
  return `
    <div class="appt-card${past ? ' is-past' : ''}">
      <div class="appt-main">
        <div class="appt-when">${escapeHtml(appt.jalaliLabel)} — ساعت ${fa(appt.time)}</div>
        <div class="appt-meta">
          <span>کد رزرو: <b class="appt-code">${escapeHtml(appt.trackingCode)}</b></span>
          <span>${escapeHtml(appt.visitTypeLabel)}</span>
          <span>${forSelf ? 'برای خودم' : `برای ${escapeHtml(appt.patient.fullName)}`}</span>
        </div>
        ${appt.complaint ? `<div class="appt-meta"><span>مشکل: ${escapeHtml(appt.complaint)}</span></div>` : ''}
        ${
          links.calendarIcs || links.intake
            ? `<div class="appt-links">
                 ${
                   links.calendarIcs
                     ? `<a class="appt-link" href="${escapeHtml(links.calendarIcs)}" download>📅 افزودن به تقویم</a>`
                     : ''
                 }
                 ${
                   links.intake
                     ? `<a class="appt-link" href="${escapeHtml(links.intake)}" target="_blank" rel="noopener">📝 فرم پیش از ویزیت</a>`
                     : ''
                 }
               </div>`
            : ''
        }
      </div>
      <div class="appt-actions">
        ${statusBadge(appt.status)}
        <div class="row" style="gap: 6px">
          <button class="btn btn-sm btn-ghost btn-icon" data-copy="${escapeHtml(appt.trackingCode)}" title="کپی کد رزرو" aria-label="کپی کد رزرو">
            ${icon('copy')}
          </button>
          ${canMove ? `<button class="btn btn-sm btn-soft" data-move="${escapeHtml(appt.trackingCode)}">🔁 جابه‌جایی</button>` : ''}
          ${canCancel ? `<button class="btn btn-sm btn-danger" data-cancel="${escapeHtml(appt.trackingCode)}">لغو</button>` : ''}
        </div>
      </div>
    </div>`;
}

function paintAppointments() {
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = state.appointments.filter((a) => a.date >= today && a.status !== 'cancelled' && a.status !== 'done');
  const past = state.appointments.filter((a) => !upcoming.includes(a));

  const up = $('#upcomingList');
  const ps = $('#pastList');
  if (!up || !ps) return;

  up.innerHTML = upcoming.length
    ? upcoming
        .slice()
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
        .map((a) => appointmentCard(a))
        .join('')
    : `<div class="empty" style="padding: 22px 8px">
         ${icon('calendar')}
         <div style="color: var(--text); font-weight: 700; margin-bottom: 4px">نوبت فعالی ندارید</div>
         <a href="#booking" class="text-xs" style="color: var(--brand-2)">همین حالا نوبت بگیرید</a>
       </div>`;

  ps.innerHTML = past.length
    ? past
        .slice(0, 8)
        .map((a) => appointmentCard(a, { past: true }))
        .join('')
    : '<p class="text-xs muted">سابقه‌ای ثبت نشده است.</p>';

  bindAppointmentActions(up);
  bindAppointmentActions(ps);
}

function bindAppointmentActions(root) {
  root.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => copyText(btn.dataset.copy));
  });
  root.querySelectorAll('[data-move]').forEach((btn) => {
    btn.addEventListener('click', () => openReschedule(btn.dataset.move));
  });
  root.querySelectorAll('[data-cancel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const yes = await confirmDialog({
        title: 'لغو نوبت',
        message: `نوبت با کد ${btn.dataset.cancel} لغو شود؟ این ساعت برای بیماران دیگر آزاد می‌شود.`,
        confirmText: 'بله، لغو کن',
      });
      if (!yes) return;
      setBusy(btn, true, '…');
      try {
        await api.post(`/api/appointments/${encodeURIComponent(btn.dataset.cancel)}/cancel`, {
          mobile: state.patient.mobile,
        });
        toast('نوبت لغو شد.', 'success');
        await loadAppointments();
        document.dispatchEvent(new CustomEvent('appointments:changed'));
      } catch (err) {
        toast(err.message, 'error');
        setBusy(btn, false);
      }
    });
  });
}

/* ─── جابه‌جایی نوبت ──────────────────────────────────────────────────── */
function openReschedule(code) {
  const today = new Date().toISOString().slice(0, 10);
  let picked = { date: null, start: null };

  const body = el('div', {
    html: `
      <p class="field-hint" style="margin-bottom:10px">روز و ساعت تازه را انتخاب کنید؛ ساعت قبلی آزاد می‌شود.</p>
      <div id="moveCalendar" style="padding:10px;border:1px solid var(--line);border-radius:14px"></div>
      <div class="field" style="margin-top:12px">
        <label>ساعت آزاد</label>
        <select class="select" id="moveSlot"><option value="">ابتدا روز را انتخاب کنید</option></select>
        <span class="field-hint" id="moveHint"></span>
      </div>`,
  });

  const modal = openModal({
    title: `🔁 جابه‌جایی نوبت ${code}`,
    body,
    width: '460px',
    footer: [
      el('button', {
        class: 'btn btn-primary',
        text: 'ثبت جابه‌جایی',
        id: 'moveSubmit',
        onClick: async (event) => {
          if (!picked.date || picked.start === null) return toast('روز و ساعت تازه را انتخاب کنید.', 'warn');
          const btn = event.currentTarget;
          setBusy(btn, true, 'در حال ثبت…');
          try {
            await api.post(`/api/appointments/${encodeURIComponent(code)}/reschedule`, {
              mobile: state.patient.mobile,
              date: picked.date,
              startMinute: picked.start,
            });
            toast('نوبت شما جابه‌جا شد. ✅', 'success');
            modal.close();
            await loadAppointments();
          } catch (err) {
            toast(err.message, 'error', 6000);
            setBusy(btn, false);
          }
        },
      }),
      el('button', { class: 'btn btn-ghost', text: 'انصراف', onClick: () => modal.close() }),
    ],
  });

  const slotSelect = body.querySelector('#moveSlot');
  const hint = body.querySelector('#moveHint');

  const calendar = createCalendar(body.querySelector('#moveCalendar'), {
    jy: isoToJalali(today).jy,
    jm: isoToJalali(today).jm,
    today,
    min: today,
    max: addDaysISO(today, 60),
    onSelect: async (iso) => {
      picked.date = iso;
      picked.start = null;
      slotSelect.innerHTML = '<option value="">در حال بارگذاری…</option>';
      try {
        const res = await api.get(`/api/availability?date=${iso}`);
        const day = res.day;
        const free = day.slots.filter((s) => s.status === 'free');
        if (!day.open) {
          slotSelect.innerHTML = '<option value="">مطب تعطیل است</option>';
          hint.textContent = day.closedReason || '';
          return;
        }
        if (!free.length) {
          slotSelect.innerHTML = '<option value="">ساعت آزادی نیست</option>';
          hint.textContent = 'برای این روز ساعت آزادی نمانده است.';
          return;
        }
        slotSelect.innerHTML =
          '<option value="">انتخاب ساعت…</option>' + free.map((s) => `<option value="${s.start}">${fa(s.time)}</option>`).join('');
        hint.textContent = `${fa(free.length)} ساعت آزاد در ${day.label}`;
      } catch (err) {
        slotSelect.innerHTML = '<option value="">خطا در دریافت ساعت‌ها</option>';
        hint.textContent = err.message;
      }
    },
    onMonthChange: () => {},
  });
  slotSelect.addEventListener('change', () => {
    picked.start = slotSelect.value === '' ? null : Number(slotSelect.value);
  });
  return { modal, calendar };
}

/* ─── اعضای خانواده ───────────────────────────────────────────────────── */
async function loadFamily() {
  if (!state.patient) return;
  try {
    const res = await api.get('/api/patient/family');
    state.family = res.members || [];
    paintFamily();
  } catch {
    /* اختیاری */
  }
}

function paintFamily() {
  const host = document.querySelector('#familyList');
  if (!host) return;
  if (!state.family.length) {
    host.innerHTML = '<p class="text-xs muted">هنوز عضوی ثبت نشده است.</p>';
    return;
  }
  host.innerHTML = state.family
    .map(
      (m) => `<div class="family-row">
        <div>
          <div class="fam-name">${escapeHtml(m.fullName)}${m.relation ? ` <span class="text-xs muted">(${escapeHtml(m.relation)})</span>` : ''}</div>
          <div class="fam-meta">${fa(m.mobile)}${m.age ? ` • ${fa(m.age)} ساله` : ''}</div>
        </div>
        <div class="family-actions">
          <button class="btn btn-sm btn-soft" data-book-for="${escapeHtml(m.firstName)}|${escapeHtml(m.lastName)}|${escapeHtml(m.mobile)}">رزرو نوبت</button>
          <button class="btn btn-sm btn-ghost btn-icon" data-remove-family="${m.id}" title="حذف" aria-label="حذف">${icon('trash')}</button>
        </div>
      </div>`
    )
    .join('');

  host.querySelectorAll('[data-book-for]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [firstName, lastName, mobile] = btn.dataset.bookFor.split('|');
      const set = (id, value) => {
        const node = document.querySelector(id);
        if (node) node.value = value;
      };
      set('#firstName', firstName);
      set('#lastName', lastName);
      set('#mobile', mobile);
      set('#age', '');
      set('#nationalCode', '');
      const forSelf = document.querySelector('#forSelf');
      if (forSelf) forSelf.checked = true;
      toast(`اطلاعات ${firstName} در فرم رزرو پر شد. 📝`, 'success');
      document.querySelector('#booking')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  host.querySelectorAll('[data-remove-family]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.del(`/api/patient/family/${btn.dataset.removeFamily}`);
        toast('عضو خانواده حذف شد.', 'success');
        await loadFamily();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });
}

async function addFamilyMember() {
  const btn = document.querySelector('#familyAdd');
  const name = (document.querySelector('#famName')?.value || '').trim().split(' ');
  const mobile = en(document.querySelector('#famMobile')?.value || '').replace(/[\s-]/g, '');
  const age = Number(en(document.querySelector('#famAge')?.value || '')) || null;
  const relation = (document.querySelector('#famRelation')?.value || '').trim();
  if (!name[0]) return toast('نام عضو خانواده را وارد کنید.', 'warn');
  if (!/^09\d{9}$/.test(mobile)) return toast('شمارهٔ موبایل عضو خانواده معتبر نیست.', 'warn');

  setBusy(btn, true, '…');
  try {
    await api.post('/api/patient/family', {
      firstName: name[0],
      lastName: name.slice(1).join(' '),
      mobile,
      age,
      relation,
    });
    ['#famName', '#famMobile', '#famAge', '#famRelation'].forEach((id) => {
      const node = document.querySelector(id);
      if (node) node.value = '';
    });
    toast('عضو خانواده اضافه شد. 👨‍👩‍👧', 'success');
    await loadFamily();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    setBusy(btn, false);
  }
}

/* ─── پیوست‌های پرونده ────────────────────────────────────────────────── */
async function loadAttachments() {
  if (!state.patient) return;
  try {
    const res = await api.get('/api/patient/attachments');
    state.attachments = res.attachments || [];
    paintAttachments();
  } catch {
    /* اختیاری */
  }
}

function paintAttachments() {
  const host = document.querySelector('#attachmentList');
  if (!host) return;
  if (!state.attachments.length) {
    host.innerHTML = '<p class="text-xs muted">فایلی ارسال نشده است.</p>';
    return;
  }
  host.innerHTML = state.attachments
    .map(
      (a) => `<div class="attachment-row">
        ${
          a.isImage
            ? `<img class="attachment-thumb" src="${escapeHtml(a.url)}" alt="${escapeHtml(a.title)}" loading="lazy" />`
            : `<span class="attachment-icon" aria-hidden="true">📄</span>`
        }
        <div style="flex:1;min-width:0">
          <div class="att-title">${escapeHtml(a.title)}</div>
          <div class="text-xs muted">${escapeHtml(a.patientName || '')} • ${fa(Math.round(a.size / 1024))} کیلوبایت</div>
        </div>
        <div class="family-actions">
          <a class="btn btn-sm btn-ghost" href="${escapeHtml(a.url)}" target="_blank" rel="noopener">نمایش</a>
          <button class="btn btn-sm btn-ghost btn-icon" data-remove-attachment="${a.id}" title="حذف" aria-label="حذف">${icon('trash')}</button>
        </div>
      </div>`
    )
    .join('');

  host.querySelectorAll('[data-remove-attachment]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.del(`/api/patient/attachments/${btn.dataset.removeAttachment}`);
        toast('فایل حذف شد.', 'success');
        await loadAttachments();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });
}

async function uploadAttachment() {
  const btn = document.querySelector('#attachmentUpload');
  const input = document.querySelector('#attachmentInput');
  const file = input?.files?.[0];
  if (!file) return toast('ابتدا فایل را انتخاب کنید.', 'warn');
  if (file.size > 5 * 1024 * 1024) return toast('حجم فایل باید کمتر از ۵ مگابایت باشد.', 'warn');

  const title = (document.querySelector('#attachmentTitle')?.value || '').trim() || file.name;
  setBusy(btn, true, 'در حال ارسال…');
  try {
    const params = new URLSearchParams({ name: file.name, title });
    const res = await fetch(`/api/patient/attachments?${params.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Requested-With': 'fetch' },
      body: file,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok === false) throw new Error(data?.error || 'ارسال فایل ناموفق بود.');
    toast('فایل ارسال شد. 📎', 'success');
    if (input) input.value = '';
    const titleNode = document.querySelector('#attachmentTitle');
    if (titleNode) titleNode.value = '';
    await loadAttachments();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    setBusy(btn, false);
  }
}

async function loadAppointments() {
  if (!state.patient) return;
  try {
    const res = await api.get('/api/patient/appointments');
    state.appointments = res.appointments || [];
    paintAppointments();
  } catch (err) {
    if (err.status === 401) {
      state.patient = null;
      paintAccount();
    } else {
      toast(err.message, 'error');
    }
  }
}

async function loadPatient() {
  try {
    const res = await api.get('/api/patient/me');
    state.patient = res.patient || null;
  } catch {
    state.patient = null;
  }
  paintAccount();
  if (state.patient) {
    await loadAppointments();
    loadFamily();
    loadAttachments();
    prefillBooking();
  }
  return state.patient;
}

function prefillBooking() {
  if (!state.patient) return;
  const first = $('#firstName');
  const mobile = $('#mobile');
  const age = $('#age');
  const hint = $('#accountHint');
  if (first && !first.value) first.value = state.patient.firstName === 'بیمار' ? '' : state.patient.firstName;
  if (mobile) mobile.value = state.patient.mobile;
  if (age && !age.value && state.patient.age) age.value = state.patient.age;
  if ($('#lastName') && !$('#lastName').value) $('#lastName').value = state.patient.lastName || '';
  hint?.classList.remove('hidden');
  state.onLogin?.(state.patient);
}

export function initAccount({ onLogin } = {}) {
  state.onLogin = onLogin || null;

  $('#accMobile')?.addEventListener('input', (e) => {
    e.target.value = en(e.target.value).replace(/[^\d]/g, '');
  });
  $('#accCode')?.addEventListener('input', (e) => {
    e.target.value = en(e.target.value).replace(/[^\d]/g, '');
  });
  $('#pfAge')?.addEventListener('input', (e) => {
    e.target.value = en(e.target.value).replace(/[^\d]/g, '');
  });

  $('#requestCode')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const mobile = en($('#accMobile').value).replace(/\D/g, '');
    if (!/^09\d{9}$/.test(mobile)) {
      toast('شمارهٔ موبایل را درست وارد کنید (۱۱ رقم، با ۰۹ شروع شود).', 'warn');
      $('#accMobile').focus();
      return;
    }

    setBusy(btn, true, 'در حال ارسال…');
    try {
      const res = await api.post('/api/patient/request-code', { mobile });
      state.mobile = mobile;
      showLoginStep(2);
      $('#accCode').value = '';
      $('#accCode').focus();
      const box = $('#devCodeBox');
      if (res.devCode) {
        box.classList.remove('hidden');
        $('#devCode').textContent = res.devCode;
      } else {
        box.classList.add('hidden');
      }
      toast('کد ورود پیامک شد.', 'success');
      startTimer(res.ttl || 120);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  let timerHandle = null;
  function startTimer(seconds) {
    clearInterval(timerHandle);
    let left = seconds;
    const node = $('#codeTimer');
    const tick = () => {
      if (!node) return;
      node.textContent = left > 0 ? `اعتبار کد: ${fa(left)} ثانیه` : 'اعتبار کد تمام شد؛ دوباره درخواست کنید.';
      if (left-- <= 0) clearInterval(timerHandle);
    };
    tick();
    timerHandle = setInterval(tick, 1000);
  }

  $('#verifyCode')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const code = en($('#accCode').value).replace(/\D/g, '');
    if (code.length < 4) {
      toast('کد ورود را کامل وارد کنید.', 'warn');
      return;
    }
    setBusy(btn, true, 'در حال بررسی…');
    try {
      const res = await api.post('/api/patient/verify-code', { mobile: state.mobile, code });
      state.patient = res.patient;
      clearInterval(timerHandle);
      paintAccount();
      await loadAppointments();
      loadFamily();
      loadAttachments();
      prefillBooking();
      toast(res.isNew ? '🎉 حساب شما ساخته شد. خوش آمدید!' : '👋 خوش آمدید!', 'success');
    } catch (err) {
      toast(err.message, 'error');
      $('#accCode').focus();
    } finally {
      setBusy(btn, false);
    }
  });

  $('#resendCode')?.addEventListener('click', () => $('#requestCode').click());
  $('#changeMobile')?.addEventListener('click', () => showLoginStep(1));

  $('#logoutPatient')?.addEventListener('click', async () => {
    try {
      await api.post('/api/patient/logout');
    } catch {
      /* noop */
    }
    state.patient = null;
    state.appointments = [];
    $('#accountHint')?.classList.add('hidden');
    paintAccount();
    toast('از حساب خارج شدید.', 'success', 2500);
  });

  $('#saveProfile')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const firstName = $('#pfName').value.trim();
    const age = Number(en($('#pfAge').value));
    if (firstName.length < 2) return toast('نام را کامل وارد کنید.', 'warn');
    if (!Number.isInteger(age) || age < 1 || age > 110) return toast('سن را بین ۱ تا ۱۱۰ وارد کنید.', 'warn');

    setBusy(btn, true, 'در حال ذخیره…');
    try {
      const res = await api.patch('/api/patient/profile', { firstName, age });
      state.patient = res.patient;
      paintAccount();
      toast('پروفایل ذخیره شد.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  document.addEventListener('appointments:changed', () => loadAppointments());

  // اعضای خانواده و پیوست‌ها
  $('#familyAdd')?.addEventListener('click', addFamilyMember);
  $('#attachmentUpload')?.addEventListener('click', uploadAttachment);

  return loadPatient();
}