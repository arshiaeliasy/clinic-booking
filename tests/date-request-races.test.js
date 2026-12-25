import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const DAY_MS = 24 * 60 * 60 * 1000;
const addDays = (iso, days) => new Date(`${iso}T00:00:00Z`).getTime() + days * DAY_MS;
const toISO = (timestamp) => new Date(timestamp).toISOString().slice(0, 10);
const A = toISO(Date.now() + 2 * DAY_MS);
const B = toISO(addDays(A, 1));

function monthBounds(iso, offset = 0) {
  const [year, month] = iso.split('-').map(Number);
  const start = Date.UTC(year, month - 1 + offset, 1);
  return { first: toISO(start), last: toISO(Date.UTC(year, month + offset, 0)) };
}

const MONTH_1 = monthBounds(A);
const MONTH_2 = monthBounds(A, 1);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

class FakeNode {
  constructor(tag = 'div', attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.controls = new Map();
    this.listeners = new Map();
    this.dataset = {};
    this.value = '';
    this.textContent = '';
    this.disabled = false;
    this.className = '';
    this._innerHTML = '';
    this.classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => this.classes.add(name)),
      remove: (...names) => names.forEach((name) => this.classes.delete(name)),
      toggle: (name, force) => {
        const enabled = force ?? !this.classes.has(name);
        if (enabled) this.classes.add(name);
        else this.classes.delete(name);
        return enabled;
      },
      contains: (name) => this.classes.has(name),
    };
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'class') this.className = value;
      else if (key === 'html') this.innerHTML = value;
      else if (key === 'text') this.textContent = value;
      else if (key === 'id') this.id = value;
      else if (key.startsWith('on') && typeof value === 'function') {
        this.addEventListener(key.slice(2).toLowerCase(), value);
      } else this[key] = value;
    }
  }

  set innerHTML(value) {
    this._innerHTML = value;
    if (value === '') this.children = [];
  }

  get innerHTML() {
    return this._innerHTML;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  async dispatch(type) {
    const event = { currentTarget: this, target: this, preventDefault() {} };
    for (const listener of this.listeners.get(type) || []) await listener(event);
  }

  append(...nodes) {
    for (const node of nodes) {
      if (!(node instanceof FakeNode)) continue;
      node.parentNode = this;
      this.children.push(node);
    }
  }

  querySelector(selector) {
    if (this.controls.has(selector)) return this.controls.get(selector);
    const id = selector.startsWith('#') ? selector.slice(1) : null;
    for (const child of this.children) {
      if (id && child.id === id) return child;
      const match = child.querySelector(selector);
      if (match) return child === match ? match : match;
    }
    return null;
  }

  querySelectorAll(selector) {
    const className = selector.startsWith('.') ? selector.slice(1) : null;
    const matches = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (className && (child.className.split(' ').includes(className) || child.classes.has(className))) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }

  focus() {}
  scrollIntoView() {}
  setAttribute() {}
  removeAttribute() {}
  closest() { return null; }
}

function day(date, start, label = date) {
  return {
    date,
    label,
    open: true,
    counts: { booked: 0, free: 1 },
    slots: [{ start, time: `${Math.floor(start / 60)}:00`, end: start + 20, status: 'free' }],
  };
}

async function loadModule(relativePath, stubs, { main = false } = {}) {
  let source = await readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8');
  if (main) {
    source = source.replace(/\ninit\(\);\s*$/, '');
    assert.ok(!/\ninit\(\);\s*$/.test(source), 'production init must be disabled only in the VM copy');
  }
  source += '\n' + (main
    ? 'globalThis.__test = { state, loadDay, loadMonth, applyDay };'
    : '');

  const context = vm.createContext({
    console,
    setImmediate,
    setTimeout,
    clearTimeout,
    URLSearchParams,
    Intl,
    Date,
    document: stubs.document,
    window: stubs.window || { matchMedia: () => ({ matches: true }) },
    navigator: {},
  });
  const module = new vm.SourceTextModule(source, {
    context,
    identifier: relativePath,
  });
  await module.link(async (specifier) => {
    const exports = stubs.modules[specifier];
    assert.ok(exports, `unexpected production import: ${specifier}`);
    const names = Object.keys(exports);
    return new vm.SyntheticModule(names, function initialize() {
      for (const name of names) this.setExport(name, exports[name]);
    }, { context, identifier: specifier });
  });
  await module.evaluate();
  return { namespace: module.namespace, context };
}

