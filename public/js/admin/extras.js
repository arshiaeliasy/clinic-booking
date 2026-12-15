/** نماهای تکمیلی پنل: لیست انتظار، گزارش‌ها، لاگ فعالیت، کاربران، بکاپ و گالری */
import { api, query } from '../core/api.js';
import { $, $$, fa, icon, toast, escapeHtml, setBusy, confirmDialog, openModal, el } from '../core/ui.js';
import { todayISO, longLabel, emptyState, skeletonRows, statCard } from './shared.js';
import { addDaysISO } from '/js/lib/jalali.js';

/* ═══ لیست انتظار ═══════════════════════════════════════════════════════ */
export async function renderWaitlist(host, ctx = {}) {
  ctx.setSub?.('بیمارانی که منتظر آزاد شدن نوبت هستند');

  const load = async () => {
    host.innerHTML = `
      <div class="stat-grid" id="wlStats">${'<div class="skeleton" style="height:96px"></div>'.repeat(4)}</div>
      <div class="card card-pad" style="margin-top:16px">
        <div class="toolbar">
          <div class="segmented" id="wlTabs">
            ${[
              ['waiting', '⏳ در انتظار'],
              ['offered', '📨 پیشنهاد شده'],
              ['claimed', '✅ نوبت گرفت'],
              ['', 'همه'],
            ]
              .map(([v, l]) => `<button type="button" data-status="${v}" class="${(ctx.query?.status || 'waiting') === v ? 'is-active' : ''}">${l} <span class="tab-count" data-count="${v}">۰</span></button>`)
              .join('')}
          </div>
          <button class="btn btn-ghost btn-icon" id="wlRefresh" title="به‌روزرسانی">${icon('refresh')}</button>
        </div>
        <div id="wlList" style="margin-top:14px">${skeletonRows(4)}</div>
      </div>`;

    const list = $('#wlList', host);
    let status = ctx.query?.status ?? 'waiting';

    const paint = async () => {
      list.innerHTML = skeletonRows(3);
      try {
        const res = await api.get(`/api/admin/waitlist${query({ status })}`);
        const counts = res.counts || {};
        $('#wlStats', host).innerHTML = [
          statCard({ label: 'در انتظار', value: counts.waiting || 0, iconName: 'clock', foot: 'منتظر آزاد شدن نوبت' }),
          statCard({ label: 'پیشنهاد شده', value: counts.offered || 0, iconName: 'chat', foot: 'پیامک پیشنهاد ارسال شده' }),
          statCard({ label: 'نوبت گرفته', value: counts.claimed || 0, iconName: 'check-circle', tone: 'var(--success)' }),
          statCard({ label: 'منقضی', value: counts.expired || 0, iconName: 'alert', foot: 'ساعت به دیگری رسید' }),
        ].join('');
        $$('.tab-count', host).forEach((node) => {
          const key = node.dataset.count;
          node.textContent = fa(key === '' ? Object.values(counts).reduce((a, b) => a + b, 0) : counts[key] || 0);
        });

        if (!res.waitlist.length) {
          list.innerHTML = emptyState('در این بخش کسی ثبت نشده است.', 'users');
          return;
        }
        list.innerHTML = res.waitlist
          .map(
            (w) => `<div class="review-row">
              <div class="review-row-head">
                <div class="review-row-main">
                  <div class="row gap-8 wrap">
                    <b>${escapeHtml(w.name)}</b>
                    <span class="badge ${w.status === 'claimed' ? 'badge-done' : w.status === 'offered' ? 'badge-confirmed' : 'badge-pending'}">${escapeHtml(w.statusLabel)}</span>
                    <span class="text-xs muted" dir="ltr">${escapeHtml(w.mobile)}</span>
                  </div>
                  <div class="text-xs muted" style="margin-top:4px">
                    روز دلخواه: ${escapeHtml(w.preferDateLabel)}
                    ${w.note ? ` • ${escapeHtml(w.note)}` : ''}
                    ${w.offeredLabel ? ` • پیشنهاد: ${escapeHtml(w.offeredLabel)}` : ''}
                  </div>
                </div>
                <div class="row-actions">
                  ${w.status === 'waiting' || w.status === 'offered' ? `<button class="btn btn-sm btn-soft" data-offer="${w.id}">${icon('chat')} پیشنهاد نوبت</button>` : ''}
                  ${w.status !== 'cancelled' ? `<button class="btn btn-sm btn-ghost" data-cancel-wl="${w.id}">لغو</button>` : ''}
                  <button class="btn btn-sm btn-ghost btn-icon" data-del-wl="${w.id}" title="حذف">${icon('trash')}</button>
                </div>
              </div>
            </div>`
          )
          .join('');

        list.querySelectorAll('[data-offer]').forEach((btn) =>
          btn.addEventListener('click', () => offerModal(Number(btn.dataset.offer), paint))
        );
        list.querySelectorAll('[data-cancel-wl]').forEach((btn) =>
          btn.addEventListener('click', async () => {
            try {
              await api.patch(`/api/admin/waitlist/${btn.dataset.cancelWl}`, { status: 'cancelled' });
              toast('از لیست انتظار حذف شد.', 'success');
              paint();
            } catch (err) {
              toast(err.message, 'error');
            }
          })
        );
        list.querySelectorAll('[data-del-wl]').forEach((btn) =>
          btn.addEventListener('click', async () => {
            const yes = await confirmDialog({ title: 'حذف از لیست انتظار', message: 'این درخواست برای همیشه حذف شود؟', confirmText: 'حذف کن' });
            if (!yes) return;
            try {
              await api.del(`/api/admin/waitlist/${btn.dataset.delWl}`);
              toast('حذف شد.', 'success');
              paint();
            } catch (err) {
              toast(err.message, 'error');
            }
          })
        );
      } catch (err) {
        list.innerHTML = emptyState(err.message, 'alert');
      }
    };

    $('#wlTabs', host).addEventListener('click', (event) => {
      const tab = event.target.closest('button[data-status]');
      if (!tab) return;
      status = tab.dataset.status;
      $$('#wlTabs button', host).forEach((b) => b.classList.toggle('is-active', b === tab));
      paint();
    });
    $('#wlRefresh', host).addEventListener('click', paint);
    await paint();
  };

  /** مودال پیشنهاد نوبت به یک نفر از لیست انتظار */
  const offerModal = async (id, onDone) => {
    const body = el('div', {
      html: `
        <p class="field-hint" style="margin-bottom:10px">تاریخ و ساعت آزاد را وارد کنید؛ پیامک پیشنهاد با لینک یک‌بارمصرف برای بیمار ارسال می‌شود.</p>
        <div class="form-grid">
          <div class="field"><label>تاریخ (YYYY-MM-DD)</label><input class="input" id="ofDate" dir="ltr" style="text-align:left" value="${todayISO()}" /></div>
          <div class="field"><label>ساعت (HH:MM)</label><input class="input" id="ofTime" dir="ltr" style="text-align:left" value="17:00" /></div>
        </div>
        <div class="field" style="margin-top:10px"><label>یا از ساعت‌های آزاد همین روز انتخاب کنید</label>
          <select class="select" id="ofSelect"><option value="">—</option></select>
        </div>`,
    });
    const modal = openModal({
      title: 'پیشنهاد نوبت آزادشده',
      body,
      width: '460px',
      footer: [
        el('button', {
          class: 'btn btn-primary',
          text: 'ارسال پیشنهاد',
          onClick: async (event) => {
            const btn = event.currentTarget;
            const date = body.querySelector('#ofDate').value.trim();
            const time = body.querySelector('#ofTime').value.trim();
            const [h, m] = time.split(':').map(Number);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(h)) return toast('تاریخ و ساعت را درست وارد کنید.', 'warn');
            setBusy(btn, true, 'در حال ارسال…');
            try {
              const res = await api.post(`/api/admin/waitlist/${id}/offer`, { date, startMinute: h * 60 + (m || 0) });
              toast(res.sms?.dev ? 'پیشنهاد ثبت شد (حالت آزمایشی: پیام در تاریخچه).' : 'پیامک پیشنهاد ارسال شد. 📨', 'success');
              modal.close();
              onDone?.();
            } catch (err) {
              toast(err.message, 'error');
              setBusy(btn, false);
            }
          },
        }),
        el('button', { class: 'btn btn-ghost', text: 'انصراف', onClick: () => modal.close() }),
      ],
    });

    const fill = async () => {
      const date = body.querySelector('#ofDate').value.trim();
      const select = body.querySelector('#ofSelect');
      select.innerHTML = '<option value="">در حال بارگذاری…</option>';
      try {
        const res = await api.get(`/api/admin/availability${query({ from: date, to: date })}`);
        const day = res.days?.[0];
        const free = (day?.slots || []).filter((s) => s.status === 'free');
        select.innerHTML =
          '<option value="">—</option>' +
          free.map((s) => `<option value="${s.time}">${fa(s.time)}</option>`).join('');
      } catch {
        select.innerHTML = '<option value="">—</option>';
      }
    };
    body.querySelector('#ofDate').addEventListener('change', fill);
    body.querySelector('#ofSelect').addEventListener('change', (event) => {
      if (event.target.value) body.querySelector('#ofTime').value = event.target.value;
    });
    fill();
  };

  await load();
}

