/**
 * تست عمیق رفتاری — مسیرهایی که سوئیت‌های دیگر پوشش نمی‌دهند.
 *   node tools/deep-check.mjs
 */
import { openPage, sleep, pickDayWithSlots } from './cdp.mjs';
import { requireIsolatedBrowserTarget } from './isolated-test-guard.mjs';

const { base: BASE } = requireIsolatedBrowserTarget(process.argv[2], { adminPassword: true });
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${String(detail).slice(0, 120)}` : ''}`);
};

const page = await openPage(9222, { width: 1440, height: 1000 });
const errors = () => page.errors.filter((e) => !/Failed to load resource|net::ERR/.test(e));

/* ابزار: پر کردن مرحلهٔ ۱ فرم رزرو */
async function fillBooking({ nc = '0012345679', age = '40', complaint = 'درد گوش و گلودرد', mobile = '09121110000' } = {}) {
  await page.type('#firstName', 'تست');
  await page.type('#lastName', 'عمیق');
  await page.type('#mobile', mobile);
  await page.type('#age', age);
  await page.type('#complaint', complaint);
  if (nc) await page.type('#nationalCode', nc);
}

async function toStep2() {
  await page.click('#toStep2');
  await sleep(500);
}

  async function pickFirstFreeDay({ withSlot = true } = {}) {
    await pickDayWithSlots(page);
    if (withSlot) {
    await page.click('#slotsHost .slot:not(:disabled)');
    await sleep(300);
  }
}

async function submitAndWait() {
  await page.click('#submitBooking');
  await page.waitFor(`!document.querySelector('#panel3').classList.contains('hidden')`, 9000);
  return page.eval(`document.querySelector('#successCode').textContent.trim()`);
}

const toastTexts = () => page.eval(`[...document.querySelectorAll('.toast')].map(t => t.innerText).join(' | ')`);
const fieldErrors = () => page.eval(`[...document.querySelectorAll('.field.has-error')].map(f => f.innerText.replace(/\\s+/g,' ').trim()).join(' | ')`);

