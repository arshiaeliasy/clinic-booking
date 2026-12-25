/** تقویم ماهانهٔ شمسی (قابل استفاده در سایت و پنل مدیریت) */
import {
  MONTHS,
  WEEKDAYS_SHORT,
  jalaliMonthGrid,
  toGregorian,
  toJalali,
  addDaysISO,
  formatJalaliNumeric,
  toPersianDigits,
} from '/js/lib/jalali.js';

const pad = (n) => String(n).padStart(2, '0');

export function isoFromJalali(jy, jm, jd) {
  const g = toGregorian(jy, jm, jd);
  return `${g.gy}-${pad(g.gm)}-${pad(g.gd)}`;
}

/**
 * @param {HTMLElement} host
 * @param {object} options {jy, jm, selected, today, min, max, data:Map, onSelect, onMonthChange}
 */
export function createCalendar(host, options = {}) {
  const state = {
    jy: options.jy,
    jm: options.jm,
    selected: options.selected || null,
    today: options.today,
    min: options.min || null,
    max: options.max || null,
    data: options.data || new Map(),
    onSelect: options.onSelect || (() => {}),
    onMonthChange: options.onMonthChange || (() => {}),
  };

  host.classList.add('calendar');

  function inRange(iso) {
    if (state.min && iso < state.min) return false;
    if (state.max && iso > state.max) return false;
    return true;
  }

  function render(focusOverride = null) {
    const active = document.activeElement;
    const focusDate = focusOverride !== null ? focusOverride : host.contains(active) ? active?.dataset?.date : null;
    const focusNav = host.contains(active) && active?.matches('[aria-label="ماه قبل"], [aria-label="ماه بعد"]')
      ? active.getAttribute('aria-label')
      : null;

    host.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'calendar-head';

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'btn btn-ghost btn-icon';
    prev.setAttribute('aria-label', 'ماه قبل');
    prev.innerHTML = '<svg class="icon"><use href="#i-chevron-right"/></svg>';
    prev.addEventListener('click', () => goMonth(-1));

    const title = document.createElement('div');
    title.className = 'calendar-title';
    title.textContent = `${MONTHS[state.jm - 1]} ${toPersianDigits(state.jy)}`;

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'btn btn-ghost btn-icon';
    next.setAttribute('aria-label', 'ماه بعد');
    next.innerHTML = '<svg class="icon"><use href="#i-chevron-left"/></svg>';
    next.addEventListener('click', () => goMonth(1));

    head.append(prev, title, next);

    const grid = document.createElement('div');
    grid.className = 'calendar-grid';

    for (const wd of WEEKDAYS_SHORT) {
      const cell = document.createElement('div');
      cell.className = 'calendar-weekday';
      cell.textContent = wd;
      grid.append(cell);
    }

    const weeks = jalaliMonthGrid(state.jy, state.jm);
    const dayCells = [];
    for (const week of weeks) {
      for (const day of week) {
        // خانه‌های خالی ماه، تزئینی هستند و نباید دکمهٔ بی‌نام باشند
        if (!day) {
          const blank = document.createElement('div');
          blank.className = 'calendar-day is-empty';
          blank.setAttribute('aria-hidden', 'true');
          grid.append(blank);
          continue;
        }

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'calendar-day';

        const iso = isoFromJalali(state.jy, state.jm, day);
        const info = state.data.get(iso);
        const dateLabel = formatJalaliNumeric(state.jy, state.jm, day);
        const reasons = [];
        cell.dataset.date = iso;
        cell.setAttribute('aria-pressed', String(iso === state.selected));
        cell.tabIndex = -1;

        const num = document.createElement('span');
        num.textContent = toPersianDigits(day);
        cell.append(num);

        if (iso === state.today) {
          cell.classList.add('is-today');
          cell.setAttribute('aria-current', 'date');
          reasons.push('امروز');
        }

        let dots = '';
        if (info) {
          if (!info.open) {
            cell.classList.add('is-closed');
            cell.title = info.closedReason || 'تعطیل';
            reasons.push(`تعطیل: ${cell.title}`);
          } else if (info.counts) {
            const free = info.counts.free;
            if (free === 0) {
              cell.classList.add('is-disabled');
              cell.title = 'تکمیل شده';
              reasons.push('تکمیل شده؛ برای مشاهدهٔ وضعیت قابل انتخاب است');
              dots = '<span class="dot muted"></span>';
            } else {
              dots = free > 3 ? '<span class="dot"></span>' : '<span class="dot warn"></span>';
              cell.title = `${toPersianDigits(free)} نوبت آزاد`;
              reasons.push(cell.title);
            }
          }
        }

        if (!inRange(iso) || info?.isPast) {
          cell.classList.add('is-disabled');
          cell.disabled = true;
          reasons.push(info?.isPast ? 'تاریخ گذشته و غیرقابل انتخاب' : 'خارج از بازهٔ نوبت‌دهی و غیرقابل انتخاب');
        }

        if (iso === state.selected) {
          cell.classList.add('is-selected');
          reasons.push('انتخاب شده');
        }
        cell.setAttribute('aria-label', [dateLabel, ...reasons].join('، '));

        if (dots) {
          const row = document.createElement('span');
          row.className = 'dot-row';
          row.innerHTML = dots;
          cell.append(row);
        }

        cell.addEventListener('click', () => {
          if (cell.disabled) return;
          state.selected = iso;
          state.focusDate = iso;
          state.onSelect(iso, info);
          render();
        });

        grid.append(cell);
        dayCells.push(cell);
      }
    }

    const enabledDays = dayCells.filter((cell) => !cell.disabled);
    const preferredDate = focusDate || state.focusDate;
    const tabStop =
      enabledDays.find((cell) => cell.dataset.date === preferredDate) ||
      enabledDays.find((cell) => cell.dataset.date === state.selected) ||
      enabledDays.find((cell) => cell.dataset.date === state.today) ||
      enabledDays[0];
    if (tabStop) tabStop.tabIndex = 0;

    grid.addEventListener('keydown', (event) => {
      const cell = event.target.closest('[data-date]');
      if (!cell) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (!cell.disabled) cell.click();
        return;
      }
      const moves = { ArrowRight: -1, ArrowLeft: 1, ArrowUp: -7, ArrowDown: 7 };
      const isHome = event.key === 'Home';
      const isEnd = event.key === 'End';
      if (!(event.key in moves) && !isHome && !isEnd) return;
      event.preventDefault();

      const from = cell.dataset.date;
      let targetIso;
      if (isHome || isEnd) {
        const weekday = (new Date(`${from}T00:00:00Z`).getUTCDay() + 1) % 7;
        targetIso = addDaysISO(from, isHome ? -weekday : 6 - weekday);
      } else {
        targetIso = addDaysISO(from, moves[event.key]);
      }
      const skip = isHome ? -1 : isEnd ? 1 : moves[event.key];

      // فوکوس روی روزهای غیرفعال نمی‌ایستد و تغییر ماه، انتخاب را تغییر نمی‌دهد.
      for (let count = 0; count < 370 && targetIso; count += 1) {
        if (!inRange(targetIso) || state.data.get(targetIso)?.isPast) {
          const nextIso = addDaysISO(targetIso, skip);
          if ((state.min && nextIso < state.min) || (state.max && nextIso > state.max)) return;
          targetIso = nextIso;
          continue;
        }
        const j = toJalali(...targetIso.split('-').map(Number));
        state.focusDate = targetIso;
        if (j.jy !== state.jy || j.jm !== state.jm) {
          state.jy = j.jy;
          state.jm = j.jm;
          render(targetIso);
          state.onMonthChange({ jy: j.jy, jm: j.jm });
        }
        const target = host.querySelector(`[data-date="${targetIso}"]`);
        if (target) {
          dayCells.forEach((dayCell) => { dayCell.tabIndex = dayCell === target ? 0 : -1; });
          target.focus({ preventScroll: true });
        }
        return;
      }
    });

    host.append(head, grid);

    if (focusDate) {
      const replacement = Array.from(host.querySelectorAll('[data-date]')).find((node) => node.dataset.date === focusDate && !node.disabled);
      const fallback = host.querySelector('[data-date]:not(:disabled), [aria-label="ماه قبل"], [aria-label="ماه بعد"]');
      (replacement || fallback)?.focus({ preventScroll: true });
    } else if (focusNav) {
      const buttons = Array.from(host.querySelectorAll('[aria-label="ماه قبل"], [aria-label="ماه بعد"]'));
      (buttons.find((node) => node.getAttribute('aria-label') === focusNav) || buttons[0])?.focus({ preventScroll: true });
    }
  }

  function goMonth(delta) {
    let jm = state.jm + delta;
    let jy = state.jy;
    if (jm < 1) {
      jm = 12;
      jy -= 1;
    } else if (jm > 12) {
      jm = 1;
      jy += 1;
    }
    state.jy = jy;
    state.jm = jm;
    render();
    state.onMonthChange({ jy, jm });
  }

  render();

  return {
    render,
    goMonth,
    getState: () => ({ ...state }),
    setData(data) {
      state.data = data;
      render();
    },
    setSelected(iso) {
      state.selected = iso;
      state.focusDate = iso;
      render();
    },
    setBounds({ min, max }) {
      state.min = min;
      state.max = max;
      render();
    },
    goToMonth(jy, jm) {
      state.jy = jy;
      state.jm = jm;
      render();
    },
  };
}
