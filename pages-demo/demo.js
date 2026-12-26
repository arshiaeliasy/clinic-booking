/**
 * شبیه‌ساز نمایشی API برای صفحهٔ استاتیک GitHub Pages.
 *
 * این فایل فقط در نسخهٔ نمایشی Pages بارگذاری می‌شود (سرور واقعی هرگز آن را سرو نمی‌کند).
 * تماس‌های GET با /api/* را با داده‌های نمایشی محلی پاسخ می‌دهد تا پوسته بدون بک‌اند رندر شود،
 * و برای درخواست‌های غیر GET (رزرو، ورود، ثبت نظر و…) پیام «نمایش استاتیک» برمی‌گرداند.
 */
(function () {
  'use strict';

  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  if (!realFetch) return;

  var base = new URL('./', document.baseURI);
  var fixturePromise = null;
  var jalaliPromise = null;

  function asset(name) {
    return new URL(name, base).href;
  }

  function getFixture() {
    if (!fixturePromise) {
      fixturePromise = realFetch(asset('demo-clinic.json')).then(function (res) {
        if (!res.ok) throw new Error('fixture load failed');
        return res.json();
      });
    }
    return fixturePromise;
  }

  function getJalali() {
    if (!jalaliPromise) jalaliPromise = import(asset('js/lib/jalali.js'));
    return jalaliPromise;
  }

  function json(data, status) {
    return new Response(JSON.stringify(data), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  function tehranNow() {
    var fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tehran',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    var parts = {};
    fmt.formatToParts(new Date()).forEach(function (part) {
      parts[part.type] = part.value;
    });
    return {
      iso: parts.year + '-' + parts.month + '-' + parts.day,
      minuteOfDay: (Number(parts.hour) % 24) * 60 + Number(parts.minute),
    };
  }

  function isISODate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
  }

  async function buildDay(j, fixture, dateISO, now) {
    var schedule = fixture.schedule || {};
    var booking = fixture.booking || {};
    var bits = dateISO.split('-').map(Number);
    var jdate = j.toJalali(bits[0], bits[1], bits[2]);
    var weekday = j.iranWeekdayOfISO(dateISO);
    var workday = (schedule.workDays || []).indexOf(weekday) !== -1;
    var step = Math.max(5, Number(schedule.slotMinutes) || 20);
    var startMin = Number(schedule.startMinute);
    var endMin = Number(schedule.endMinute);
    var isPastDate = dateISO < now.iso;
    var isToday = dateISO === now.iso;
    var notice = Number(booking.minNoticeMinutes) || 0;
    var slots = [];

    for (var m = startMin; m + step <= endMin; m += step) {
      var status = 'free';
      if (!workday) status = 'closed';
      else if (isPastDate || (isToday && m < now.minuteOfDay + notice)) status = 'past';
      slots.push({
        time: j.formatMinutes(m),
        start: m,
        end: m + step,
        available: status === 'free',
        status: status,
      });
    }

    var counts = { total: slots.length, free: 0, booked: 0, closed: 0, past: 0 };
    slots.forEach(function (slot) {
      counts[slot.status] += 1;
    });

    var maxDays = Number(booking.maxAdvanceDays) || 45;
    var daysAhead = j.diffDaysISO(now.iso, dateISO);

    return {
      date: dateISO,
      jalali: { jy: jdate.jy, jm: jdate.jm, jd: jdate.jd },
      weekday: weekday,
      weekdayLabel: j.WEEKDAYS[weekday],
      label:
        j.WEEKDAYS[weekday] +
        ' ' +
        j.toPersianDigits(jdate.jd) +
        ' ' +
        j.MONTHS[jdate.jm - 1] +
        ' ' +
        j.toPersianDigits(jdate.jy),
      open: workday,
      closedReason: workday ? null : 'تعطیل هفتگی',
      isToday: isToday,
      isPast: isPastDate,
      inWindow: daysAhead >= 0 && daysAhead <= maxDays,
      counts: counts,
      slots: slots,
    };
  }

  async function clinicResponse() {
    var fixture = await getFixture();
    var j = await getJalali();
    var now = tehranNow();
    var bits = now.iso.split('-').map(Number);
    var jd = j.toJalali(bits[0], bits[1], bits[2]);
    var payload = JSON.parse(JSON.stringify(fixture));
    payload.now = {
      iso: now.iso,
      minuteOfDay: now.minuteOfDay,
      jalali: { jy: jd.jy, jm: jd.jm, jd: jd.jd },
      label: j.WEEKDAYS[j.iranWeekdayOfISO(now.iso)] + ' ' + j.formatJalaliLong(now.iso),
    };
    payload.tomorrow = j.addDaysISO(now.iso, 1);
    return json({ ok: true, ...payload });
  }

  async function availabilityResponse(query) {
    var fixture = await getFixture();
    var j = await getJalali();
    var now = tehranNow();

    if (query.get('date')) {
      var date = query.get('date');
      if (!isISODate(date)) return json({ ok: false, error: 'قالب تاریخ نامعتبر است.' }, 400);
      return json({ ok: true, day: await buildDay(j, fixture, date, now), now: now });
    }

    var from = isISODate(query.get('from')) ? query.get('from') : now.iso;
    var to = isISODate(query.get('to')) ? query.get('to') : j.addDaysISO(from, 30);
    if (to < from) return json({ ok: false, error: 'بازهٔ تاریخ نامعتبر است.' }, 400);

    var days = [];
    var cursor = from;
    var guard = 0;
    while (cursor <= to && guard < 62) {
      days.push(await buildDay(j, fixture, cursor, now));
      cursor = j.addDaysISO(cursor, 1);
      guard += 1;
    }
    if (cursor <= to) return json({ ok: false, error: 'بازهٔ درخواستی بیش از حد بزرگ است.' }, 400);
    return json({ ok: true, days: days, now: now });
  }

  async function reviewsResponse() {
    var fixture = await getFixture();
    return json({
      ok: true,
      reviews: [],
      stats: { count: 0, average: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
      total: 0,
      hasMore: false,
      enabled: true,
      settings: fixture.reviews || {},
    });
  }

  window.fetch = async function (input, init) {
    var rawUrl = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
    var url;
    try {
      url = new URL(rawUrl, location.href);
    } catch (err) {
      return realFetch(input, init);
    }

    var apiIndex = url.pathname.indexOf('/api/');
    if (url.origin !== location.origin || apiIndex === -1) return realFetch(input, init);

    var method = String((init && init.method) || 'GET').toUpperCase();
    if (method !== 'GET') {
      return json(
        {
          ok: false,
          error: 'این نسخه فقط پوستهٔ نمایشی سایت است؛ ثبت نوبت، ورود و ارسال فرم در آن فعال نیست.',
        },
        200
      );
    }

    var apiPath = url.pathname.slice(apiIndex);
    try {
      if (apiPath === '/api/clinic') return await clinicResponse();
      if (apiPath === '/api/availability') return await availabilityResponse(url.searchParams);
      if (apiPath === '/api/reviews') return await reviewsResponse();
      if (apiPath === '/api/gallery') return json({ ok: true, gallery: [] });
      if (apiPath === '/api/health') return json({ ok: true, status: 'ok', time: new Date().toISOString() });
      if (apiPath === '/api/patient/me') return json({ ok: false, error: 'وارد حساب نشده‌اید.' }, 401);
      return json({ ok: false, error: 'این بخش در نسخهٔ نمایشی پوسته در دسترس نیست.' }, 404);
    } catch (err) {
      return json({ ok: false, error: 'خطا در بارگذاری داده‌های نمایشی.' }, 500);
    }
  };

  /* کلیک روی پیوندهایی که فقط با سرور واقعی کار می‌کنند (مثل /khadamat/... یا /admin) */
  document.addEventListener(
    'click',
    function (event) {
      var anchor = event.target && event.target.closest ? event.target.closest('a[href]') : null;
      if (!anchor) return;
      var href = anchor.getAttribute('href') || '';
      if (!href || href.charAt(0) === '#') return;
      if (/^(tel:|sms:|mailto:|geo:|https?:|javascript:|\/\/)/i.test(href)) return;
      var target = new URL(anchor.href, location.href);
      if (target.origin !== location.origin) return;
      if (target.pathname.indexOf(base.pathname) === 0) return;
      event.preventDefault();
      showNotice('این صفحه فقط در نسخهٔ کامل سایت فعال است؛ اینجا نمایش استاتیک پوسته را می‌بینید.');
    },
    true
  );

  function showNotice(message) {
    var box = document.getElementById('demoNotice');
    if (!box) {
      box = document.createElement('div');
      box.id = 'demoNotice';
      box.setAttribute('role', 'status');
      box.style.cssText =
        'position:fixed;inset-inline-start:50%;transform:translateX(50%);bottom:24px;z-index:2147483001;' +
        'max-width:calc(100vw - 32px);padding:10px 16px;border-radius:12px;background:#0d221e;color:#f7f4ec;' +
        'font:500 13px/1.8 Vazirmatn,system-ui,sans-serif;direction:rtl;text-align:center;' +
        'box-shadow:0 10px 30px rgba(0,0,0,.28)';
      document.body.appendChild(box);
    }
    box.textContent = message;
    box.hidden = false;
    clearTimeout(showNotice._timer);
    showNotice._timer = setTimeout(function () {
      box.hidden = true;
    }, 4200);
  }

  function addBadge() {
    if (document.getElementById('demoBadge')) return;
    var style = document.createElement('style');
    style.textContent =
      '#demoBadge{position:fixed;inset-inline-start:12px;bottom:12px;z-index:2147483000;padding:7px 13px;' +
      'border-radius:999px;background:rgba(13,34,30,.86);color:#f7f4ec;font:500 12px/1.6 Vazirmatn,system-ui,sans-serif;' +
      'direction:rtl;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.18);max-width:calc(100vw - 24px)}' +
      '@media (max-width:720px){#demoBadge{bottom:78px}}';
    document.head.appendChild(style);
    var badge = document.createElement('div');
    badge.id = 'demoBadge';
    badge.setAttribute('role', 'note');
    badge.textContent = 'نمایش استاتیک پوسته — رزرو و فرم‌ها غیرفعال است';
    document.body.appendChild(badge);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addBadge);
  else addBadge();
})();