try {
  /* ═══ ۱. اعتبارسنجی کد ملی ═══ */
  await page.goto(`${BASE}/`, { settle: 2200 });

  await fillBooking({ nc: '1111111111' });
  await toStep2();
  const sameDigit = await page.eval(`!document.querySelector('#panel2').classList.contains('hidden')`);
  check('کد ملی تکراری‌رقم رد می‌شود', !sameDigit, await fieldErrors());

  await page.type('#nationalCode', '1234567890');
  await toStep2();
  const badCheck = await page.eval(`!document.querySelector('#panel2').classList.contains('hidden')`);
  check('کد ملی با رقم کنترلی غلط رد می‌شود', !badCheck, await fieldErrors());

  await page.eval(`document.querySelector('#nationalCode').value = ''`);
  await toStep2();
  const empty = await page.eval(`!document.querySelector('#panel2').classList.contains('hidden')`);
  const emptyMsg = await fieldErrors();
  check('کد ملی خالی رد می‌شود', !empty && /کد ملی/.test(emptyMsg), emptyMsg);

  await page.type('#nationalCode', '0012345679');
  await toStep2();
  const okStep2 = await page.eval(`!document.querySelector('#panel2').classList.contains('hidden')`);
  check('کد ملی معتبر عبور می‌کند', okStep2);

  /* ═══ ۲. رزرو کامل + وضعیت نوبت در حساب ═══ */
  await pickFirstFreeDay();
  const code1 = await submitAndWait();
  check('رزرو کامل با کد رزرو', /^[A-Z0-9]{8}$/.test(code1), code1);

  /* ═══ ۳. ورود بیمار و مشاهدهٔ نوبت ═══ */
  await page.type('#accMobile', '09121110000');
  await page.click('#requestCode');
  await page.waitFor(`!document.querySelector('#loginStep2').classList.contains('hidden')`, 8000);
  const devCode = await page.eval(`document.querySelector('#devCode')?.textContent?.trim() || ''`);

  // کد اشتباه
  await page.type('#accCode', '000000');
  await page.click('#verifyCode');
  await sleep(900);
  const wrongToast = await toastTexts();
  check('کد ورود اشتباه پیام واضح می‌دهد', /درست نیست|تلاش/.test(wrongToast), wrongToast);

  await page.eval(`document.querySelector('#accCode').value = ''`);
  await page.type('#accCode', devCode);
  await page.click('#verifyCode');
  await page.waitFor(`!document.querySelector('#accountPanel').classList.contains('hidden')`, 8000);
  await sleep(700);
  const mine = await page.eval(`document.querySelector('#upcomingList')?.textContent || ''`);
  check('نوبت با کد رزرو در حساب دیده می‌شود', mine.includes(code1));

  /* ═══ ۴. رفرش: نشست بیمار باید بماند ═══ */
  await page.goto(`${BASE}/`, { settle: 2200 });
  await sleep(900);
  const stillLoggedIn = await page.eval(`!document.querySelector('#accountPanel')?.classList.contains('hidden')`);
  check('نشست بیمار بعد از رفرش باقی می‌ماند', stillLoggedIn);

  /* ═══ ۵. ویرایش پروفایل ═══ */
  await page.eval(`document.querySelector('#pfName').value = ''`);
  await page.type('#pfName', 'زهرا');
  await page.eval(`document.querySelector('#pfAge').value = ''`);
  await page.type('#pfAge', '36');
  await page.click('#saveProfile');
  await sleep(1200);
  const profileName = await page.eval(`document.querySelector('#accName')?.textContent || ''`);
  check('ذخیرهٔ پروفایل اثر می‌کند', profileName.includes('زهرا'), profileName);

  /* ═══ ۶. لغو نوبت از حساب و آزاد شدن اسلات ═══ */
  const beforeCancel = await page.eval(`(async () => {
    const r = await (await fetch('/api/patient/appointments')).json();
    const a = r.appointments.find(x => x.trackingCode === '${code1}');
    if (!a) return { error: 'نوبت در حساب پیدا نشد', count: (r.appointments || []).length };
    const day = await (await fetch('/api/availability?date=' + a.date)).json();
    if (!day.day) return { error: 'پاسخ availability بدون day', status: JSON.stringify(day).slice(0, 160), date: a.date };
    const slot = day.day.slots.find(s => s.time === a.time);
    return { date: a.date, time: a.time, available: slot.available };
  })()`);
  if (beforeCancel.error) {
    check('خواندن وضعیت اسلات پیش از لغو ممکن است', false, JSON.stringify(beforeCancel));
  } else {
    check('اسلات قبل از لغو اشغال است', beforeCancel.available === false, JSON.stringify(beforeCancel));
  }

  if (beforeCancel.error) {
    check('پس از لغو، اسلات آزاد می‌شود', false, 'به‌دلیل خطای خواندن پیش از لغو قابل بررسی نیست');
  } else {
    await page.eval(`document.querySelector('#upcomingList [data-cancel]')?.click()`);
    await sleep(600);
    await page.click('.modal-foot button');
    await sleep(1400);
    const afterCancel = await page.eval(`(async () => {
      const day = await (await fetch('/api/availability?date=${beforeCancel.date}')).json();
      if (!day.day) return { error: 'پاسخ availability بدون day', date: '${beforeCancel.date}' };
      const slot = day.day.slots.find(s => s.time === '${beforeCancel.time}');
      return { available: slot && slot.available };
    })()`);
    check('پس از لغو، اسلات آزاد می‌شود', afterCancel.available === true, JSON.stringify(afterCancel));
  }

  /* ═══ ۷. رزرو اسلات گرفته‌شده (تضاد) ═══ */
  await page.goto(`${BASE}/`, { settle: 2200 });
  await fillBooking({ nc: '4400000001', mobile: '09122220000' });
  await toStep2();
  // تاریخ ثابت نگیریم: ممکن است آن روز با دادهٔ موجود پر شده باشد.
  // روزی با ساعت آزاد انتخاب می‌کنیم و «همان» اسلات را هدف تست تضاد می‌گذاریم.
  await pickDayWithSlots(page);
  await page.click('#slotsHost .slot:not(:disabled)');
  await sleep(300);
  // اسلات‌ها data-time ندارند؛ زمان انتخابی را از خلاصهٔ نوبت می‌خوانیم
  // (ارقام فارسی) و به شکل HH:MM لاتین درمی‌آوریم.
  const target = await page.eval(`(() => {
    const day = document.querySelector('.calendar-day.is-selected');
    const raw = (document.querySelector('#sumTime')?.textContent || '').trim();
    const latin = raw.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
    const m = latin.match(/(\\d{2}:\\d{2})/);
    return { date: day ? day.dataset.date : '', time: m ? m[1] : '', raw };
  })()`);
  check('روزی با ساعت آزاد برای رزرو دوم پیدا شد', Boolean(target.date && target.time), JSON.stringify(target));
  const code2 = await submitAndWait();
  check('رزرو دوم موفق است', /^[A-Z0-9]{8}$/.test(code2), code2);

  // تلاش برای همان ساعت (همان روز) با کاربر دوم → باید ۴۰۹ بدهد
  await page.goto(`${BASE}/`, { settle: 2200 });
  const conflict = await page.eval(`(async () => {
    const res = await fetch('/api/appointments', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firstName: 'رضا', mobile: '09123330000', age: 30, nationalCode: '0000000019',
        complaint: 'تست تضاد', visitType: 'first', forSelf: true, date: '${target.date}', time: '${target.time}' })
    });
    return { status: res.status, body: await res.json() };
  })()`);
  check('رزرو ساعت اشغال‌شده ۴۰۹ می‌دهد', conflict.status === 409 && /رزرو شده/.test(conflict.body.error), JSON.stringify(conflict).slice(0, 130));

  /* ═══ ۸. رزرو در روز تعطیل و تاریخ گذشته ═══ */
  const closed = await page.eval(`(async () => {
    const res = await fetch('/api/appointments', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firstName: 'سارا', mobile: '09124440000', age: 25, nationalCode: '0000000019',
        complaint: 'تست تعطیلی', visitType: 'first', forSelf: true, date: '2026-12-04', time: '16:00' })
    });
    return { status: res.status, body: await res.json() };
  })()`);
  check('رزرو در جمعه (تعطیل) رد می‌شود', closed.status === 409 && /تعطیل/.test(closed.body.error), JSON.stringify(closed).slice(0, 120));

  const past = await page.eval(`(async () => {
    const res = await fetch('/api/appointments', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firstName: 'سارا', mobile: '09124440000', age: 25, nationalCode: '0000000019',
        complaint: 'تست گذشته', visitType: 'first', forSelf: true, date: '2020-01-05', time: '16:00' })
    });
    return { status: res.status, body: await res.json() };
  })()`);
  check('رزرو در تاریخ گذشته رد می‌شود', past.status === 409, JSON.stringify(past).slice(0, 110));

  /* ═══ ۹. پیامک: پیام بیمار و مطب ثبت شده باشد ═══ */
  // توجه: این کد در مرورگر اجرا می‌شود، پس رمز از Node تزریق می‌شود (process در مرورگر نیست)
  const smsCheck = await page.eval(`(async () => {
    const login = await fetch('/api/admin/login', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ password: ${JSON.stringify(
      process.env.ADMIN_PASSWORD
    )} }) });
    const log = await (await fetch('/api/admin/sms/log')).json();
    const purposes = (log.log || []).map(r => r.purpose);
    return { loginStatus: login.status, purposes: [...new Set(purposes)], count: (log.log || []).length };
  })()`);
  check('پیامک کد ورود و تأیید رزرو ثبت شده', smsCheck.purposes.includes('otp') && smsCheck.purposes.includes('booking'), JSON.stringify(smsCheck));

  /* ═══ ۱۰. پنل مدیریت: نمایش سن/مشکل و تغییر وضعیت ═══ */
  await page.goto(`${BASE}/admin`, { settle: 1200 });
  await page.type('#password', process.env.ADMIN_PASSWORD);
  await page.click('#loginBtn');
  await page.waitFor(`document.querySelectorAll('#statHost .stat').length === 4`, 9000);
  await sleep(1200);

  // امروز ممکن است تعطیل باشد؛ تا پیدا شدن روزی با نوبت جلو می‌رویم
  let dayWithAppointments = await page.eval(`document.querySelectorAll('#dashBody .tl-row.is-booked').length > 0`);
  for (let i = 0; i < 4 && !dayWithAppointments; i += 1) {
    await page.click('#nextBtn');
    await sleep(950);
    dayWithAppointments = await page.eval(`document.querySelectorAll('#dashBody .tl-row.is-booked').length > 0`);
  }
  const timeline = await page.eval(`document.querySelector('#dashBody')?.innerText || ''`);
  check(
    'تایم‌لاین داشبورد سن و مشکل بیمار را نشان می‌دهد',
    dayWithAppointments && /ساله/.test(timeline) && /درد|مشکل|گلو/.test(timeline),
    timeline.replace(/\s+/g, ' ').slice(0, 100)
  );

  await page.click('[data-view="appointments"]');
  await page.waitFor(`!!document.querySelector('#qInput')`, 7000);
  await sleep(1000);
  await page.type('#qInput', '0012345679');
  await sleep(1600);
  const searchRows = await page.eval(`document.querySelectorAll('table.data tbody tr').length`);
  check('جست‌وجو با کد ملی نتیجه می‌دهد', searchRows >= 1, `${searchRows} ردیف`);

  const rowHasComplaint = await page.eval(`document.querySelectorAll('table.data tbody tr')[0].innerText`);
  check('ردیف جدول مشکل بیمار را نشان می‌دهد', /درد|مشکل|گلو/.test(rowHasComplaint), rowHasComplaint.replace(/\s+/g, ' ').slice(0, 70));

  // جست‌وجوی کد رزرو نوبتِ در انتظار و تغییر وضعیت آن
  await page.eval(`document.querySelector('#qInput').value = ''`);
  // بازهٔ پیش‌فرض «این ماه» است؛ نوبتی که همین حالا رزرو شد ممکن است در ماه بعد
  // افتاده باشد (وقتی ماه جاری پر است). برای دیدنش بازه را «همه» می‌کنیم.
  await page.eval(`(() => {
    const sel = document.querySelector('#rangeSelect');
    if (!sel) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, 'all');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(900);
  await page.type('#qInput', code2);
  await sleep(1600);
  const beforeStatus = await page.eval(`document.querySelector('table.data tbody tr .badge')?.textContent?.trim() || ''`);
  const clicked = await page.eval(`(() => {
    const btn = document.querySelector('table.data tbody tr [data-act="confirmed"]');
    if (!btn) return null;
    btn.click();
    return btn.dataset.act;
  })()`);
  await sleep(1600);
  const afterStatus = await page.eval(`document.querySelector('table.data tbody tr .badge')?.textContent?.trim() || ''`);
  check('تأیید نوبت از جدول، وضعیت را عوض می‌کند', clicked === 'confirmed' && /تأیید/.test(afterStatus), `${beforeStatus} → ${afterStatus}`);

  /* ═══ ۱۱. تعطیلی بازه‌ای و اثرش روی سایت ═══ */
  // تاریخ ثابت نگیریم: با گذشت زمان، روزِ ثابت به گذشته می‌رود و آزمون بی‌معنا می‌شود.
  // روزِ هدف = امروزِ سرور + ۱۰ روز (ساعت ۱۷:۰۰ در همهٔ روزها در بازهٔ کاری است).
  const closureDate = await page.eval(`(async () => {
    const now = await (await fetch('/api/availability?date=2000-01-01')).json();
    const iso = now.now.iso;
    const d = new Date(iso + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + 10);
    return d.toISOString().slice(0, 10);
  })()`);
  const closure = await page.eval(`(async () => {
    const settings = await (await fetch('/api/admin/settings')).json();
    const res = await fetch('/api/admin/closures', { method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ date: '${closureDate}', start: '17:00', end: '18:00', reason: 'تست عمیق' }) });
    const day = await (await fetch('/api/availability?date=${closureDate}')).json();
    if (!day.day) return { status: res.status, error: 'availability بدون day', date: '${closureDate}' };
    const closedSlots = day.day.slots.filter(s => s.status === 'closed').map(s => s.time);
    return { status: res.status, closedSlots, dayOpen: day.day.open };
  })()`);
  check(
    'تعطیلی بازه‌ای سه اسلات را می‌بندد',
    closure.status === 200 && !closure.error && closure.closedSlots.length === 3,
    JSON.stringify(closure)
  );

  const removed = await page.eval(`(async () => {
    const list = await (await fetch('/api/admin/closures?from=${closureDate}&to=${closureDate}')).json();
    const c = list.closures.find(x => x.reason === 'تست عمیق');
    if (!c) return { ok: false };
    const res = await fetch('/api/admin/closures/' + c.id, { method: 'DELETE' });
    const day = await (await fetch('/api/availability?date=${closureDate}')).json();
    return { ok: res.status === 200, closed: (day.day && day.day.slots.filter(s => s.status === 'closed').length) };
  })()`);
  check('حذف تعطیلی بازه را باز می‌کند', removed.ok && removed.closed === 0, JSON.stringify(removed));

  /* ═══ ۱۲. تنظیم «کد ملی اختیاری» ═══ */
  const toggleNc = await page.eval(`(async () => {
    const probe = await (await fetch('/api/availability?date=2000-01-01')).json();
    const start = probe.now.iso;
    const endD = new Date(start + 'T12:00:00Z');
    endD.setUTCDate(endD.getUTCDate() + 40);
    const end = endD.toISOString().slice(0, 10);
    const av = await (await fetch('/api/availability?from=' + start + '&to=' + end)).json();
    const day = av.days.find(d => d.open && d.counts.free > 0);
    if (!day) return { error: 'هیچ روز آزادی در ۴۰ روز آینده نیست' };
    const slot = day.slots.find(s => s.status === 'free');
    await fetch('/api/admin/settings', { method: 'PUT', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ booking: { requireNationalCode: false } }) });
    const res = await fetch('/api/appointments', { method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ firstName: 'بدون', lastName: 'کدملی', mobile: '0912' + String(Date.now()).slice(-7), age: 33,
        complaint: 'تست اختیاری بودن', visitType: 'followup', forSelf: true, date: day.date, time: slot.time }) });
    const body = await res.json();
    await fetch('/api/admin/settings', { method: 'PUT', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ booking: { requireNationalCode: true } }) });
    return { status: res.status, ok: body.ok, code: body.appointment?.trackingCode, date: day.date, time: slot.time };
  })()`);
  check('با خاموش‌کردن الزام، رزرو بدون کد ملی ممکن است', toggleNc.status === 200 && toggleNc.ok === true, JSON.stringify(toggleNc));

  /* ═══ ۱۳. خروجی CSV ═══ */
  const csv = await page.eval(`(async () => {
    const res = await fetch('/api/admin/export.csv');
    const text = await res.text();
    return { type: res.headers.get('content-type'), firstLine: text.split('\\r\\n')[0].slice(0, 120), rows: text.split('\\r\\n').length };
  })()`);
  check('خروجی CSV سالم است', /text\/csv/.test(csv.type) && csv.rows > 2, JSON.stringify(csv).slice(0, 150));

  /* ═══ ۱۴. تم: ذخیره در مرورگر بعد از رفرش ═══ */
  await page.eval(`document.querySelector('.topbar [data-theme-toggle]')?.click()`);
  await sleep(500);
  const themeBefore = await page.eval(`document.documentElement.getAttribute('data-theme')`);
  await page.goto(`${BASE}/admin`, { settle: 1200 });
  const themeAfter = await page.eval(`document.documentElement.getAttribute('data-theme')`);
  check('انتخاب تم بعد از رفرش می‌ماند', themeBefore === themeAfter, `${themeBefore} → ${themeAfter}`);
  await page.eval(`document.querySelector('.topbar [data-theme-toggle]')?.click()`);
  await sleep(400);

  /* ═══ ۱۵. موبایل: بدون سرریز افقی در همهٔ بخش‌ها ═══ */
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await page.goto(`${BASE}/`, { settle: 2200 });
  const overflow = await page.eval(`({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`);
  check('موبایل: بدون سرریز افقی', overflow.sw <= overflow.cw + 2, JSON.stringify(overflow));

  const sectionOverflow = await page.eval(`(() => {
    const bad = [];
    for (const id of ['location', 'booking', 'account', 'track']) {
      const el = document.getElementById(id);
      if (!el) { bad.push(id + ':missing'); continue; }
      const r = el.getBoundingClientRect();
      if (r.width > window.innerWidth + 2) bad.push(id + ':' + Math.round(r.width));
    }
    return bad;
  })()`);
  check('همهٔ بخش‌ها در موبایل جا می‌شوند', sectionOverflow.length === 0, JSON.stringify(sectionOverflow));

  /* ═══ ۱۶. نقشه: iframe و لینک‌های عمیق ═══ */
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await page.goto(`${BASE}/`, { settle: 2000 });
  // نقشه به‌صورت تنبل (lazy) بارگذاری می‌شود؛ پس اول به بخش نقشه می‌رویم
  await page.eval(`document.querySelector('#location')?.scrollIntoView({ block: 'center' })`);
  await new Promise((r) => setTimeout(r, 1200));
  const map = await page.eval(`({
    embed: (document.querySelector('#mapEmbed')?.src || '').slice(0, 60),
    google: document.querySelector('#routeGoogle')?.href || '',
    neshan: document.querySelector('#routeNeshan')?.href || '',
    balad: document.querySelector('#routeBalad')?.href || '',
  })`);
  check('نقشهٔ گوگل داخل صفحه', /google\.com\/maps\?q=/.test(map.embed), map.embed);
  check('لینک رانندگی گوگل', /maps\/dir\/\?api=1&destination=/.test(map.google), map.google.slice(0, 55));
  check('لینک نشان و بلد', map.neshan.includes('neshan.org') && map.balad.includes('balad.ir'));

  /* ═══ ۱۷. سلامت متن فارسی (بدون mojibake) ═══ */
  const mojibake = await page.eval(`(document.body.innerText.match(/[ØÙ][^\\s]{0,3}/g) || []).slice(0, 3)`);
  check('متن فارسی سالم است (بدون mojibake)', mojibake.length === 0, JSON.stringify(mojibake));

  /* ═══ ۱۸. بدون خطای جاوااسکریپت در کل مسیر ═══ */
  const realErrors = errors();
  check('بدون خطای جاوااسکریپت در تست عمیق', realErrors.length === 0, realErrors.slice(0, 2).join(' | '));
} catch (err) {
  check('اجرای تست عمیق بدون خطا', false, err.stack || err.message);
} finally {
  await page.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} بررسی عمیق موفق`);
if (failed.length) console.log('ناموفق‌ها:', failed.map((f) => f.name).join(' | '));
process.exit(failed.length ? 1 : 0);