function commonUi(nodes, toasts) {
  const $ = (selector, root) => root ? root.querySelector(selector) : nodes.get(selector) || null;
  return {
    $,
    $$: (selector, root) => root?.querySelectorAll(selector) || [],
    el: (tag, attrs) => new FakeNode(tag, attrs),
    fa: String,
    en: String,
    icon: () => '',
    toast: (...args) => toasts.push(args),
    statusBadge: String,
    setBusy: (button, busy) => { button.disabled = busy; },
    copyText: async () => {},
    confirmDialog: async () => true,
    initReveal: () => {},
    escapeHtml: (value) => String(value ?? ''),
  };
}

async function publicHarness() {
  const requests = [];
  const toasts = [];
  const nodes = new Map();
  const node = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, new FakeNode());
    return nodes.get(selector);
  };
  for (const selector of ['#slotTitle', '#slotsHost', '#slotMeta', '#sumDay', '#sumTime', '#sumDuration', '#submitBooking']) node(selector);
  const calendarState = { jy: 1404, jm: 1 };
  const calendarCalls = [];
  const calendar = {
    getState: () => ({ ...calendarState }),
    setData: (data) => calendarCalls.push(data),
    setSelected: () => {},
    goToMonth: (jy, jm) => Object.assign(calendarState, { jy, jm }),
  };
  const api = {
    get: (path) => {
      const request = { path, ...deferred() };
      requests.push(request);
      return request.promise;
    },
    post: async () => { throw new Error('not used'); },
  };
  const document = {
    querySelector: (selector) => node(selector),
    getElementById: (id) => node(`#${id}`),
    activeElement: null,
  };
  const starts = { 1: MONTH_1.first, 2: MONTH_2.first };
  const ends = { 1: MONTH_1.last, 2: MONTH_2.last };
  const { context } = await loadModule('public/js/site/main.js', {
    document,
    modules: {
      '../core/api.js': {
        api,
        query: (params) => `?${new URLSearchParams(params)}`,
      },
      '../core/ui.js': commonUi(nodes, toasts),
      '../core/calendar.js': {
        createCalendar: () => calendar,
        isoFromJalali: (jy, jm, jd) => jd === 1 ? starts[jm] : ends[jm],
      },
      '../core/theme.js': { initTheme: () => {} },
      '../core/fx.js': { initFx: () => {}, confetti: () => {}, popIn: () => {}, countUp: () => {} },
      './account.js': { initAccount: async () => {}, currentPatient: () => null },
      './reviews.js': { initReviews: () => {} },
      '/js/lib/jalali.js': {
        toJalali: () => ({ jy: 1404, jm: 1 }),
        addDaysISO: (iso) => iso,
        formatJalaliLong: (iso) => iso,
        jalaliMonthLength: () => 31,
        WEEKDAYS: [],
      },
    },
  }, { main: true });
  const { state, loadDay, loadMonth } = context.__test;
  state.today = MONTH_1.first;
  state.maxDate = MONTH_2.last;
  state.calendar = calendar;
  return {
    state,
    loadDay,
    loadMonth,
    requests,
    toasts,
    nodes,
    calendarState,
    calendarCalls,
    slotButtons: () => node('#slotsHost').children.at(-1)?.children || [],
  };
}

function findRequest(requests, fragment, occurrence = 0) {
  const matches = requests.filter((request) => request.path.includes(fragment));
  assert.ok(matches[occurrence], `missing request ${fragment} #${occurrence}: ${requests.map((r) => r.path).join(', ')}`);
  return matches[occurrence];
}