/* ═══ گزارش‌ها ═════════════════════════════════════════════════════════ */
export async function renderReports(host, ctx = {}) {
  ctx.setSub?.('نرخ عدم مراجعه، ساعات پرترافیک و روند نوبت‌ها');

  const ranges = [
    ['30', '۳۰ روز آینده و گذشته'],
    ['90', '۹۰ روز'],
    ['365', 'یک سال'],
  ];
  let days = '30';

  const bars = (rows, { labelKey = 'label', valueKey = 'count', color = 'var(--brand)' } = {}) => {
    const max = Math.max(1, ...rows.map((r) => Number(r[valueKey]) || 0));
    return rows
      .map(
        (r) => `<div class="rep-bar">
          <span class="rep-bar-label">${escapeHtml(String(r[labelKey]))}</span>
          <span class="rep-bar-track"><span class="rep-bar-fill" style="width:${Math.round(((Number(r[valueKey]) || 0) / max) * 100)}%;background:${color}"></span></span>
          <span class="rep-bar-value">${fa(r[valueKey])}</span>
        </div>`
      )
      .join('');
  };

  const paint = async () => {
    host.innerHTML = `<div class="stat-grid" id="repStats">${'<div class="skeleton" style="height:96px"></div>'.repeat(4)}</div>
      <div class="card card-pad" style="margin-top:16px">
        <div class="toolbar">
          <div class="segmented" id="repRange">
            ${ranges.map(([v, l]) => `<button type="button" data-days="${v}" class="${v === days ? 'is-active' : ''}">${l}</button>`).join('')}
          </div>
          <a class="btn btn-sm btn-soft" id="repCsv" href="#" download>${icon('download')} خروجی اکسل</a>
          <button class="btn btn-ghost btn-icon" id="repRefresh" title="به‌روزرسانی">${icon('refresh')}</button>
        </div>
      </div>
      <div class="settings-grid" style="margin-top:16px">
        <div class="card card-pad"><div class="card-title">نوبت‌ها بر اساس روز هفته</div><div id="repWeekday" class="rep-bars"></div></div>
        <div class="card card-pad"><div class="card-title">ساعات پرترافیک</div><div id="repHour" class="rep-bars"></div></div>
      </div>
      <div class="settings-grid" style="margin-top:16px">
        <div class="card card-pad"><div class="card-title">نوع ویزیت</div><div id="repType" class="rep-bars"></div></div>
        <div class="card card-pad"><div class="card-title">منبع رزرو</div><div id="repSource" class="rep-bars"></div></div>
      </div>
      <div class="card card-pad" style="margin-top:16px">
        <div class="card-title">روند ماهانه</div>
        <div id="repTrend" class="rep-bars"></div>
      </div>
      <div class="card card-pad" style="margin-top:16px">
        <div class="card-title">پرتکرارترین مشکلات بیماران</div>
        <div id="repComplaints" class="stack gap-8" style="margin-top:10px"></div>
      </div>`;

    const from = addDaysISO(todayISO(), -Number(days));
    const to = addDaysISO(todayISO(), Number(days));
    try {
      const res = await api.get(`/api/admin/reports${query({ from, to })}`);
      const r = res.report;
      const t = r.totals;

      $('#repStats', host).innerHTML = [
        statCard({ label: 'کل نوبت‌ها', value: t.total, iconName: 'calendar', foot: `${fa(t.done)} انجام‌شده` }),
        statCard({
          label: 'نرخ عدم مراجعه',
          value: `${t.noShowRate}٪`,
          iconName: 'alert',
          tone: t.noShowRate > 20 ? 'var(--danger)' : 'var(--success)',
          foot: `${fa(t.noShow)} بیمار نیامد`,
        }),
        statCard({ label: 'نرخ لغو', value: `${t.cancelRate}٪`, iconName: 'ban', foot: `${fa(t.cancelled)} لغو` }),
        statCard({ label: 'بیماران جدید', value: t.newPatients, iconName: 'users', foot: `${fa(t.reschedules)} جابه‌جایی` }),
      ].join('');

      $('#repCsv', host).href = `/api/admin/reports.csv${query({ from, to })}`;
      $('#repWeekday', host).innerHTML = bars(r.byWeekday);
      $('#repHour', host).innerHTML = r.byHour.length ? bars(r.byHour, { color: 'var(--brand-2)' }) : '<p class="text-xs muted">داده‌ای نیست.</p>';
      $('#repType', host).innerHTML = r.byVisitType.length
        ? bars(r.byVisitType.map((x) => ({ label: x.label, count: x.count })), { color: 'var(--brand-3)' })
        : '<p class="text-xs muted">داده‌ای نیست.</p>';
      $('#repSource', host).innerHTML = bars(r.bySource, { color: 'var(--success)' });
      $('#repTrend', host).innerHTML = r.trend.length
        ? bars(r.trend.map((x) => ({ label: x.month, count: x.total })))
        : '<p class="text-xs muted">داده‌ای نیست.</p>';
      $('#repComplaints', host).innerHTML = r.topComplaints.length
        ? r.topComplaints
            .map(
              (c) => `<div class="review-row" style="margin:0"><div class="row-between"><span>${escapeHtml(c.text)}</span><b>${fa(c.count)}</b></div></div>`
            )
            .join('')
        : '<p class="text-xs muted">مشکلی ثبت نشده است.</p>';
    } catch (err) {
      host.innerHTML = emptyState(err.message, 'alert');
    }
  };

  await paint();
  // فقط یک شنونده روی میزبان بماند؛ ورود دوباره به نمای گزارش‌ها شنوندهٔ قبلی را جایگزین می‌کند
  if (host.__repClick) host.removeEventListener('click', host.__repClick);
  host.__repClick = (event) => {
    const tab = event.target.closest('#repRange button[data-days]');
    if (tab) {
      days = tab.dataset.days;
      paint();
      return;
    }
    if (event.target.closest('#repRefresh')) paint();
  };
  host.addEventListener('click', host.__repClick);
}

