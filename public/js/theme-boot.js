/**
 * اعمال تم قبل از رندر (اسکریپت کلاسیک، بدون ماژول)
 * تا صفحه با تم اشتباه «پرش» نکند.
 */
(function () {
  try {
    var saved = localStorage.getItem('clinic-theme');
    var theme =
      saved === 'light' || saved === 'dark'
        ? saved
        : window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
          ? 'light'
          : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
})();