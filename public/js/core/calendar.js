/** تقویم ماهانهٔ شمسی (قابل استفاده در سایت و پنل مدیریت) */
import {
  MONTHS,
  WEEKDAYS_SHORT,
  jalaliMonthGrid,
  toGregorian,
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

  function render() {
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
        cell.dataset.date = iso;
        cell.setAttribute('aria-label', formatJalaliNumeric(state.jy, state.jm, day));

        const num = document.createElement('span');
        num.textContent = toPersianDigits(day);
        cell.append(num);

        if (iso === state.today) cell.classList.add('is-today');

        let dots = '';
        if (info) {
          if (!info.open) {
            cell.classList.add('is-closed');
            cell.title = info.closedReason || 'تعطیل';
          } else if (info.counts) {
            const free = info.counts.free;
            if (free === 0) {
              cell.classList.add('is-disabled');
              cell.title = 'تکمیل شده';
              dots = '<span class="dot muted"></span>';
            } else {
              dots = free > 3 ? '<span class="dot"></span>' : '<span class="dot warn"></span>';
              cell.title = `${toPersianDigits(free)} نوبت آزاد`;
            }
          }
        }

        if (!inRange(iso) || info?.isPast) {
          cell.classList.add('is-disabled');
          cell.disabled = true;
        }

        if (iso === state.selected) cell.classList.add('is-selected');

        if (dots) {
          const row = document.createElement('span');
          row.className = 'dot-row';
          row.innerHTML = dots;
          cell.append(row);
        }

        cell.addEventListener('click', () => {
          if (cell.disabled) return;
          state.selected = iso;
          state.onSelect(iso, info);
          render();
        });

        grid.append(cell);
      }
    }

    host.append(head, grid);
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
    state.selected = null;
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