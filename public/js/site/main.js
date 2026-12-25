/** صفحهٔ بیماران: اطلاعات مطب، تقویم، رزرو نوبت و پیگیری */
import { api, query } from '../core/api.js';
import {
  $,
  $$,
  el,
  fa,
  en,
  icon,
  toast,
  statusBadge,
  setBusy,
  copyText,
  confirmDialog,
  initReveal,
  escapeHtml,
} from '../core/ui.js';
import { createCalendar, isoFromJalali } from '../core/calendar.js';
import { initTheme } from '../core/theme.js';
import { initFx, confetti, popIn, countUp } from '../core/fx.js';
import { initAccount, currentPatient } from './account.js';
import { initReviews } from './reviews.js';
import {
  toJalali,
  addDaysISO,
  formatJalaliLong,
  jalaliMonthLength,
  WEEKDAYS,
} from '/js/lib/jalali.js';

/* ─── وضعیت صفحه ──────────────────────────────────────────────────────── */
const state = {
  clinic: null,
  schedule: null,
  booking: null,
  visitTypes: [],
  visitTypeKey: null,
  today: null,
  maxDate: null,
  selectedDate: null,
  day: null,
  selectedSlot: null,
  step: 1,
  calendar: null,
  monthCache: new Map(),
  tracked: null,
};

const SERVICE_ICONS = {
  nose: 'wind',
  sinus: 'waves',
  ear: 'radio',
  hearing: 'activity',
  throat: 'droplet',
  voice: 'mic',
  allergy: 'shield',
  snore: 'moon',
};

const pad = (n) => String(n).padStart(2, '0');

function scrollBehavior() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

function scrollIntoView(node, block = 'center') {
  node?.scrollIntoView({ behavior: scrollBehavior(), block });
}

function isoToJalali(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return toJalali(y, m, d);
}

function dayText(iso) {
  const wd = WEEKDAYS[(new Date(`${iso}T00:00:00Z`).getUTCDay() + 1) % 7];
  return `${wd} ${formatJalaliLong(iso)}`;
}

/** خواندن امن فرم حتی وقتی عنصری در صفحه نباشد */
function collectFormSafe() {
  const val = (id) => {
    const node = $(id);
    return node ? node.value : '';
  };
  return {
    firstName: val('#firstName').trim(),
    lastName: val('#lastName').trim(),
    mobile: en(val('#mobile')).replace(/\s|-/g, ''),
    age: Number(en(val('#age'))) || null,
    complaint: val('#complaint').trim(),
  };
}

/** لینک‌های مسیریابی (نشان، بلد، گوگل‌مپ) از روی آدرس مطب */
function applyMapLinks(clinic) {
  if (!clinic) return;

  const query = [clinic.address, clinic.city].filter(Boolean).join('، ').trim();
  const encodedQuery = encodeURIComponent(query);
  const hasCoords = Number.isFinite(Number(clinic.latitude)) && Number.isFinite(Number(clinic.longitude));
  const coords = hasCoords ? `${Number(clinic.latitude)},${Number(clinic.longitude)}` : '';
  const destination = hasCoords ? encodeURIComponent(coords) : encodedQuery;

  // دکمه‌های مسیریابی — روی موبایل اپلیکیشن مربوطه باز می‌شود
  const links = {
    '#routeGoogle': `https://www.google.com/maps/dir/?api=1&destination=${destination}&travelmode=driving`,
    '#routeWaze': hasCoords
      ? `https://waze.com/ul?ll=${encodeURIComponent(coords)}&navigate=yes`
      : `https://waze.com/ul?q=${encodedQuery}&navigate=yes`,
    '#routeNeshan': `https://neshan.org/maps/search/${encodedQuery}`,
    '#routeBalad': `https://balad.ir/search?query=${encodedQuery}`,
  };
  for (const [selector, href] of Object.entries(links)) {
    const node = $(selector);
    if (node) node.href = href;
  }

  const coordNode = $('#mapCoords');
  if (coordNode) coordNode.textContent = hasCoords ? coords : 'مختصات ثبت نشده';

  // نقشهٔ واقعی گوگل داخل صفحه (بدون کلید API) — فقط وقتی به دید کاربر نزدیک شد بارگذاری می‌شود
  const frame = $('#mapEmbed');
  if (!frame || frame.dataset.loaded === '1') return;
  frame.dataset.loaded = '1';

  const offline = $('#mapOffline');
  let settled = false;

  const markLoaded = () => {
    settled = true;
    frame.classList.add('is-loaded');
    offline?.classList.add('hidden');
  };
  const markOffline = () => {
    if (settled) return;
    settled = true;
    frame.classList.remove('is-loaded');
    offline?.classList.remove('hidden');
  };

  frame.addEventListener('load', markLoaded);
  frame.addEventListener('error', markOffline);

  let started = false;
  const startLoad = () => {
    if (started) return;
    started = true;
    frame.src = `https://www.google.com/maps?q=${destination}&z=17&hl=fa&output=embed`;
    // اگر در ۸ ثانیه پاسخ نداد، نقشهٔ شماتیک و دکمه‌های مسیریابی جایگزین می‌شوند
    setTimeout(markOffline, 8000);
  };

  const target = $('#mapFrame') || frame;
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          io.disconnect();
          startLoad();
        }
      },
      { rootMargin: '350px 0px' }
    );
    io.observe(target);
  } else {
    startLoad();
  }
}

function currentType() {
  return state.visitTypes.find((t) => t.key === state.visitTypeKey) || state.visitTypes[0] || null;
}

/* ─── پر کردن اطلاعات مطب ─────────────────────────────────────────────── */
function workDaysLabel(workDays = []) {
  const set = new Set(workDays);
  const standard = [0, 1, 2, 3, 4, 5];
  if (standard.every((d) => set.has(d)) && set.size === 6) return 'شنبه تا پنجشنبه';
  return workDays
    .slice()
    .sort((a, b) => a - b)
    .map((d) => WEEKDAYS[d])
    .join('، ');
}