function firstSlotButton(h) {
  const [button] = h.slotButtons();
  assert.ok(button, 'a free slot button must be rendered before it is clicked');
  return button;
}

test('public day responses cannot overwrite a newer selected day or slot', async () => {
  const h = await publicHarness();
  const oldLoad = h.loadDay(A);
  const newLoad = h.loadDay(B);
  assert.equal(h.state.selectedDate, B);
  assert.equal(h.state.day, null);
  assert.equal(h.nodes.get('#slotTitle').textContent, 'در حال بارگذاری…');

  findRequest(h.requests, `date=${B}`).resolve({ day: day(B, 660, 'روز B') });
  await newLoad;
  assert.equal(h.state.day.label, 'روز B');
  await firstSlotButton(h).dispatch('click');
  assert.equal(h.state.selectedSlot.start, 660);

  findRequest(h.requests, `date=${A}`).resolve({ day: day(A, 600, 'روز A') });
  await oldLoad;
  assert.equal(h.state.selectedDate, B);
  assert.equal(h.state.day.label, 'روز B');
  assert.equal(h.state.selectedSlot.start, 660);
  assert.equal(h.nodes.get('#sumDay').textContent, 'روز B');
  assert.equal(firstSlotButton(h).title, '11:00');
  assert.equal(h.nodes.get('#slotTitle').textContent, 'ساعت‌های آزاد');
});

test('public duplicate day loads share one request and stale failures cannot clear loading', async () => {
  const h = await publicHarness();
  const oldLoad = h.loadDay(A);
  const duplicateLoad = h.loadDay(A);
  assert.equal(h.requests.length, 1, 'equivalent in-flight day request must be reused');
  const newLoad = h.loadDay(B);

  findRequest(h.requests, `date=${A}`).reject(new Error('خطای قدیمی'));
  await Promise.all([oldLoad, duplicateLoad]);
  assert.equal(h.toasts.length, 0);
  assert.equal(h.nodes.get('#slotTitle').textContent, 'در حال بارگذاری…');

  findRequest(h.requests, `date=${B}`).reject(new Error('خطای روز B'));
  await newLoad;
  assert.deepEqual(h.toasts.map(([message]) => message), ['خطای روز B']);
  assert.equal(h.state.day, null);
  assert.equal(h.state.selectedSlot, null);
  assert.equal(h.nodes.get('#slotTitle').textContent, 'ساعت‌های آزاد');

  const retry = h.loadDay(B);
  assert.equal(h.requests.length, 3, 'a settled request is not deduplicated');
  findRequest(h.requests, `date=${B}`, 1).resolve({ day: day(B, 660) });
  await retry;
});

test('public changing days clears the previous day before the response arrives', async () => {
  const h = await publicHarness();
  const initial = h.loadDay(A);
  findRequest(h.requests, `date=${A}`).resolve({ day: day(A, 600, 'روز A') });
  await initial;
  await firstSlotButton(h).dispatch('click');
  assert.equal(h.state.selectedSlot.start, 600);

  const changed = h.loadDay(B);
  assert.equal(h.state.day, null);
  assert.equal(h.state.selectedSlot, null);
  assert.equal(h.nodes.get('#submitBooking').disabled, true);
  assert.equal(h.slotButtons().length, 0);
  findRequest(h.requests, `date=${B}`).resolve({ day: day(B, 660) });
  await changed;
});

