/** مدیریت تم روشن/تاریک — ذخیره در مرورگر و احترام به تنظیم سیستم */

const KEY = 'clinic-theme';

export function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function paintChrome(theme) {
  for (const btn of document.querySelectorAll('[data-theme-toggle]')) {
    const label = theme === 'light' ? 'حالت تاریک' : 'حالت روشن';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f4f1ea' : '#0b0d10');
  document.documentElement.style.colorScheme = theme;
}

function apply(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  paintChrome(theme);
}

export function toggleTheme() {
  const next = currentTheme() === 'light' ? 'dark' : 'light';
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* حالت خصوصی مرورگر */
  }
  apply(next);
  return next;
}

export function initTheme() {
  paintChrome(currentTheme());

  document.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-theme-toggle]');
    if (!btn) return;
    event.preventDefault();
    toggleTheme();
  });

  // اگر کاربر انتخاب دستی نکرده باشد، تغییر تنظیم سیستم دنبال می‌شود
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  mq?.addEventListener?.('change', () => {
    let saved = null;
    try {
      saved = localStorage.getItem(KEY);
    } catch {
      /* noop */
    }
    if (!saved) apply(mq.matches ? 'light' : 'dark');
  });
}
