/** راه‌انداز پنل مدیریت: ورود، مسیریابی و پوسته */
import { api } from '../core/api.js';
import { $, $$, fa, toast, setBusy, escapeHtml } from '../core/ui.js';
import { initTheme } from '../core/theme.js';
import { renderDashboard } from './dashboard.js';
import { renderAppointments } from './appointments.js';
import { renderPatients } from './patients.js';
import { renderClosures } from './closures.js';
import { renderReviews } from './reviews.js';
import { renderSettings } from './settings.js';
import {
  renderWaitlist,
  renderReports,
  renderAudit,
  renderStaff,
  renderBackups,
  renderGallery,
  startLiveNotifications,
  stopLiveNotifications,
} from './extras.js';
import { openBookingModal, todayISO, longLabel, loadSettings } from './shared.js';

const VIEWS = {
  dashboard: { title: 'داشبورد', render: renderDashboard },
  appointments: { title: 'نوبت‌ها', render: renderAppointments },
  waitlist: { title: 'لیست انتظار', render: renderWaitlist },
  patients: { title: 'بیماران', render: renderPatients },
  reviews: { title: 'نظرات بیماران', render: renderReviews },
  reports: { title: 'گزارش‌ها', render: renderReports },
  gallery: { title: 'گالری مطب', render: renderGallery },
  closures: { title: 'تعطیلات و مرخصی', render: renderClosures },
  staff: { title: 'کاربران پنل', render: renderStaff },
  audit: { title: 'لاگ فعالیت', render: renderAudit },
  backups: { title: 'پشتیبان‌گیری', render: renderBackups },
  settings: { title: 'تنظیمات مطب', render: renderSettings },
};

let renderToken = 0;
let authenticated = false;
let mustChangePassword = false;

/* ─── مسیر ────────────────────────────────────────────────────────────── */
function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const name = VIEWS[path] ? path : 'dashboard';
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  return { name, query };
}

/* ─── ورود / خروج ─────────────────────────────────────────────────────── */
function showLogin() {
  authenticated = false;
  $('#loginScreen').classList.remove('hidden');
  $('#adminApp').classList.add('hidden');
  setTimeout(() => $('#password')?.focus(), 60);
}

function showApp() {
  authenticated = true;
  $('#loginScreen').classList.add('hidden');
  $('#adminApp').classList.remove('hidden');
  $('#sidebarMeta').textContent = `امروز: ${longLabel(todayISO())}`;
  document
    .querySelector('[data-view="settings"]')
    ?.classList.toggle('needs-attention', mustChangePassword);
  refreshReviewBadge();
  renderCurrent();
  // اعلان زندهٔ نوبت تازه: نشان + صدا (بدون نیاز به تازه‌سازی صفحه)
  startLiveNotifications({
    onEvent: (payload) => {
      if (!payload || payload.test === false) return;
      toast(`🔔 نوبت تازه: ${payload.patient || 'بیمار'} — ${payload.jalali || ''} ساعت ${payload.time || ''}`, 'success', 9000);
      playChime();
      refreshReviewBadge();
      if (location.hash.includes('dashboard') || location.hash.includes('appointments')) renderCurrent();
    },
  });
}

/** صدای ملایم اعلان (بدون فایل صوتی، با WebAudio) */
function playChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.05;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.frequency.setValueAtTime(1180, ctx.currentTime + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    osc.stop(ctx.currentTime + 0.36);
    setTimeout(() => ctx.close?.(), 600);
  } catch {
    /* صدا اختیاری است */
  }
}

/** تعداد نظرات در انتظار تأیید را روی منو نشان می‌دهد */
async function refreshReviewBadge() {
  const badge = $('#reviewBadge');
  if (!badge) return;
  try {
    const res = await api.get('/api/admin/reviews?status=pending&limit=1');
    const count = res.counts?.pending || 0;
    badge.textContent = fa(count);
    badge.classList.toggle('hidden', !count);
  } catch {
    badge.classList.add('hidden');
  }
}

async function doLogin(event) {
  event.preventDefault();
  const btn = $('#loginBtn');
  const error = $('#loginError');
  const password = $('#password').value;
  error.textContent = '';

  if (!password) {
    error.textContent = 'رمز عبور را وارد کنید.';
    return;
  }

  setBusy(btn, true, 'در حال ورود…');
  try {
    const res = await api.post('/api/admin/login', { password });
    $('#password').value = '';
    mustChangePassword = Boolean(res.mustChangePassword);
    showApp();
    if (mustChangePassword) {
      toast('رمز پیش‌فرض است؛ لطفاً از بخش «تنظیمات مطب» رمز عبور را تغییر دهید.', 'warn', 8000);
    }
  } catch (err) {
    error.textContent = err.message;
    error.style.display = 'block';
  } finally {
    setBusy(btn, false);
  }
}

async function doLogout() {
  try {
    await api.post('/api/admin/logout');
  } catch {
    /* noop */
  }
  stopLiveNotifications();
  location.hash = '';
  showLogin();
  toast('از پنل خارج شدید.', 'success', 2500);
}

/* ─── رندر نما ────────────────────────────────────────────────────────── */
async function renderCurrent() {
  if (!authenticated) return;
  const { name, query } = parseHash();
  const view = VIEWS[name];
  const token = ++renderToken;

  $$('#sidebarNav .nav-item').forEach((item) => {
    item.classList.toggle('is-active', item.dataset.view === name);
  });

  $('#viewTitle').textContent = view.title;
  $('#topbarSub').textContent = '';
  $('#sidebar').classList.remove('is-open');

  const host = $('#viewHost');

  const ctx = {
    query,
    setSub: (text) => {
      if (token === renderToken) $('#topbarSub').textContent = text || '';
    },
  };

  try {
    await view.render(host, ctx);
  } catch (err) {
    if (err.status === 401) {
      showLogin();
      toast('نشست شما منقضی شده است؛ دوباره وارد شوید.', 'warn');
      return;
    }
    if (token === renderToken) {
      host.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`;
      toast(err.message, 'error');
    }
  }
}

/* ─── راه‌اندازی ──────────────────────────────────────────────────────── */
async function boot() {
  initTheme();
  $('#loginForm').addEventListener('submit', doLogin);
  $('#logoutBtn').addEventListener('click', doLogout);
  $('#newApptBtn').addEventListener('click', () =>
    openBookingModal({
      onSaved: () => renderCurrent(),
    })
  );
  $('#refreshBtn').addEventListener('click', () => renderCurrent());

  $('#drawerToggle').addEventListener('click', () => {
    $('#sidebar').classList.toggle('is-open');
  });

  $$('#sidebarNav .nav-item').forEach((item) => {
    item.addEventListener('click', () => {
      location.hash = `#/${item.dataset.view}`;
    });
  });

  window.addEventListener('hashchange', () => renderCurrent());

  document.addEventListener('click', (event) => {
    const sidebar = $('#sidebar');
    if (
      sidebar.classList.contains('is-open') &&
      !sidebar.contains(event.target) &&
      !event.target.closest('#drawerToggle')
    ) {
      sidebar.classList.remove('is-open');
    }
  });

  try {
    const session = await api.get('/api/admin/session');
    if (session.authenticated) {
      mustChangePassword = Boolean(session.mustChangePassword);
      showApp();
      loadSettings().catch(() => {});
      if (mustChangePassword) {
        toast('رمز پیش‌فرض است؛ لطفاً از بخش «تنظیمات مطب» رمز عبور را تغییر دهید.', 'warn', 8000);
      }
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
}

boot();