test('public month responses update only the current view and deduplicate in-flight loads', async () => {
  const h = await publicHarness();
  const oldMonth = h.loadMonth(1404, 1);
  h.calendarState.jm = 2;
  const currentMonth = h.loadMonth(1404, 2);
  const duplicate = h.loadMonth(1404, 2);
  assert.equal(h.requests.length, 2);

  const monthDay = toISO(addDays(MONTH_2.first, 1));
  findRequest(h.requests, `from=${MONTH_2.first}`).resolve({ days: [day(monthDay, 660)] });
  await Promise.all([currentMonth, duplicate]);
  assert.equal(h.calendarCalls.length, 1);
  assert.equal(h.calendarCalls[0].has(monthDay), true);

  findRequest(h.requests, `from=${MONTH_1.first}`).reject(new Error('ماه قدیمی'));
  await oldMonth;
  assert.equal(h.calendarCalls.length, 1);
  assert.equal(h.toasts.length, 0);
});

function adminNode(tag, attrs = {}) {
  const node = new FakeNode(tag, attrs);
  if (attrs.html?.includes('id="mSlot"')) {
    for (const id of ['mSlot', 'mSlotHint', 'mFirst', 'mLast', 'mMobile', 'mAge', 'mComplaint', 'mNc', 'mType', 'mStatus', 'mNote']) {
      const control = new FakeNode(id === 'mSlot' || id === 'mType' || id === 'mStatus' ? 'select' : 'input');
      control.value = id === 'mType' ? 'visit' : id === 'mStatus' ? 'confirmed' : '';
      node.controls.set(`#${id}`, control);
    }
  }
  return node;
}

async function adminHarness() {
  const requests = [];
  const posts = [];
  const toasts = [];
  let calendarOptions;
  let modalApi;
  const api = {
    get: async (path) => {
      if (path === '/api/admin/settings') return { visitTypes: [{ key: 'visit', label: 'ویزیت' }] };
      const request = { path, ...deferred() };
      requests.push(request);
      return request.promise;
    },
    post: async (path, payload) => {
      posts.push({ path, payload });
      return { ok: true };
    },
  };
  const ui = commonUi(new Map(), toasts);
  ui.el = adminNode;
  ui.openModal = ({ body, footer, onClose }) => {
    let open = true;
    const box = new FakeNode();
    box.controls.set('#mSubmit', footer[0]);
    modalApi = {
      box,
      body,
      close: () => {
        if (!open) return;
        open = false;
        onClose?.();
      },
      get open() { return open; },
    };
    return modalApi;
  };
  const { namespace } = await loadModule('public/js/admin/shared.js', {
    document: { querySelector: () => null },
    modules: {
      '../core/api.js': { api, query: (params) => `?${new URLSearchParams(params)}` },
      '../core/ui.js': { ...ui, STATUS_META: {} },
      '../core/calendar.js': {
        createCalendar: (host, options) => {
          calendarOptions = options;
          return { setSelected: () => {} };
        },
        isoFromJalali: () => A,
      },
      '/js/lib/jalali.js': {
        toJalali: () => ({ jy: 1404, jm: 1 }),
        addDaysISO: (iso) => iso,
        formatJalaliLong: (iso) => iso,
        WEEKDAYS: [],
      },
    },
  });
  return { namespace, requests, posts, toasts, calendar: () => calendarOptions, modal: () => modalApi };
}

test('admin late day A slots cannot be selected or booked under day B', async () => {
  const h = await adminHarness();
  const opening = h.namespace.openBookingModal({ date: A });
  await settle();
  h.calendar().onSelect(B);
  h.calendar().onSelect(B);
  assert.equal(h.requests.filter((request) => request.path.includes(`from=${B}`)).length, 1);

  findRequest(h.requests, `from=${B}`).resolve({ days: [day(B, 660, 'روز B')] });
  await settle();
  const slotSelect = h.modal().body.querySelector('#mSlot');
  assert.equal(slotSelect.disabled, false);
  assert.match(slotSelect.innerHTML, /value="660"/);
  assert.match(h.modal().body.querySelector('#mSlotHint').textContent, /روز B/);

  findRequest(h.requests, `from=${A}`).resolve({ days: [day(A, 600, 'روز A')] });
  await opening;
  assert.doesNotMatch(slotSelect.innerHTML, /value="600"/);
  assert.match(h.modal().body.querySelector('#mSlotHint').textContent, /روز B/);

  slotSelect.value = '660';
  await h.modal().box.querySelector('#mSubmit').dispatch('click');
  assert.equal(h.posts.length, 1);
  assert.equal(h.posts[0].payload.date, B);
  assert.equal(h.posts[0].payload.startMinute, 660);
});