function hoursLabel(schedule) {
  const f = (m) => fa(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  return `${f(schedule.startMinute)} تا ${f(schedule.endMinute)}`;
}

function fillClinic(payload) {
  const { clinic, schedule, booking, visitTypes, services, now, tomorrow } = payload;
  state.clinic = clinic;
  state.schedule = schedule;
  state.booking = booking;
  state.visitTypes = visitTypes || [];
  state.reviewSettings = payload.reviews || {};
  state.now = now;
  state.today = now.iso;
  state.maxDate = addDaysISO(now.iso, booking.maxAdvanceDays || 45);
  state.tomorrow = tomorrow;

  const hours = hoursLabel(schedule);
  const days = workDaysLabel(schedule.workDays);

  document.title = `${clinic.doctorName} | ${clinic.specialty} — ${clinic.city}`;
  $('#brandName').textContent = clinic.doctorName;
  $('#brandRole').textContent = clinic.specialty;
  $('#doctorName').textContent = clinic.doctorName;
  $('#doctorSpecialty').textContent = clinic.specialty;
  $('#doctorTagline').textContent = clinic.tagline;
  $('#addressChip').textContent = clinic.address;
  $('#hoursChip').textContent = `${days}، ${hours}`;
  $('#factHours').textContent = `${hours} — ${days}`;
  $('#factAddress').textContent = clinic.address;
  $('#aboutText').textContent = clinic.about;
  $('#panelHours').textContent = hours;
  $('#panelDays').textContent = days;
  $('#panelSlot').textContent = `${fa(schedule.slotMinutes)} دقیقه`;
  $('#panelAddress').textContent = clinic.address;
  $('#panelPhone').textContent = clinic.phone || '—';
  $('#footerName').textContent = clinic.doctorName;
  // بخش نقشه
  const mapAddress = $('#mapAddress');
  if (mapAddress) {
    $('#mapAddress').textContent = clinic.address;
    $('#mapHours').textContent = hours;
    $('#mapDays').textContent = days;
    $('#mapPhone').textContent = clinic.phone || '—';
  }
  applyMapLinks(clinic);
  setupContactFab(clinic);
  $('#footerAddress').textContent = clinic.address;
  $('#footerHours').textContent = `${days}، ${hours}`;
  $('#footerAbout').textContent = `${clinic.specialty} — ${clinic.city}`;
  $('#year').textContent = fa(now.jalali.jy);

  if (clinic.phone) {
    const li = $('#footerPhone');
    li.classList.remove('hidden');
    li.textContent = `تلفن: ${fa(clinic.phone)}`;
  }

  if (booking.requireNationalCode === false) {
    const label = $('#nationalCode')?.closest('.field')?.querySelector('label');
    if (label) label.innerHTML = 'کد ملی <span class="text-xs muted">(اختیاری)</span>';
  }

  const credList = $('#credList');
  credList.innerHTML = '';
  for (const item of clinic.credentials || []) {
    credList.append(
      el('li', {
        class: 'cred',
        html: `${icon('check-circle')}<span>${escapeHtml(item)}</span>`,
      })
    );
  }

  // بخش بیمه‌های مورد قبول
  const insuranceSection = $('#insurance');
  const strip = $('#insuranceStrip');
  const plans = (clinic.insurance || []).filter(Boolean);
  if (insuranceSection && strip) {
    strip.innerHTML = '';
    for (const plan of plans) {
      strip.append(
        el('span', {
          class: 'ins-chip reveal',
          html: `${icon('shield')}<span>${escapeHtml(plan)}</span>`,
        })
      );
    }
    insuranceSection.classList.toggle('hidden', plans.length === 0);
  }

  // تماس فوری روی کارت علائم هشدار و دکمهٔ تماس نوار موبایل
  const tel = String(clinic.phone || '').replace(/[^\d+]/g, '');
  const urgentCall = $('#urgentCall');
  if (urgentCall && tel) {
    urgentCall.href = `tel:${tel}`;
    urgentCall.setAttribute('aria-label', `تماس فوری با مطب ${clinic.phone}`);
  }
  const mobileCall = $('#mobileCall');
  if (mobileCall && tel) {
    mobileCall.href = `tel:${tel}`;
    mobileCall.setAttribute('aria-label', `تماس تلفنی با مطب ${clinic.phone}`);
  }

  const grid = $('#servicesGrid');
  grid.innerHTML = '';
  const servicePageByKey = new Map((payload.servicePages || []).map((p) => [p.key, p]));
  state.servicePages = payload.servicePages || [];
  for (const svc of services || []) {
    const iconName = SERVICE_ICONS[svc.key] || 'stethoscope';
    const page = servicePageByKey.get(svc.key);
    const inner = `
          <span class="service-icon">${icon(iconName)}</span>
          <h3>${escapeHtml(svc.title)}</h3>
          <p>${escapeHtml(svc.description)}</p>
          ${page ? `<span class="service-more">توضیح کامل ${icon('arrow-left', 'icon icon-sm')}</span>` : ''}`;
    // اگر صفحهٔ محتوایی برای این خدمت هست، کارت به آن لینک می‌شود (لینک‌سازی داخلی سئو)
    grid.append(
      page
        ? el('a', { class: 'service reveal', href: page.path, html: inner })
        : el('article', { class: 'service reveal', html: inner })
    );
  }

  renderVisitTypes();
  loadHeroDays();
  loadHeroStats();
  initReveal();
}

/* ─── آمار زندهٔ نوار هیرو ────────────────────────────────────────────── */
async function loadHeroStats() {
  const number = (id, value, options) => {
    const node = document.getElementById(id);
    if (node) countUp(node, value, options);
  };

  // این دو مقدار از تنظیمات مطب می‌آید و درخواست تازه‌ای لازم ندارد
  number('statSlot', state.schedule?.slotMinutes || 20);
  number('statDays', (state.schedule?.workDays || []).length);

  try {
    const [availability, reviews] = await Promise.all([
      api.get(`/api/availability${query({ from: state.today, to: addDaysISO(state.today, 7) })}`),
      api.get('/api/reviews?limit=1'),
    ]);

    const free = (availability.days || []).reduce((sum, d) => sum + (d.open ? d.counts?.free || 0 : 0), 0);
    number('statFreeSlots', free);

    const average = Number(reviews.stats?.average) || 0;
    number('statRating', average, { decimals: 1 });

    const countNode = document.getElementById('statRatingCount');
    if (countNode) {
      const count = Number(reviews.stats?.count) || 0;
      countNode.textContent = count ? `از ${fa(count)} نظر` : 'بدون نظر';
    }
  } catch {
    /* آمار هیرو اختیاری است؛ صفحه بدون آن هم کامل کار می‌کند */
  }
}

function renderVisitTypes() {
  const host = $('#visitTypes');
  host.innerHTML = '';
  if (!state.visitTypeKey) state.visitTypeKey = state.visitTypes[0]?.key || null;

  for (const type of state.visitTypes) {
    const btn = el('button', {
      type: 'button',
      class: `visit-type${type.key === state.visitTypeKey ? ' is-selected' : ''}`,
      html: `
        <span class="visit-type-radio"></span>
        <span class="visit-type-body">
          <b>${escapeHtml(type.label)}</b>
          <span>${escapeHtml(type.description || '')}</span>
        </span>`,
    });
    btn.addEventListener('click', () => {
      state.visitTypeKey = type.key;
      $$('.visit-type', host).forEach((b) => b.classList.remove('is-selected'));
      btn.classList.add('is-selected');
      updateSummary();
      renderSlots();
    });
    host.append(btn);
  }
}

/* ─── نوبت‌های آزاد پیش رو ────────────────────────────────────────────── */
async function loadHeroDays() {
  const host = $('#nextDays');
  try {
    const res = await api.get(`/api/availability${query({ from: state.today, to: addDaysISO(state.today, 21) })}`);
    const days = res.days
      .filter((d) => d.open && !d.isPast && d.counts.free > 0)
      .slice(0, 3);

    if (!days.length) {
      host.innerHTML = `<div class="empty" style="padding:18px 0">در حال حاضر نوبت آزادی ثبت نشده است.<br/><span class="text-xs">لطفاً تلفنی هماهنگ کنید.</span></div>`;
      return;
    }

    host.innerHTML = '';
    for (const day of days) {
      const btn = el('button', {
        type: 'button',
        class: 'next-day',
        html: `
          <span class="next-day-main">
            <span class="next-day-date">${escapeHtml(day.label)}</span>
            <span class="next-day-sub">${fa(day.counts.free)} نوبت آزاد</span>
          </span>
          <span class="next-day-count">
            <b>${fa(day.counts.free)}</b>
            <span>ظرفیت</span>
          </span>`,
      });
      btn.addEventListener('click', () => {
        selectDate(day.date, { scroll: true });
      });
      host.append(btn);
    }
  } catch {
    host.innerHTML = `<div class="empty" style="padding:18px 0">دریافت نوبت‌ها ناموفق بود.</div>`;
  }
}

/* ─── تقویم و اسلات‌ها ────────────────────────────────────────────────── */
function setupCalendar() {
  const j = state.now?.jalali || isoToJalali(state.today);
  state.calendar = createCalendar($('#calendarHost'), {
    jy: j.jy,
    jm: j.jm,
    today: state.today,
    min: state.today,
    max: state.maxDate,
    onSelect: (iso) => loadDay(iso),
    onMonthChange: ({ jy, jm }) => loadMonth(jy, jm),
  });
  loadMonth(j.jy, j.jm);
}

let dayRequestVersion = 0;
let monthRequestVersion = 0;
let dayLoad = null;
const monthLoads = new Map();

async function loadMonth(jy, jm) {
  const key = `${jy}-${jm}`;
  if (monthLoads.has(key)) return monthLoads.get(key);
  const requestVersion = ++monthRequestVersion;

  const first = isoFromJalali(jy, jm, 1);
  const last = isoFromJalali(jy, jm, jalaliMonthLength(jy, jm));
  const from = first < state.today ? state.today : first;
  const to = last > state.maxDate ? state.maxDate : last;

  const promise = (async () => {
    const map = new Map();
    try {
      if (from <= to) {
        const res = await api.get(`/api/availability${query({ from, to })}`);
        if (requestVersion !== monthRequestVersion) return;
        for (const day of res.days) map.set(day.date, day);
      }
    } catch {
      if (requestVersion !== monthRequestVersion) return;
      toast('دریافت تقویم نوبت‌ها ناموفق بود.', 'error');
    }
    if (requestVersion !== monthRequestVersion) return;
    if (state.calendar.getState().jy === jy && state.calendar.getState().jm === jm) {
      state.calendar.setData(map);
    }
    if (state.selectedDate && state.day?.date === state.selectedDate && map.has(state.selectedDate)) {
      applyDay(map.get(state.selectedDate));
    }
  })().finally(() => {
    if (monthLoads.get(key) === promise) monthLoads.delete(key);
  });
  monthLoads.set(key, promise);
  return promise;
}

async function loadDay(iso) {
  state.selectedDate = iso;
  if (dayLoad?.iso === iso) return dayLoad.promise;
  const requestVersion = ++dayRequestVersion;

  // اسلات روز قبلی تا رسیدن پاسخ روز تازه قابل انتخاب نیست.
  state.day = null;
  state.selectedSlot = null;
  renderSlots();
  updateSummary();
  $('#slotTitle').textContent = 'در حال بارگذاری…';
  const promise = (async () => {
    try {
      const res = await api.get(`/api/availability${query({ date: iso })}`);
      if (requestVersion !== dayRequestVersion || state.selectedDate !== iso) return;
      applyDay(res.day);
    } catch (err) {
      if (requestVersion !== dayRequestVersion || state.selectedDate !== iso) return;
      toast(err.message, 'error');
    } finally {
      if (requestVersion === dayRequestVersion && state.selectedDate === iso) {
        $('#slotTitle').textContent = 'ساعت‌های آزاد';
        if (dayLoad?.promise === promise) dayLoad = null;
      }
    }
  })();
  dayLoad = { iso, promise };
  return promise;
}

function applyDay(day) {
  state.day = day;
  state.selectedSlot = null;
  renderSlots();
  updateSummary();
}

function selectDate(iso, { scroll = false } = {}) {
  const j = isoToJalali(iso);
  if (state.calendar && (state.calendar.getState().jy !== j.jy || state.calendar.getState().jm !== j.jm)) {
    state.calendar.goToMonth(j.jy, j.jm);
  }
  state.calendar?.setSelected(iso);
  loadDay(iso);
  if (scroll) {
    scrollIntoView($('#bookingCard'), 'start');
  }
}

function canFit(slots, index, needed) {
  for (let k = 0; k < needed; k += 1) {
    const s = slots[index + k];
    if (!s || s.status !== 'free') return false;
  }
  return true;
}

function renderSlots() {
  const host = $('#slotsHost');
  const meta = $('#slotMeta');
  const day = state.day;
  const type = currentType();
  const needed = type?.slots || 1;
  host.innerHTML = '';
  meta.textContent = '';

  if (!day) {
    host.innerHTML = `<div class="empty">${icon('calendar')}ابتدا یک روز را از تقویم انتخاب کنید.</div>`;
    return;
  }

  if (!day.open) {
    meta.textContent = '';
    $('#waitlistBtn')?.classList.add('hidden');
    host.innerHTML = `
      <div class="empty">
        ${icon('alert')}
        <div class="empty-title">این روز تعطیل است</div>
        <div class="text-xs">${escapeHtml(day.closedReason || 'مطب در این روز باز نیست')}</div>
      </div>`;
    return;
  }

  const usable = day.slots.filter((_, i) => canFit(day.slots, i, needed));
  const waitlistBtn = $('#waitlistBtn');
  if (waitlistBtn) waitlistBtn.classList.toggle('hidden', usable.length > 0);

  if (!usable.length) {
    host.innerHTML = `
      <div class="empty">
        ${icon('clock')}
        <div class="empty-title">نوبت آزادی برای این روز نیست</div>
        <div class="text-xs">${day.counts.booked > 0 ? 'همهٔ ساعت‌ها تکمیل شده‌اند.' : 'ساعت‌های این روز گذشته است.'}</div>
      </div>`;
    return;
  }

  meta.textContent = `${fa(usable.length)} ساعت آزاد از ${fa(day.slots.length)}`;
  if (needed > 1) meta.textContent += ` — هر ویزیت ${fa(needed * state.schedule.slotMinutes)} دقیقه`;
  if (waitlistBtn) waitlistBtn.classList.add('hidden');

  const grid = el('div', { class: 'slot-grid' });
  day.slots.forEach((slot, i) => {
    const fits = canFit(day.slots, i, needed);
    const btn = el('button', {
      type: 'button',
      class: 'slot',
      title: fits ? fa(slot.time) : slot.status === 'booked' ? 'رزرو شده' : slot.status === 'past' ? 'گذشته' : slot.reason || 'غیرفعال',
      html: `${fa(slot.time)}${needed > 1 ? '<span class="slot-tag">شروع</span>' : ''}`,
    });
    btn.disabled = !fits;
    if (!fits) {
      grid.append(btn);
      return;
    }
    if (state.selectedSlot && state.selectedSlot.start === slot.start) btn.classList.add('is-selected');

    btn.addEventListener('click', () => {
      state.selectedSlot = { start: slot.start, time: slot.time, end: slot.end };
      $$('.slot', grid).forEach((b) => b.classList.remove('is-selected'));
      btn.classList.add('is-selected');
      updateSummary();
    });
    grid.append(btn);
  });

  host.append(grid);
}

function updateSummary() {
  const type = currentType();
  const day = state.day;
  const slot = state.selectedSlot;
  const values = state.patientValues || collectFormSafe();

  const nameNode = $('#pSumName');
  if (nameNode) {
    nameNode.textContent = `${values.firstName || ''} ${values.lastName || ''}`.trim() || '—';
    $('#pSumMobile').textContent = values.mobile ? fa(values.mobile) : '—';
    $('#pSumAge').textContent = values.age ? `${fa(values.age)} ساله` : '—';
    $('#pSumType').textContent = type ? type.label : '—';
  }

  $('#sumDay').textContent = day ? day.label : '—';
  $('#sumTime').textContent = slot ? `${fa(slot.time)} تا ${fa(slot.end ? `${Math.floor(slot.end / 60)}:${pad(slot.end % 60)}` : '')}` : '—';
  $('#sumDuration').textContent = type ? `${fa((type.slots || 1) * state.schedule.slotMinutes)} دقیقه` : '—';

  const canBook = Boolean(day && day.open && slot && type);
  const submit = $('#submitBooking');
  if (submit) submit.disabled = !canBook;
}

/* ─── مراحل ───────────────────────────────────────────────────────────── */
function goStep(step) {
  state.step = step;
  $$('.step').forEach((s) => {
    const n = Number(s.dataset.step);
    s.classList.toggle('is-active', n === step);
    s.classList.toggle('is-done', n < step);
    if (n === step) s.setAttribute('aria-current', 'step');
    else s.removeAttribute('aria-current');
  });
  $('#panel1').classList.toggle('hidden', step !== 1);
  $('#panel2').classList.toggle('hidden', step !== 2);
  $('#panel3').classList.toggle('hidden', step !== 3);
  const panel = $(`#panel${step}`);
  if (panel) {
    panel.tabIndex = -1;
    panel.focus({ preventScroll: true });
  }
  if (step === 1) updateSummary();
}

/* ─── اعتبارسنجی فرم ──────────────────────────────────────────────────── */
const NAME_RE = /^[\u0600-\u06FF\u200cA-Za-z][\u0600-\u06FF\u200cA-Za-z\s'.-]*$/;

function validName(v) {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  return s.length >= 2 && s.length <= 40 && NAME_RE.test(s);
}

function validMobile(v) {
  return /^09\d{9}$/.test(en(String(v || '')).replace(/[\s-]/g, ''));
}

function validNationalCode(v) {
  const c = en(String(v || '')).replace(/\D/g, '');
  if (!/^\d{10}$/.test(c) || /^(\d)\1{9}$/.test(c)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i += 1) sum += Number(c[i]) * (10 - i);
  const r = sum % 11;
  const check = Number(c[9]);
  return r < 2 ? check === r : check === 11 - r;
}

function fieldWrap(name) {
  const node = document.querySelector(`[data-error="${name}"]`);
  return node ? node.closest('.field') : null;
}

function setFieldError(name, message) {
  const wrap = fieldWrap(name);
  if (!wrap) return;
  wrap.classList.add('has-error');
  const msg = wrap.querySelector(`[data-error="${name}"]`);
  if (!msg) return;
  msg.id ||= `error-${name}`;
  msg.textContent = message;
  const input = wrap.querySelector('input, select, textarea, [role="radiogroup"]');
  if (!input) return;
  input.setAttribute('aria-invalid', 'true');
  const ids = new Set((input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  ids.add(msg.id);
  input.setAttribute('aria-describedby', [...ids].join(' '));
}

function clearErrors(root = document) {
  $$('.field', root).forEach((wrap) => {
    wrap.classList.remove('has-error');
    const input = wrap.querySelector('input, select, textarea, [role="radiogroup"]');
    input?.removeAttribute('aria-invalid');
    for (const msg of wrap.querySelectorAll('[data-error]')) {
      msg.textContent = '';
    }
  });
}

function clearFormError(node) {
  if (!node) return;
  node.textContent = '';
  node.classList.add('hidden');
}

function showFormError(node, message) {
  if (!node) return;
  node.textContent = message;
  node.classList.remove('hidden');
}

function clearBookingError() {
  clearFormError($('#bookingError'));
  $('#submitBooking')?.removeAttribute('aria-describedby');
  $('#slotsHost')?.removeAttribute('aria-describedby');
}

function showBookingError(message, control = $('#submitBooking')) {
  const error = $('#bookingError');
  if (!error) return;
  if (control) control.setAttribute('aria-describedby', error.id);
  showFormError(error, message);
}

function focusFieldError(name) {
  const wrap = fieldWrap(name);
  const input = wrap?.querySelector('input, select, textarea, [role="radiogroup"]');
  if (!input) return;
  input.focus({ preventScroll: true });
  scrollIntoView(wrap);
}

function collectForm() {
  const forSelf = $('#forSelf').checked;
  const ageRaw = en($('#age').value).trim();
  return {
    firstName: $('#firstName').value.trim(),
    lastName: $('#lastName').value.trim(),
    mobile: en($('#mobile').value).replace(/\s|-/g, ''),
    age: ageRaw === '' ? null : Number(ageRaw),
    nationalCode: en($('#nationalCode').value).replace(/\D/g, ''),
    complaint: $('#complaint').value.trim(),
    forSelf,
    bookerName: forSelf ? '' : $('#bookerName').value.trim(),
    bookerMobile: forSelf ? '' : en($('#bookerMobile').value).replace(/\s|-/g, ''),
    visitType: state.visitTypeKey,
    date: state.selectedDate,
    startMinute: state.selectedSlot?.start,
    website: $('#website')?.value || '',
  };
}

function validateForm(values) {
  const errors = {};
  if (!validName(values.firstName)) errors.firstName = 'نام را کامل و فارسی وارد کنید.';
  if (values.lastName && !validName(values.lastName)) errors.lastName = 'نام خانوادگی معتبر نیست.';
  if (!validMobile(values.mobile)) errors.mobile = 'شماره موبایل باید ۱۱ رقم و با ۰۹ شروع شود.';

  const ageOk = Number.isInteger(values.age) && values.age >= 1 && values.age <= 110;
  const ageRequired = state.booking?.requireAge !== false;
  if (ageRequired && !ageOk) errors.age = 'سن را بین ۱ تا ۱۱۰ وارد کنید.';
  else if (!ageRequired && values.age !== null && !ageOk) errors.age = 'سن وارد شده معتبر نیست.';

  const complaintRequired = state.booking?.requireComplaint !== false;
  if (complaintRequired && String(values.complaint || '').trim().length < 3) {
    errors.complaint = 'مشکل را کوتاه بنویسید (حداقل ۳ حرف).';
  }

  const nc = String(values.nationalCode || '').trim();
  const ncRequired = state.booking?.requireNationalCode !== false;
  if (ncRequired && !nc) errors.nationalCode = 'کد ملی را وارد کنید.';
  else if (nc && !validNationalCode(nc)) errors.nationalCode = 'کد ملی وارد شده معتبر نیست.';
  if (!values.forSelf) {
    if (!validName(values.bookerName)) errors.bookerName = 'نام رزروکننده را وارد کنید.';
    if (!validMobile(values.bookerMobile)) errors.bookerMobile = 'موبایل رزروکننده معتبر نیست.';
  }
  return errors;
}

/* ─── ثبت نوبت ────────────────────────────────────────────────────────── */
/** مرحلهٔ ۱ → ۲: اعتبارسنجی اطلاعات بیمار و نمایش خلاصه */
function goToStep2(event) {
  event.preventDefault();
  clearErrors($('#bookingForm'));
  clearBookingError();

  const values = collectForm();
  const errors = validateForm(values);
  if (Object.keys(errors).length) {
    for (const [name, message] of Object.entries(errors)) setFieldError(name, message);
    toast('لطفاً خطاهای فرم را برطرف کنید.', 'warn');
    focusFieldError(Object.keys(errors)[0]);
    return;
  }

  state.patientValues = values;
  updateSummary();
  goStep(2);
  scrollIntoView($('#calendarHost'));
}

/** مرحلهٔ ۲ → ۳: ثبت نهایی نوبت */
async function submitBooking() {
  clearErrors($('#bookingForm'));
  clearBookingError();

  const values = { ...collectForm(), date: state.selectedDate, startMinute: state.selectedSlot?.start };
  const errors = validateForm(values);
  if (Object.keys(errors).length) {
    for (const [name, message] of Object.entries(errors)) setFieldError(name, message);
    toast('اطلاعات فرم کامل نیست.', 'warn');
    goStep(1);
    focusFieldError(Object.keys(errors)[0]);
    return;
  }
  if (!state.selectedSlot) {
    showBookingError('ساعت نوبت را انتخاب کنید.', $('#slotsHost'));
    toast('ساعت نوبت را انتخاب کنید.', 'warn');
    $('#slotsHost')?.focus({ preventScroll: true });
    scrollIntoView($('#slotsHost'));
    return;
  }

  const btn = $('#submitBooking');
  setBusy(btn, true, 'در حال ثبت…');

  try {
    const res = await api.post('/api/appointments', values);
    showSuccess({ ...res.appointment, links: res.links || {}, prepNote: res.prepNote || '' }, values);
  } catch (err) {
    if (err.status === 422 && err.details) {
      for (const [name, message] of Object.entries(err.details)) setFieldError(name, message);
      toast('اطلاعات وارد شده کامل نیست.', 'warn');
      goStep(1);
      focusFieldError(Object.keys(err.details)[0]);
    } else {
      showBookingError(err.message, err.status === 409 ? $('#slotsHost') : $('#submitBooking'));
      toast(err.message, 'error', 6000);
      if (err.status !== 409) {
        $('#bookingError')?.focus({ preventScroll: true });
        scrollIntoView($('#bookingError'));
      }
    }
    if (err.status === 409) {
      await loadDay(state.selectedDate);
      goStep(2);
      $('#slotsHost')?.focus({ preventScroll: true });
      scrollIntoView($('#slotsHost'));
    }
  } finally {
    setBusy(btn, false);
  }
}

function showSuccess(appointment, values) {
  $('#successCode').textContent = appointment.trackingCode;
  $('#successName').textContent = `${values.firstName} ${values.lastName}`;
  $('#successWhen').textContent = `${appointment.jalaliLabel} — ساعت ${fa(appointment.time)}`;
  $('#successType').textContent = appointment.visitTypeLabel;
  $('#successStatus').innerHTML = statusBadge(appointment.status);
  $('#successMessage').textContent = 'کد پیگیری را ذخیره کنید؛ برای پیگیری یا لغو نوبت به آن نیاز دارید.';

  // لینک‌های آماده: فایل تقویم، تقویم گوگل و فرم پیش از ویزیت
  const links = appointment.links || {};
  const calendar = $('#addToCalendar');
  const google = $('#googleCalendar');
  const intake = $('#intakeLink');
  if (calendar) {
    calendar.href = links.calendarIcs || '#';
    calendar.classList.toggle('hidden', !links.calendarIcs);
  }
  if (google) {
    const url =
      links.googleCalendar ||
      `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
        `نوبت مطب ${state.clinic?.doctorName || ''}`
      )}&dates=${appointment.date.replace(/-/g, '')}T${String(appointment.time || '16:00').replace(':', '')}00/${
        appointment.date.replace(/-/g, '')
      }T${String(appointment.endTime || '16:20').replace(':', '')}00`;
    google.href = url;
    google.classList.remove('hidden');
  }
  if (intake) {
    intake.href = links.intake || '#';
    intake.classList.toggle('hidden', !links.intake);
  }

  const prep = $('#prepNote');
  const prepText = $('#prepNoteText');
  if (prep && prepText) {
    const note = appointment.prepNote || state.booking?.prepNote || '';
    prepText.textContent = note;
    prep.classList.toggle('hidden', !note);
  }

  goStep(3);
  loadDay(state.selectedDate);
  loadHeroDays();
  document.dispatchEvent(new CustomEvent('appointments:changed'));
  window.scrollTo({ top: $('#bookingCard').offsetTop - 80, behavior: scrollBehavior() });

  // جشن کوچک ثبت نوبت 
  confetti({ count: 46 });
  popIn($('.success-icon'));
}

function resetBooking() {
  state.selectedSlot = null;
  goStep(1);
  renderSlots();
  updateSummary();
  $('#bookingForm').reset();
  $('#forSelf').checked = true;
  $('#bookerFields').classList.add('hidden');
  state.patientValues = null;
  clearErrors($('#bookingCard'));
  clearBookingError();
  scrollIntoView($('#calendarHost'));
}

/* ─── پیگیری نوبت ─────────────────────────────────────────────────────── */
async function trackAppointment(event) {
  event.preventDefault();
  clearErrors($('#trackForm'));
  clearFormError($('#trackError'));
  const code = en($('#trackCode').value).trim().toUpperCase();
  const mobile = en($('#trackMobile').value).replace(/\s|-/g, '');
  const errors = {};
  if (!code) errors.trackCode = 'کد پیگیری را وارد کنید.';
  if (!validMobile(mobile)) errors.trackMobile = 'شماره موبایل باید ۱۱ رقم و با ۰۹ شروع شود.';
  if (Object.keys(errors).length) {
    for (const [name, message] of Object.entries(errors)) setFieldError(name, message);
    showFormError($('#trackError'), 'لطفاً خطاهای فرم پیگیری را برطرف کنید.');
    toast('لطفاً خطاهای فرم پیگیری را برطرف کنید.', 'warn');
    focusFieldError(Object.keys(errors)[0]);
    return;
  }

  const host = $('#trackResult');
  host.innerHTML = `<div class="spinner"></div>`;

  try {
    const res = await api.get(`/api/appointments/${encodeURIComponent(code)}${query({ mobile })}`);
    renderTrackResult(res.appointment, { code, mobile });
  } catch (err) {
    host.classList.remove('has-data');
    host.innerHTML = `<div class="empty">${icon('alert')}<div class="empty-title">${escapeHtml(err.message)}</div></div>`;
    showFormError($('#trackError'), err.message);
    $('#trackError')?.focus({ preventScroll: true });
    scrollIntoView($('#trackError'));
  }
}

function renderTrackResult(appt, { code, mobile }) {
  const host = $('#trackResult');
  host.classList.add('has-data');
  const canCancel = ['pending', 'confirmed'].includes(appt.status);

  host.innerHTML = `
    <div class="row-between" style="margin-bottom:14px">
      <div>
        <div class="text-xs muted">کد پیگیری</div>
        <div class="track-code-value">${escapeHtml(appt.trackingCode)}</div>
      </div>
      ${statusBadge(appt.status)}
    </div>
    <div class="summary">
      <div class="summary-row"><span>بیمار</span><b>${escapeHtml(appt.patientName)}</b></div>
      <div class="summary-row"><span>روز نوبت</span><b>${escapeHtml(appt.jalaliLabel)}</b></div>
      <div class="summary-row"><span>ساعت</span><b>${fa(appt.time)} تا ${fa(appt.endTime)}</b></div>
      <div class="summary-row"><span>نوع ویزیت</span><b>${escapeHtml(appt.visitTypeLabel)}</b></div>
    </div>
    ${
      appt.status === 'cancelled'
        ? '<p class="field-hint" style="margin-top:12px">این نوبت لغو شده است. برای نوبت جدید از بخش رزرو استفاده کنید.</p>'
        : appt.status === 'done'
          ? '<p class="field-hint" style="margin-top:12px">این نوبت انجام شده است.</p>'
          : ''
    }
    ${canCancel ? '<button class="btn btn-danger btn-block" id="cancelAppt" style="margin-top:16px">لغو این نوبت</button>' : ''}
  `;

  const cancelBtn = document.getElementById('cancelAppt');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', async () => {
      const yes = await confirmDialog({
        title: 'لغو نوبت',
        message: 'آیا از لغو این نوبت مطمئن هستید؟ این عمل قابل بازگشت نیست.',
        confirmText: 'بله، لغو کن',
      });
      if (!yes) return;
      setBusy(cancelBtn, true, 'در حال لغو…');
      try {
        const res = await api.post(`/api/appointments/${encodeURIComponent(code)}/cancel`, { mobile });
        toast('نوبت لغو شد.', 'success');
        renderTrackResult(res.appointment, { code, mobile });
        loadHeroDays();
      } catch (err) {
        toast(err.message, 'error');
        setBusy(cancelBtn, false);
      }
    });
  }
}

/* ─── زودترین نوبت آزاد ───────────────────────────────────────────────── */
async function gotoEarliestSlot() {
  const btn = $('#earliestBtn');
  setBusy(btn, true, 'در حال جست‌وجو…');
  try {
    const res = await api.get(
      `/api/availability${query({ from: state.today, to: addDaysISO(state.today, state.booking?.maxAdvanceDays || 45) })}`
    );
    const day = res.days.find((d) => d.open && !d.isPast && d.counts.free > 0);
    if (!day) {
      toast('در حال حاضر نوبت آزادی نیست. می‌توانید در لیست انتظار ثبت شوید.', 'warn', 6000);
      $('#waitlistBtn')?.classList.remove('hidden');
      return;
    }
    selectDate(day.date, { scroll: true });
    toast(`زودترین نوبت آزاد: ${day.label} `, 'success', 5000);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    setBusy(btn, false);
  }
}

/* ─── لیست انتظار ─────────────────────────────────────────────────────── */
function openWaitlist() {
  const box = $('#waitlistForm');
  if (!box) return;
  box.classList.remove('hidden');
  const values = state.patientValues || collectFormSafe();
  if ($('#wlName') && !$('#wlName').value) $('#wlName').value = `${values.firstName || ''} ${values.lastName || ''}`.trim();
  if ($('#wlMobile') && !$('#wlMobile').value) $('#wlMobile').value = values.mobile || '';
  scrollIntoView(box);
}

async function submitWaitlist(event) {
  event.preventDefault();
  const btn = $('#waitlistSubmit');
  const name = $('#wlName')?.value.trim() || '';
  const mobile = en($('#wlMobile')?.value || '').replace(/[\s-]/g, '');
  let bad = false;
  const mark = (id, message) => {
    const node = document.querySelector(`[data-error="${id}"]`);
    if (node) node.textContent = message;
    if (message) bad = true;
  };
  mark('wlName', name.length < 2 ? 'نام خود را وارد کنید.' : '');
  mark('wlMobile', !/^09\d{9}$/.test(mobile) ? 'شمارهٔ موبایل ۱۱ رقمی با ۰۹ وارد کنید.' : '');
  if (bad) return;

  setBusy(btn, true, 'در حال ثبت…');
  try {
    const res = await api.post('/api/waitlist', {
      name,
      mobile,
      date: state.selectedDate || null,
      visitType: state.visitTypeKey || '',
      note: $('#wlNote')?.value.trim() || '',
    });
    toast(res.message, 'success', 7000);
    $('#waitlistForm').classList.add('hidden');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    setBusy(btn, false);
  }
}

/* ─── گالری مطب ───────────────────────────────────────────────────────── */
async function loadGallery() {
  const block = $('#galleryBlock');
  const grid = $('#galleryGrid');
  if (!block || !grid) return;
  try {
    const res = await api.get('/api/gallery');
    const items = res.gallery || [];
    if (!items.length) return;
    grid.innerHTML = items
      .map(
        (item) => `<figure class="gallery-item">
          <img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.title || 'تصویر مطب')}" loading="lazy" />
          <figcaption>${escapeHtml(item.title || '')}</figcaption>
        </figure>`
      )
      .join('');
    block.classList.remove('hidden');
  } catch {
    /* گالری اختیاری است */
  }
}

/* ─── دکمه‌های شناور واتساپ/تماس ─────────────────────────────────────── */
function setupContactFab(clinic) {
  if (document.querySelector('.fab-contact')) return;
  const waDigits = String(clinic.whatsapp || '')
    .replace(/[^\d]/g, '')
    .replace(/^0/, '98');
  const phone = String(clinic.phone || '').replace(/[^\d+]/g, '');
  if (!waDigits && !phone) return;
  const wrap = el('div', { class: 'fab-contact', role: 'complementary', 'aria-label': 'تماس سریع' });
  if (waDigits) {
    wrap.append(
      el('a', {
        class: 'fab-btn fab-wa',
        href: `https://wa.me/${waDigits}`,
        target: '_blank',
        rel: 'noopener',
        title: 'گفت‌وگو در واتساپ',
        'aria-label': 'گفت‌وگو در واتساپ',
        html: icon('chat'),
      })
    );
  }
  if (phone) {
    wrap.append(
      el('a', {
        class: 'fab-btn fab-call',
        href: `tel:${phone}`,
        title: 'تماس تلفنی با مطب',
        'aria-label': 'تماس تلفنی با مطب',
        html: icon('phone'),
      })
    );
  }
  document.body.append(wrap);
}

/* ─── راه‌اندازی ──────────────────────────────────────────────────────── */
async function init() {
  initReveal();
  setupChrome();
  initTheme();
  initFx();

  try {
    const payload = await api.get('/api/clinic');
    fillClinic(payload);
    setupCalendar();
    initReviews(payload.reviews || {});
    loadGallery();
  } catch (err) {
    toast('دریافت اطلاعات مطب ناموفق بود. صفحه را دوباره بارگذاری کنید.', 'error');
    console.error(err);
  }

  $('#backToStep1').addEventListener('click', () => goStep(1));
  $('#bookingForm').addEventListener('submit', goToStep2);
  $('#submitBooking').addEventListener('click', submitBooking);
  $('#newBooking').addEventListener('click', resetBooking);
  $('#copyCode').addEventListener('click', () => copyText($('#successCode').textContent));
  $('#copyAddress')?.addEventListener('click', () => {
    const clinic = state.clinic;
    copyText(`${clinic?.address || ''} ${clinic?.city || ''}`.trim());
  });

  // حساب بیمار (ورود با کد پیامکی)
  initAccount({
    onLogin: (patient) => {
      if (patient?.age && $('#age') && !$('#age').value) $('#age').value = patient.age;
      prefillReviewFromAccount();
    },
  })
    .then(prefillReviewFromAccount)
    .catch(() => {});

  $('#forSelf').addEventListener('change', (e) => {
    const forSelf = e.target.checked;
    $('#bookerFields').classList.toggle('hidden', forSelf);
    $('#firstName').closest('.field').querySelector('label').innerHTML = forSelf
      ? 'نام <span class="req">*</span>'
      : 'نام بیمار <span class="req">*</span>';
    $('#lastName').closest('.field').querySelector('label').innerHTML = forSelf
      ? 'نام خانوادگی <span class="req">*</span>'
      : 'نام خانوادگی بیمار <span class="req">*</span>';
    $('#mobile').closest('.field').querySelector('label').innerHTML = forSelf
      ? 'شماره موبایل <span class="req">*</span>'
      : 'موبایل بیمار <span class="req">*</span>';
  });

  // فقط رقم در فیلدهای عددی
  for (const id of ['#mobile', '#nationalCode', '#bookerMobile', '#trackMobile']) {
    const input = $(id);
    input?.addEventListener('input', () => {
      input.value = input.value.replace(/[^\d۰-۹]/g, '');
    });
  }

  $('#trackForm').addEventListener('submit', trackAppointment);

  // نصب PWA: ثبت Service Worker برای کارکرد آفلاین و نصب روی صفحهٔ اصلی
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // زودترین نوبت آزاد و لیست انتظار
  $('#earliestBtn')?.addEventListener('click', gotoEarliestSlot);
  $('#earliestHeroBtn')?.addEventListener('click', (event) => {
    event.preventDefault();
    gotoEarliestSlot();
  });
  $('#waitlistBtn')?.addEventListener('click', openWaitlist);
  $('#waitlistCancel')?.addEventListener('click', () => $('#waitlistForm')?.classList.add('hidden'));
  $('#waitlistForm')?.addEventListener('submit', submitWaitlist);
}

/** اگر بیمار وارد حساب شده باشد، نام و موبایل فرم نظر را پر می‌کنیم */
function prefillReviewFromAccount() {
  const patient = currentPatient();
  if (!patient) return;
  const nameNode = $('#rvName');
  const mobileNode = $('#rvMobile');
  if (nameNode && !nameNode.value && patient.firstName) nameNode.value = patient.firstName;
  if (mobileNode && !mobileNode.value && patient.mobile) mobileNode.value = patient.mobile;
}

function setupChrome() {
  const nav = $('#nav');
  const onScroll = () => nav.classList.toggle('is-scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const toggle = $('#navToggle');
  const menu = $('#mobileMenu');
  if (!toggle || !menu) return;

  const setMenuOpen = (open, { restoreFocus = false } = {}) => {
    const wasOpen = menu.classList.contains('is-open');
    menu.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(menu.classList.contains('is-open')));
    if (restoreFocus && wasOpen) toggle.focus({ preventScroll: true });
  };
  toggle.addEventListener('click', () => setMenuOpen(!menu.classList.contains('is-open')));
  $$('#mobileMenu a').forEach((a) => a.addEventListener('click', () => setMenuOpen(false)));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.classList.contains('is-open')) {
      event.preventDefault();
      setMenuOpen(false, { restoreFocus: true });
    }
  });
  document.addEventListener('click', (event) => {
    if (menu.classList.contains('is-open') && !nav.contains(event.target)) setMenuOpen(false);
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth > 1120) setMenuOpen(false);
    else toggle.setAttribute('aria-expanded', String(menu.classList.contains('is-open')));
  });
  window.addEventListener('hashchange', () => setMenuOpen(false));
  setMenuOpen(menu.classList.contains('is-open') && window.innerWidth <= 1120);
}

init();
