/**
 * اسکریپت کوچک تم: پیش از رسم صفحه، data-theme را ست می‌کند تا
 * پرش رنگ (FOUC) رخ ندهد. تم پیش‌فرض «روشن» (پالت ۱: کرم گرم، سبز یشمی،
 * مرجانی) است و اگر کاربر تم تاریک را انتخاب کرده باشد همان بازیابی می‌شود.
 */
(function () {
  var theme = 'light';
  try {
    var saved = localStorage.getItem('clinic-theme');
    theme = saved === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0d221e' : '#f7f4ec');
  } catch (e) {
    try {
      document.documentElement.setAttribute('data-theme', 'light');
    } catch (e2) {
      /* noop */
    }
  }
})();