test('admin stale loading and errors cannot re-enable an old day slot', async () => {
  const h = await adminHarness();
  const opening = h.namespace.openBookingModal({ date: A });
  await settle();
  h.calendar().onSelect(B);
  const slotSelect = h.modal().body.querySelector('#mSlot');
  assert.equal(slotSelect.disabled, true);
  assert.equal(slotSelect.value, '');

  findRequest(h.requests, `from=${A}`).reject(new Error('خطای قدیمی'));
  await settle();
  assert.equal(slotSelect.disabled, true);
  assert.equal(h.modal().body.querySelector('#mSlotHint').textContent, '');

  findRequest(h.requests, `from=${B}`).reject(new Error('خطای روز B'));
  await opening;
  assert.equal(slotSelect.disabled, false);
  assert.match(slotSelect.innerHTML, /خطا در دریافت/);
  assert.equal(h.modal().body.querySelector('#mSlotHint').textContent, 'خطای روز B');

  // Even a stale DOM value cannot bypass validation against the loaded day.
  slotSelect.value = '600';
  await h.modal().box.querySelector('#mSubmit').dispatch('click');
  assert.equal(h.posts.length, 0);
  assert.equal(h.toasts.at(-1)[0], 'ساعت نوبت را انتخاب کنید.');
});

test('admin closing a modal invalidates its pending availability response', async () => {
  const h = await adminHarness();
  const opening = h.namespace.openBookingModal({ date: A });
  await settle();
  const slotSelect = h.modal().body.querySelector('#mSlot');
  h.modal().close();
  findRequest(h.requests, `from=${A}`).resolve({ days: [day(A, 600)] });
  await opening;

  assert.equal(slotSelect.disabled, true);
  assert.match(slotSelect.innerHTML, /در حال بارگذاری/);
  assert.equal(h.modal().body.querySelector('#mSlotHint').textContent, '');
  await h.modal().box.querySelector('#mSubmit').dispatch('click');
  assert.equal(h.posts.length, 0);
});

test('admin a closed day exposes no slot that can be booked', async () => {
  const h = await adminHarness();
  const opening = h.namespace.openBookingModal({ date: A });
  await settle();
  const closedDay = { ...day(A, 600), open: false, closedReason: 'مرخصی پزشک', slots: [] };
  findRequest(h.requests, `from=${A}`).resolve({ days: [closedDay] });
  await opening;

  const slotSelect = h.modal().body.querySelector('#mSlot');
  assert.match(slotSelect.innerHTML, /مطب تعطیل است/);
  assert.equal(h.modal().body.querySelector('#mSlotHint').textContent, 'مرخصی پزشک');
  slotSelect.value = '600';
  await h.modal().box.querySelector('#mSubmit').dispatch('click');
  assert.equal(h.posts.length, 0);
  assert.equal(h.toasts.at(-1)[0], 'ساعت نوبت را انتخاب کنید.');
});

test('admin an empty availability response cannot leak an exception or stale slot', async () => {
  const h = await adminHarness();
  const opening = h.namespace.openBookingModal({ date: A });
  await settle();
  findRequest(h.requests, `from=${A}`).resolve({ days: [] });
  await opening;

  const slotSelect = h.modal().body.querySelector('#mSlot');
  assert.match(slotSelect.innerHTML, /خطا در دریافت ساعت‌ها/);
  assert.equal(h.modal().body.querySelector('#mSlotHint').textContent, 'پاسخ ساعت‌های روز معتبر نیست.');
  slotSelect.value = '600';
  await h.modal().box.querySelector('#mSubmit').dispatch('click');
  assert.equal(h.posts.length, 0);
});