/* ═══ لاگ فعالیت ═══════════════════════════════════════════════════════ */
export async function renderAudit(host, ctx = {}) {
  ctx.setSub?.('چه کسی، چه زمانی، چه تغییری داد');
  host.innerHTML = `
    <div class="card card-pad">
      <div class="toolbar">
        <div class="filters" style="flex:1">
          <div class="field"><label>جست‌وجو</label><input class="input" id="auditQ" placeholder="نام کاربر، شرح رویداد…" /></div>
        </div>
        <button class="btn btn-ghost btn-icon" id="auditRefresh" title="به‌روزرسانی">${icon('refresh')}</button>
      </div>
      <div id="auditList" style="margin-top:14px">${skeletonRows(6)}</div>
    </div>`;

  const load = async () => {
    const list = $('#auditList', host);
    list.innerHTML = skeletonRows(4);
    try {
      const res = await api.get(`/api/admin/audit${query({ q: $('#auditQ', host).value.trim(), limit: 150 })}`);
      if (!res.entries.length) {
        list.innerHTML = emptyState('رویدادی ثبت نشده است.', 'file');
        return;
      }
      list.innerHTML = `<div class="table-wrap"><table class="data" style="min-width:0">
        <thead><tr><th>زمان</th><th>کاربر</th><th>رویداد</th><th>جزئیات</th></tr></thead>
        <tbody>${res.entries
          .map(
            (e) => `<tr>
              <td class="text-xs">${escapeHtml(new Date(e.createdAt).toLocaleString('fa-IR'))}</td>
              <td class="text-xs">${escapeHtml(e.actor || '—')}<div class="muted" style="font-size:10px">${escapeHtml(e.role || '')}</div></td>
              <td class="text-xs">${escapeHtml(e.label)}${e.entityId ? ` <span class="muted">#${fa(e.entityId)}</span>` : ''}</td>
              <td class="text-xs" style="max-width:340px">${escapeHtml(e.detail || '—')}</td>
            </tr>`
          )
          .join('')}</tbody></table></div>`;
    } catch (err) {
      list.innerHTML = emptyState(err.message, 'alert');
    }
  };

  let timer = null;
  $('#auditQ', host).addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(load, 350);
  });
  $('#auditRefresh', host).addEventListener('click', load);
  await load();
}

