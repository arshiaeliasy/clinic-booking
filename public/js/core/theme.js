/** مدیریت تم روشن/تاریک — ذخیره در مرورگر؛ پیش‌فرض روشن (پالت ۱) */

const KEY = 'clinic-theme';

export function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function paintChrome(theme) {
  for (const btn of document.querySelectorAll('[data-theme-toggle]')) {
    const label = theme === 'light' ? 'حالت تاریک' : 'حالت روشن';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0d221e' : '#f7f4ec');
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
}
