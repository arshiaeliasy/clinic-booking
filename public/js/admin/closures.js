/** تعطیلی‌ها و مرخصی‌ها: بستن کل روز یا بازهٔ ساعتی */
import { api, query } from '../core/api.js';
import { $, fa, icon, toast, escapeHtml, setBusy, confirmDialog } from '../core/ui.js';
import { todayISO, longLabel, jalaliOf, emptyState } from './shared.js';
import { createCalendar } from '../core/calendar.js';
import { addDaysISO } from '/js/lib/jalali.js';

const view = { date: todayISO() };

export async function renderClosures(host, ctx = {}) {
  ctx.setSub?.('بستن روز یا بازهٔ زمانی برای تعطیلی و مرخصی');
  if (ctx.query?.date) view.date = ctx.query.date;

  const j = jalaliOf(view.date);

  host.innerHTML = `
    <div class="settings-grid">
      <div class="card card-pad">
        <div class="card-title" style="margin-bottom:14px">بستن زمان مطب</div>

        <div class="form-section-title">روز مورد نظر</div>
        <div id="closureCalendar" style="padding:12px;border:1px solid var(--line);border-radius:14px;background:var(--neutral-soft)"></div>
        <div class="selected-day" style="margin-top:12px">
          <b id="selectedDayLabel">${escapeHtml(longLabel(view.date))}</b>
        </div>

        <label class="check" style="margin-block:12px">
          <input type="checkbox" id="wholeDay" checked />
          کل روز تعطیل باشد
        </label>

        <div class="form-grid" id="timeRange" style="opacity:.45;pointer-events:none">
          <div class="field">
            <label>از ساعت</label>
            <input class="input" type="time" id="fromTime" value="16:00" />
          </div>
          <div class="field">
            <label>تا ساعت</label>
            <input class="input" type="time" id="toTime" value="18:00" />
          </div>
        </div>

        <div class="field" style="margin-top:12px">
          <label>دلیل</label>
          <input class="input" id="reason" placeholder="مثلاً مرخصی پزشک، تعطیل رسمی، جلسه" value="تعطیلی مطب" />
        </div>

        <button class="btn btn-primary btn-block" id="saveClosure" style="margin-top:16px">
          ${icon('ban')} ثبت تعطیلی
        </button>
        <p class="field-hint" style="margin-top:10px">
          نوبت‌های موجود در بازهٔ بسته‌شده لغو نمی‌شوند؛ در صورت نیاز آن‌ها را جداگانه جابه‌جا کنید.
        </p>
      </div>

      <div class="card card-pad">
        <div class="card-head">
          <div class="card-title">تعطیلی‌های پیش رو</div>
          <button class="btn btn-ghost btn-icon" id="refreshClosures" title="به‌روزرسانی">${icon('refresh')}</button>
        </div>
        <div id="closuresList">${'<div class="skeleton" style="height:48px;margin-bottom:8px"></div>'.repeat(4)}</div>
      </div>
    </div>`;

  const calendar = createCalendar($('#closureCalendar', host), {
    jy: j.jy,
    jm: j.jm,
    today: todayISO(),
    min: addDaysISO(todayISO(), -90),
    max: addDaysISO(todayISO(), 180),
    selected: view.date,
    onSelect: (iso) => {
      view.date = iso;
      $('#selectedDayLabel', host).textContent = longLabel(iso);
    },
    onMonthChange: () => {},
  });

  $('#wholeDay', host).addEventListener('change', (e) => {
    const range = $('#timeRange', host);
    range.style.opacity = e.target.checked ? '.45' : '1';
    range.style.pointerEvents = e.target.checked ? 'none' : 'auto';
  });

  $('#saveClosure', host).addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const wholeDay = $('#wholeDay', host).checked;
    const payload = {
      date: view.date,
      wholeDay,
      reason: $('#reason', host).value.trim(),
      ...(wholeDay ? {} : { start: $('#fromTime', host).value, end: $('#toTime', host).value }),
    };

    setBusy(btn, true, 'در حال ثبت…');
    try {
      const res = await api.post('/api/admin/closures', payload);
      toast(
        res.warning || `تعطیلی برای ${longLabel(view.date)} ثبت شد.`,
        res.warning ? 'warn' : 'success',
        6000
      );
      loadList();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  $('#refreshClosures', host).addEventListener('click', () => loadList());

  const loadList = async () => {
    const list = $('#closuresList', host);
    try {
      const res = await api.get(`/api/admin/closures${query({ from: addDaysISO(todayISO(), -30), to: addDaysISO(todayISO(), 180) })}`);
      if (!res.closures.length) {
        list.innerHTML = emptyState('تعطیلی ثبت نشده است.', 'ban');
        return;
      }
      list.innerHTML = res.closures
        .map(
          (c) => `
          <div class="tl-row" style="grid-template-columns:1fr auto">
            <div>
              <div class="cell-strong" style="font-size:13px">${escapeHtml(c.label)}</div>
              <div class="text-xs muted">
                ${c.wholeDay ? 'کل روز' : `از ${fa(c.start)} تا ${fa(c.end)}`}
                ${c.reason ? ` — ${escapeHtml(c.reason)}` : ''}
              </div>
            </div>
            <button class="btn btn-sm btn-danger btn-icon" data-del="${c.id}" aria-label="حذف">${icon('trash')}</button>
          </div>`
        )
        .join('');

      list.querySelectorAll('[data-del]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const yes = await confirmDialog({
            title: 'حذف تعطیلی',
            message: 'این بازه دوباره باز شود و امکان رزرو نوبت در آن فراهم شود؟',
            confirmText: 'بله',
            danger: false,
          });
          if (!yes) return;
          try {
            await api.del(`/api/admin/closures/${btn.dataset.del}`);
            toast('تعطیلی حذف شد.', 'success');
            loadList();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      list.innerHTML = emptyState(err.message, 'alert');
    }
  };

  await loadList();
}