/* ═══ کاربران پنل ══════════════════════════════════════════════════════ */
export async function renderStaff(host, ctx = {}) {
  ctx.setSub?.('حساب منشی و پزشک، نقش‌ها و ورود دومرحله‌ای');

  const load = async () => {
    host.innerHTML = `<div class="skeleton" style="height:200px"></div>`;
    try {
      const res = await api.get('/api/admin/staff');
      host.innerHTML = `
        <div class="card card-pad">
          <div class="card-head">
            <div class="card-title">کاربران پنل (${fa(res.staff.length)})</div>
            <button class="btn btn-primary btn-sm" id="staffAdd">${icon('plus')} کاربر جدید</button>
          </div>
          <p class="field-hint">
            ورود اصلی با «رمز مطب» همچنان کار می‌کند و دسترسی کامل دارد. حساب‌های زیر برای منشی است
            تا نوبت‌ها را مدیریت کند ولی تنظیمات و اطلاعات مالی را نبیند.
          </p>
          <div id="staffList" style="margin-top:12px">${
            res.staff.length
              ? res.staff
                  .map(
                    (s) => `<div class="review-row">
                      <div class="review-row-head">
                        <div class="review-row-main">
                          <div class="row gap-8 wrap">
                            <b>${escapeHtml(s.displayName)}</b>
                            <span class="badge ${s.role === 'doctor' ? 'badge-done' : 'badge-confirmed'}">${escapeHtml(s.roleLabel)}</span>
                            ${s.active ? '' : '<span class="badge badge-no_show">غیرفعال</span>'}
                            ${s.twoFactorEnabled ? '<span class="badge badge-pending">🔐 دو مرحله‌ای</span>' : ''}
                          </div>
                          <div class="text-xs muted" style="margin-top:4px" dir="ltr">${escapeHtml(s.username)}</div>
                        </div>
                        <div class="row-actions">
                          <button class="btn btn-sm btn-soft" data-2fa="${s.id}">🔐 کلید ورود</button>
                          <button class="btn btn-sm btn-ghost" data-toggle="${s.id}" data-active="${s.active ? '1' : '0'}">${s.active ? 'غیرفعال کن' : 'فعال کن'}</button>
                          <button class="btn btn-sm btn-ghost btn-icon" data-del-staff="${s.id}" title="حذف">${icon('trash')}</button>
                        </div>
                      </div>
                    </div>`
                  )
                  .join('')
              : emptyState('کاربری جز رمز اصلی مطب ثبت نشده است.', 'user')
          }</div>
        </div>`;

      $('#staffAdd', host).addEventListener('click', () => addModal(load));
      host.querySelectorAll('[data-2fa]').forEach((btn) =>
        btn.addEventListener('click', async () => {
          try {
            const res = await api.post(`/api/admin/staff/${btn.dataset['2fa']}/2fa`, {});
            openModal({
              title: '🔐 کلید ورود دومرحله‌ای',
              width: '520px',
              body: el('div', {
                html: `<p class="field-hint">این کلید را در اپ Google Authenticator (یا مشابه) به‌صورت دستی وارد کنید. پس از ذخیره، هنگام ورود این کاربر کد ۶ رقمی هم پرسیده می‌شود.</p>
                  <div class="box" style="direction:ltr;text-align:center;font-size:16px;letter-spacing:.1em;margin-top:10px">${escapeHtml(res.secret)}</div>
                  <p class="text-xs muted" style="margin-top:10px;direction:ltr;text-align:left;overflow-wrap:anywhere">${escapeHtml(res.otpauth)}</p>`,
              }),
            });
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        })
      );
      host.querySelectorAll('[data-toggle]').forEach((btn) =>
        btn.addEventListener('click', async () => {
          try {
            await api.patch(`/api/admin/staff/${btn.dataset.toggle}`, { active: btn.dataset.active !== '1' });
            toast('وضعیت کاربر تغییر کرد.', 'success');
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        })
      );
      host.querySelectorAll('[data-del-staff]').forEach((btn) =>
        btn.addEventListener('click', async () => {
          const yes = await confirmDialog({ title: 'حذف کاربر', message: 'این کاربر دیگر نمی‌تواند وارد پنل شود.', confirmText: 'حذف کن' });
          if (!yes) return;
          try {
            await api.del(`/api/admin/staff/${btn.dataset.delStaff}`);
            toast('کاربر حذف شد.', 'success');
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        })
      );
    } catch (err) {
      host.innerHTML = emptyState(err.message, 'alert');
    }
  };

  const addModal = (onDone) => {
    const body = el('div', {
      html: `<div class="form-grid">
        <div class="field"><label>نام کاربری (انگلیسی)</label><input class="input" id="stUser" dir="ltr" style="text-align:left" placeholder="reception" /></div>
        <div class="field"><label>نام نمایشی</label><input class="input" id="stName" placeholder="منشی مطب" /></div>
        <div class="field"><label>رمز عبور (حداقل ۸ کاراکتر)</label><input class="input" id="stPass" type="password" dir="ltr" style="text-align:left" /></div>
        <div class="field"><label>نقش</label><select class="select" id="stRole">
          <option value="nurse">منشی — دسترسی محدود</option>
          <option value="doctor">پزشک — دسترسی کامل</option>
        </select></div>
      </div>`,
    });
    const modal = openModal({
      title: 'کاربر جدید پنل',
      body,
      width: '480px',
      footer: [
        el('button', {
          class: 'btn btn-primary',
          text: 'افزودن',
          onClick: async (event) => {
            const btn = event.currentTarget;
            setBusy(btn, true, '…');
            try {
              await api.post('/api/admin/staff', {
                username: body.querySelector('#stUser').value.trim(),
                displayName: body.querySelector('#stName').value.trim(),
                password: body.querySelector('#stPass').value,
                role: body.querySelector('#stRole').value,
              });
              toast('کاربر افزوده شد. 👤', 'success');
              modal.close();
              onDone();
            } catch (err) {
              toast(err.message, 'error');
              setBusy(btn, false);
            }
          },
        }),
        el('button', { class: 'btn btn-ghost', text: 'انصراف', onClick: () => modal.close() }),
      ],
    });
  };

  await load();
}

/* ═══ بکاپ ═════════════════════════════════════════════════════════════ */
export async function renderBackups(host, ctx = {}) {
  ctx.setSub?.('پشتیبان‌گیری روزانه از دیتابیس مطب');

  const load = async () => {
    host.innerHTML = `<div class="skeleton" style="height:220px"></div>`;
    try {
      const res = await api.get('/api/admin/backups');
      const stats = res.stats;
      host.innerHTML = `
        <div class="card card-pad">
          <div class="card-head">
            <div class="card-title">پشتیبان‌ها (${fa(stats.count)})</div>
            <div class="row gap-8">
              <button class="btn btn-primary btn-sm" id="backupNow">${icon('download')} بکاپ همین حالا</button>
              <button class="btn btn-ghost btn-icon" id="backupRefresh" title="به‌روزرسانی">${icon('refresh')}</button>
            </div>
          </div>
          <p class="field-hint">
            بکاپ هر روز خودکار گرفته می‌شود. فایل‌ها در پوشهٔ <code>data/backups</code> ذخیره می‌شوند و برای
            بازیابی کافی است سرور را ببندید و فایل بکاپ را به‌جای <code>data/clinic.db</code> بگذارید.
            ${stats.latest ? `آخرین بکاپ: ${escapeHtml(new Date(stats.latest.createdAt).toLocaleString('fa-IR'))}` : 'هنوز بکاپی گرفته نشده است.'}
          </p>
          <div class="stack gap-8" style="margin-top:12px">
            ${
              res.backups.length
                ? res.backups
                    .map(
                      (b) => `<div class="attachment-row">
                        <div style="flex:1"><div class="att-title">${escapeHtml(b.name)}</div>
                        <div class="text-xs muted">${escapeHtml(new Date(b.createdAt).toLocaleString('fa-IR'))} • ${fa(Math.round(b.size / 1024))} کیلوبایت</div></div>
                        <a class="btn btn-sm btn-ghost" href="/api/admin/backups/${encodeURIComponent(b.name)}" download>دانلود</a>
                      </div>`
                    )
                    .join('')
                : '<p class="text-xs muted">فایلی وجود ندارد.</p>'
            }
          </div>
        </div>`;

      $('#backupNow', host).addEventListener('click', async (event) => {
        const btn = event.currentTarget;
        setBusy(btn, true, 'در حال بکاپ‌گیری…');
        try {
          await api.post('/api/admin/backups', {});
          toast('بکاپ گرفته شد. 💾', 'success');
          load();
        } catch (err) {
          toast(err.message, 'error');
          setBusy(btn, false);
        }
      });
      $('#backupRefresh', host).addEventListener('click', load);
    } catch (err) {
      host.innerHTML = emptyState(err.message, 'alert');
    }
  };

  await load();
}

/* ═══ گالری مطب ════════════════════════════════════════════════════════ */
export async function renderGallery(host, ctx = {}) {
  ctx.setSub?.('تصاویر مطب برای نمایش در سایت (نیازمند رضایت بیمار)');

  const load = async () => {
    host.innerHTML = `<div class="skeleton" style="height:220px"></div>`;
    try {
      const res = await api.get('/api/admin/attachments?kind=gallery');
      host.innerHTML = `
        <div class="card card-pad">
          <div class="card-title">افزودن تصویر به گالری</div>
          <p class="field-hint">
            فقط تصویر (JPG/PNG/WebP) تا ۵ مگابایت. برای انتشار در سایت، «رضایت بیمار» و «نمایش عمومی» را روشن کنید.
          </p>
          <div class="upload-row" style="margin-top:10px">
            <input class="input" type="file" id="galFile" accept="image/*" aria-label="انتخاب تصویر گالری" />
            <input class="input" id="galTitle" maxlength="80" placeholder="عنوان تصویر" aria-label="عنوان تصویر گالری" />
            <button class="btn btn-primary btn-sm" id="galUpload">${icon('plus')} افزودن</button>
          </div>
        </div>
        <div class="card card-pad" style="margin-top:16px">
          <div class="card-title">تصاویر گالری (${fa(res.attachments.length)})</div>
          <div class="gallery-admin" id="galList" style="margin-top:12px">
            ${
              res.attachments.length
                ? res.attachments
                    .map(
                      (a) => `<div class="review-row" style="margin:0">
                        <div class="review-row-head">
                          <div class="row gap-10" style="align-items:center">
                            <img class="attachment-thumb" src="${escapeHtml(a.url)}" alt="${escapeHtml(a.title)}" />
                            <div>
                              <b>${escapeHtml(a.title)}</b>
                              <div class="text-xs muted">${fa(Math.round(a.size / 1024))} کیلوبایت</div>
                            </div>
                          </div>
                          <div class="row-actions">
                            <button class="btn btn-sm ${a.published ? 'btn-success' : 'btn-soft'}" data-pub="${a.id}" data-value="${a.published ? '0' : '1'}">${a.published ? 'منتشر شده' : 'منتشر کن'}</button>
                            <button class="btn btn-sm ${a.consent ? 'btn-success' : 'btn-soft'}" data-consent="${a.id}" data-value="${a.consent ? '0' : '1'}">${a.consent ? 'رضایت ✓' : 'رضایت؟'}</button>
                            <button class="btn btn-sm btn-ghost btn-icon" data-del-gal="${a.id}" title="حذف">${icon('trash')}</button>
                          </div>
                        </div>
                      </div>`
                    )
                    .join('')
                : emptyState('تصویری در گالری نیست.', 'file')
            }
          </div>
        </div>`;

      const patch = async (id, payload) => {
        try {
          await api.patch(`/api/admin/attachments/${id}`, payload);
          load();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
      host.querySelectorAll('[data-pub]').forEach((b) =>
        b.addEventListener('click', () => patch(b.dataset.pub, { published: b.dataset.value === '1' }))
      );
      host.querySelectorAll('[data-consent]').forEach((b) =>
        b.addEventListener('click', () => patch(b.dataset.consent, { consent: b.dataset.value === '1' }))
      );
      host.querySelectorAll('[data-del-gal]').forEach((b) =>
        b.addEventListener('click', async () => {
          const yes = await confirmDialog({ title: 'حذف تصویر', message: 'این تصویر از گالری حذف شود؟', confirmText: 'حذف کن' });
          if (!yes) return;
          try {
            await api.del(`/api/admin/attachments/${b.dataset.delGal}`);
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        })
      );

      $('#galUpload', host).addEventListener('click', async (event) => {
        const btn = event.currentTarget;
        const file = $('#galFile', host).files?.[0];
        if (!file) return toast('ابتدا تصویر را انتخاب کنید.', 'warn');
        if (file.size > 5 * 1024 * 1024) return toast('حجم تصویر باید کمتر از ۵ مگابایت باشد.', 'warn');
        const title = $('#galTitle', host).value.trim() || file.name;
        setBusy(btn, true, 'در حال ارسال…');
        try {
          const params = new URLSearchParams({ kind: 'gallery', title, name: file.name, consent: '1', published: '1' });
          const res = await fetch(`/api/admin/attachments?${params.toString()}`, {
            method: 'POST',
            headers: { 'Content-Type': file.type || 'image/jpeg', 'X-Requested-With': 'fetch' },
            body: file,
            credentials: 'same-origin',
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || data?.ok === false) throw new Error(data?.error || 'ارسال تصویر ناموفق بود.');
          toast('تصویر به گالری اضافه شد. 🖼️', 'success');
          load();
        } catch (err) {
          toast(err.message, 'error');
          setBusy(btn, false);
        }
      });
    } catch (err) {
      host.innerHTML = emptyState(err.message, 'alert');
    }
  };

  await load();
}

/* ═══ اعلان زندهٔ نوبت تازه (SSE) ══════════════════════════════════════ */
let eventSource = null;

export function startLiveNotifications({ onEvent: handler } = {}) {
  if (eventSource) eventSource.close();
  if (typeof EventSource === 'undefined') return;
  try {
    eventSource = new EventSource('/api/admin/events');
    eventSource.addEventListener('appointment.created', (event) => {
      let payload = {};
      try {
        payload = JSON.parse(event.data);
      } catch {
        payload = {};
      }
      handler?.(payload);
    });
    eventSource.onerror = () => {
      /* اتصال دوباره خودکار برقرار می‌شود */
    };
  } catch {
    /* مرورگر پشتیبانی نمی‌کند */
  }
}

export function stopLiveNotifications() {
  if (eventSource) eventSource.close();
  eventSource = null;
}
