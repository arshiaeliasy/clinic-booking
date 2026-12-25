/**
 * تست چرخهٔ اجرای واقعی hero-3d.js با حداقل DOM/WebGL کنترل‌شده.
 * هیچ مرورگر، سرور یا ادعای بصری در این تست‌ها دخیل نیست؛ سنجه‌ها scheduling،
 * صدا زدن دستورهای GL، مالکیت generation و teardown هستند.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeEventTarget {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(callback);
  }

  removeEventListener(type, callback) {
    this.listeners.get(type)?.delete(callback);
  }

  dispatchEvent(event) {
    // مثل مرورگر: currentTarget در طول dispatch همان عنصری است که شنونده روی آن نصب است.
    event.currentTarget = this;
    for (const callback of [...(this.listeners.get(event.type) || [])]) {
      callback.call(this, event);
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }

  dispatch(type, init = {}) {
    const event = {
      type,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      ...init,
    };
    this.dispatchEvent(event);
    return event;
  }

  listenerCount(type) {
    return this.listeners.get(type)?.size || 0;
  }
}

class FakeElement extends FakeEventTarget {
  constructor(tagName, env) {
    super();
    this.tagName = tagName.toUpperCase();
    this.env = env;
    this.children = [];
    this.parentElement = null;
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.textContent = '';
    this.className = '';
    this.clientWidth = 1280;
    this.clientHeight = 800;
    this.width = 300;
    this.height = 150;
    this.bounds = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  closest(selector) {
    let node = this;
    while (node) {
      if (node.matches(selector)) return node;
      node = node.parentElement;
    }
    return null;
  }

  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }

  matches(selector) {
    if (selector === '[data-hero3d-fallback]') {
      return Object.hasOwn(this.dataset, 'hero3dFallback');
    }
    if (selector === '#hero3d') return this === this.env.document.container;
    if (selector === '.hero-stage') return this === this.env.document.stage;
    if (selector === '.hero') return this === this.env.document.hero;
    return selector.toLowerCase() === this.tagName.toLowerCase();
  }

  querySelector(selector) {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }

  querySelectorAll(selector) {
    const result = [];
    for (const child of this.children) {
      if (child.matches(selector)) result.push(child);
      result.push(...child.querySelectorAll(selector));
    }
    return result;
  }

  getBoundingClientRect() {
    return this.bounds || { top: 0, left: 0, width: this.clientWidth, height: this.clientHeight };
  }

  getContext(type) {
    if (this.tagName !== 'CANVAS' || !['webgl', 'experimental-webgl'].includes(type)) return null;
    return this.env.gl;
  }
}

class FakeDocument extends FakeEventTarget {
  constructor(env, { withStage = true } = {}) {
    super();
    this.env = env;
    this.readyState = 'complete';
    this.hidden = false;
    this.documentElement = new FakeElement('html', env);
    this.documentElement.setAttribute('data-theme', 'dark');
    // چیدمان مثل public/index.html: بوم (#hero3d) و صحنهٔ تعامل (.hero-stage)
    // دو خواهر و برادرند؛ .hero-stage فرزند #hero3d نیست.
    this.hero = new FakeElement('section', env);
    this.hero.className = 'hero';
    this.container = new FakeElement('div', env);
    this.caption = new FakeElement('span', env);
    this.stage = new FakeElement('div', env);
    this.stage.className = 'hero-stage';
    this.hero.appendChild(this.container);
    if (withStage) this.hero.appendChild(this.stage);
    for (const element of withStage ? [this.hero, this.container, this.stage] : [this.hero, this.container]) {
      element.bounds = { left: 40, top: 30, width: 1200, height: 700 };
    }
    this.withStage = withStage;
  }

  createElement(tagName) {
    return new FakeElement(tagName, this.env);
  }

  querySelector(selector) {
    if (selector === '#hero3d') return this.container;
    if (selector === '#heroStageCaptionText') return this.caption;
    if (selector === '.hero-stage') return this.withStage ? this.stage : null;
    if (selector === '.hero') return this.hero;
    return null;
  }

  querySelectorAll(selector) {
    if (selector === '#hero3d canvas') return this.container.querySelectorAll('canvas');
    return [];
  }
}

class FakeMotionQuery extends FakeEventTarget {
  constructor(matches) {
    super();
    this.matches = matches;
  }

  setMatches(matches) {
    this.matches = matches;
    this.dispatch('change', { matches });
  }
}

class FakeGL {
  constructor() {
    this.lost = false;
    this.calls = Object.create(null);
    this.programs = [];
    this.deletedPrograms = new Set();
    this.nextObjectId = 1;
    this.onDrawElements = null;
    this.onCreateProgram = null;

    const constants = [
      'COMPILE_STATUS', 'LINK_STATUS', 'VERTEX_SHADER', 'FRAGMENT_SHADER',
      'ARRAY_BUFFER', 'ELEMENT_ARRAY_BUFFER', 'STATIC_DRAW', 'DYNAMIC_DRAW',
      'COLOR_BUFFER_BIT', 'DEPTH_BUFFER_BIT', 'DEPTH_TEST', 'BLEND', 'CULL_FACE',
      'FLOAT', 'TRIANGLES', 'UNSIGNED_SHORT', 'POINTS', 'SRC_ALPHA', 'ONE',
      'ONE_MINUS_SRC_ALPHA', 'RGBA', 'UNSIGNED_BYTE',
    ];
    constants.forEach((name, index) => { this[name] = index + 1; });

    const methods = [
      'shaderSource', 'compileShader', 'attachShader', 'linkProgram', 'bindBuffer',
      'bufferData', 'bufferSubData', 'viewport', 'clearColor', 'clear', 'useProgram',
      'enable', 'disable', 'depthMask', 'disableVertexAttribArray', 'enableVertexAttribArray',
      'vertexAttribPointer', 'uniformMatrix4fv', 'uniformMatrix3fv', 'uniform3fv',
      'uniform1f', 'blendFunc',
    ];
    for (const name of methods) {
      this[name] = (...args) => { this.record(name, args); };
    }
  }

  record(name, args = []) {
    if (!this.calls[name]) this.calls[name] = [];
    this.calls[name].push(args);
  }

  createShader(type) {
    this.record('createShader', [type]);
    return { kind: 'shader', id: this.nextObjectId++ };
  }

  getShaderParameter() { return true; }
  getShaderInfoLog() { return ''; }
  deleteShader(shader) { this.record('deleteShader', [shader]); }

  createProgram() {
    this.record('createProgram');
    this.onCreateProgram?.(this);
    const program = { kind: 'program', id: this.nextObjectId++ };
    this.programs.push(program);
    return program;
  }

  getProgramParameter() { return true; }
  getProgramInfoLog() { return ''; }
  deleteProgram(program) {
    this.record('deleteProgram', [program]);
    this.deletedPrograms.add(program);
  }

  createBuffer() {
    this.record('createBuffer');
    return { kind: 'buffer', id: this.nextObjectId++ };
  }

  deleteBuffer(buffer) { this.record('deleteBuffer', [buffer]); }
  getAttribLocation(program, name) {
    this.record('getAttribLocation', [program, name]);
    return { aPos: 0, aNormal: 1, aColor: 1, aSize: 2 }[name] ?? -1;
  }
  getUniformLocation(program, name) {
    this.record('getUniformLocation', [program, name]);
    return { program, name };
  }

  isContextLost() { return this.lost; }
  getError() { this.record('getError'); return 0; }

  drawElements(...args) {
    this.record('drawElements', args);
    this.onDrawElements?.(this);
  }

  drawArrays(...args) { this.record('drawArrays', args); }

  readPixels(x, y, width, height, format, type, pixels) {
    this.record('readPixels', [x, y, width, height, format, type]);
    if (pixels.length >= 4) pixels.set([32, 64, 96, 255], 0);
  }
}

class FakeRaf {
  constructor(env) {
    this.env = env;
    this.nextId = 1;
    this.pending = new Map();
    this.allCallbacks = new Map();
    this.cancelled = new Set();
  }

  request(callback) {
    const id = this.nextId++;
    this.pending.set(id, callback);
    this.allCallbacks.set(id, callback);
    return id;
  }

  cancel(id) {
    this.pending.delete(id);
    this.cancelled.add(id);
  }

  firstId() {
    return [...this.pending.keys()].sort((a, b) => a - b)[0];
  }

  flush(id = this.firstId()) {
    if (id === undefined || !this.pending.has(id)) return false;
    const callback = this.pending.get(id);
    this.pending.delete(id);
    this.env.now += 16;
    callback(this.env.now);
    return true;
  }

  flushCurrent() {
    for (const id of [...this.pending.keys()]) this.flush(id);
  }

  // شبیه‌سازی callbackای که پیش از cancel از task queue برداشته شده است.
  invokeEvenIfCancelled(id) {
    const callback = this.allCallbacks.get(id);
    assert.ok(callback, `callback شمارهٔ ${id} باید وجود داشته باشد`);
    this.env.now += 16;
    callback(this.env.now);
  }
}

let bootSequence = 0;

async function bootHarness(t, { reducedMotion = false, fineHover = true, withStage = true } = {}) {
  const env = {
    now: 1000,
    gl: new FakeGL(),
    warnings: [],
  };
  env.document = new FakeDocument(env, { withStage });
  env.motion = new FakeMotionQuery(reducedMotion);
  env.fineHover = new FakeMotionQuery(fineHover);
  env.raf = new FakeRaf(env);
  env.window = new FakeEventTarget();
  Object.assign(env.window, {
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
    document: env.document,
    matchMedia: (query) => {
      if (query === '(prefers-reduced-motion: reduce)') return env.motion;
      if (query === '(hover:hover) and (pointer:fine)') return env.fineHover;
      throw new Error(`media query پشتیبانی‌نشده: ${query}`);
    },
  });

  class FakeIntersectionObserver {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      env.intersectionObserver = this;
    }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
    trigger(entries) { this.callback(entries, this); }
  }

  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      env.resizeObserver = this;
    }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
    trigger() { this.callback([], this); }
  }

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      env.mutationObserver = this;
    }
    observe(target, options) { this.target = target; this.options = options; }
    disconnect() { this.disconnected = true; }
    trigger() { this.callback([], this); }
  }

  env.window.IntersectionObserver = FakeIntersectionObserver;
  env.window.ResizeObserver = FakeResizeObserver;
  env.window.MutationObserver = FakeMutationObserver;

  const globals = {
    window: env.window,
    document: env.document,
    performance: { now: () => env.now },
    requestAnimationFrame: (callback) => env.raf.request(callback),
    cancelAnimationFrame: (id) => env.raf.cancel(id),
    IntersectionObserver: FakeIntersectionObserver,
    ResizeObserver: FakeResizeObserver,
    MutationObserver: FakeMutationObserver,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  };
  const previousDescriptors = new Map();
  for (const [name, value] of Object.entries(globals)) {
    previousDescriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }

  env.api = null;
  env.stats = () => env.window.__hero3d.stats();
  env.canvas = () => env.document.container.querySelector('canvas');
  env.lose = () => {
    env.gl.lost = true;
    return env.canvas().dispatch('webglcontextlost');
  };
  env.restore = () => {
    env.gl.lost = false;
    return env.canvas().dispatch('webglcontextrestored');
  };
  env.setHidden = (hidden) => {
    env.document.hidden = hidden;
    env.document.dispatch('visibilitychange');
  };

  try {
    bootSequence += 1;
    await import(`../public/js/hero-3d.js?lifecycle-test=${bootSequence}`);
    env.api = env.window.__hero3d;
    assert.ok(env.api, 'boot باید API عمومی را نصب کند');
    assert.equal(env.stats().mounted, true);
  } catch (error) {
    for (const [name, descriptor] of previousDescriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    throw error;
  }

  t.after(() => {
    try { env.api?.destroy(); } finally {
      for (const [name, descriptor] of previousDescriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  });
  return env;
}

test('حلقهٔ واقعی اجرا می‌شود و pause/hidden/offscreen بدون رسم اضافه متوقف می‌شوند', async (t) => {
  const env = await bootHarness(t);
  assert.equal(env.stats().running, true);
  assert.equal(env.stats().rafPending, true);
  assert.equal(env.stats().resourcesReady, true);

  env.raf.flush();
  assert.equal(env.stats().draws, 1);
  assert.equal(env.gl.calls.drawElements.length, 8);
  assert.equal(env.gl.calls.drawArrays?.length ?? 0, 0);
  assert.equal(env.stats().particles, 0);
  assert.equal(env.raf.pending.size, 1);

  env.api.pause();
  assert.equal(env.stats().running, false);
  assert.equal(env.raf.pending.size, 0);
  assert.equal(env.api.resume(), true);
  assert.equal(env.api.resume(), true);
  assert.equal(env.raf.pending.size, 1, 'resume تکراری نباید loop دوم بسازد');
  env.raf.flushCurrent();
  assert.equal(env.stats().draws, 2);

  env.setHidden(true);
  const hiddenDraws = env.stats().draws;
  assert.equal(env.stats().running, false);
  assert.equal(env.raf.pending.size, 0);
  env.raf.flushCurrent();
  assert.equal(env.stats().draws, hiddenDraws);
  env.setHidden(false);
  assert.equal(env.stats().running, true);
  assert.equal(env.raf.pending.size, 1);

  env.intersectionObserver.trigger([{ isIntersecting: false }]);
  assert.equal(env.stats().running, false);
  assert.equal(env.raf.pending.size, 0);
  env.intersectionObserver.trigger([{ isIntersecting: true }]);
  assert.equal(env.stats().running, true);
  assert.equal(env.raf.pending.size, 1);
});

test('reduce motion فقط فریم ایستا دارد و تغییر ترجیح، حلقه را امن قطع/وصل می‌کند', async (t) => {
  const env = await bootHarness(t, { reducedMotion: true });
  assert.equal(env.stats().draws, 1);
  assert.equal(env.stats().running, false);
  assert.equal(env.raf.pending.size, 0);
  assert.equal(
    env.document.caption.textContent,
    'نمای مفهومی ایستای مسیر شنیدن؛ از مجرای گوش تا حلزون، بدون انیمیشن.',
  );

  env.resizeObserver.trigger();
  env.raf.flushCurrent();
  assert.equal(env.stats().draws, 2, 'resize باید یک فریم ایستای تازه بدهد');
  assert.equal(env.raf.pending.size, 0);

  env.motion.setMatches(false);
  assert.equal(env.stats().running, true);
  assert.equal(env.raf.pending.size, 1);
  env.raf.flushCurrent();
  assert.equal(env.stats().draws, 3);

  env.motion.setMatches(true);
  assert.equal(env.stats().running, false);
  assert.equal(env.stats().draws, 4);
  assert.equal(env.raf.pending.size, 0);

  env.setHidden(true);
  env.motion.setMatches(false);
  assert.equal(env.stats().running, false);
  assert.equal(env.raf.pending.size, 0);
  assert.equal(env.stats().draws, 4, 'hidden نباید فریم جدید بسازد');
  env.setHidden(false);
  assert.equal(env.stats().running, true);
});

test('pause→loss→restore بدون درخواست resume متوقف می‌ماند', async (t) => {
  const env = await bootHarness(t);
  const oldPrograms = [...env.gl.programs];
  env.api.pause();
  const lostEvent = env.lose();
  assert.equal(lostEvent.defaultPrevented, true);
  assert.equal(env.stats().resumeAfterRestore, false);
  assert.equal(env.raf.pending.size, 0);

  env.restore();
  assert.equal(env.stats().running, false);
  assert.equal(env.stats().resumeAfterRestore, false);
  assert.equal(env.stats().contextGeneration, 2);
  assert.equal(env.raf.pending.size, 0);
  for (const program of oldPrograms) assert.ok(env.gl.deletedPrograms.has(program));

  assert.equal(env.api.resume(), true);
  env.raf.flushCurrent();
  assert.equal(env.stats().draws, 1);
  assert.equal(env.stats().generationDraws, 1);
});

test('resume→loss→restore→resume intent را نگه می‌دارد و idempotent است', async (t) => {
  const env = await bootHarness(t);
  env.api.pause();
  env.lose();
  assert.equal(env.stats().running, false);
  assert.equal(env.api.resume(), false, 'تا restore نباید RAF ساخته شود');
  assert.equal(env.stats().resumeAfterRestore, true);
  assert.equal(env.raf.pending.size, 0);

  env.restore();
  assert.equal(env.stats().running, true);
  assert.equal(env.raf.pending.size, 1);
  assert.equal(env.stats().contextGeneration, 2);
  assert.equal(env.api.resume(), true);
  assert.equal(env.api.resume(), true);
  assert.equal(env.raf.pending.size, 1);
  env.raf.flushCurrent();
  assert.equal(env.stats().generationDraws, 1);
});

test('restore در فریم pending، callback قدیمی را بی‌اثر و loop جدید را واحد نگه می‌دارد', async (t) => {
  const env = await bootHarness(t);
  const staleLoop = env.raf.firstId();
  env.lose();
  env.restore();
  const currentLoop = env.raf.firstId();
  assert.notEqual(currentLoop, staleLoop);
  assert.ok(env.raf.cancelled.has(staleLoop));

  env.raf.invokeEvenIfCancelled(staleLoop);
  assert.equal(env.stats().running, true);
  assert.equal(env.raf.pending.size, 1);
  assert.ok(env.raf.pending.has(currentLoop), 'callback قدیمی نباید RAF جدید را پاک کند');
  assert.equal(env.stats().draws, 0);

  env.raf.flush(currentLoop);
  assert.equal(env.stats().draws, 1);
  assert.equal(env.raf.pending.size, 1);
});

test('hidden/offscreen در مدت loss، resumeAfterRestore را با stop صریح پاک می‌کند', async (t) => {
  const env = await bootHarness(t);
  env.lose();
  assert.equal(env.stats().resumeAfterRestore, true);
  env.setHidden(true);
  assert.equal(env.stats().resumeAfterRestore, false);
  env.restore();
  assert.equal(env.stats().running, false);
  assert.equal(env.raf.pending.size, 0);
  env.setHidden(false);
  assert.equal(env.stats().running, true);

  env.lose();
  env.intersectionObserver.trigger([{ isIntersecting: false }]);
  assert.equal(env.stats().resumeAfterRestore, false);
  env.restore();
  assert.equal(env.stats().running, false);
  assert.equal(env.raf.pending.size, 0);
  env.intersectionObserver.trigger([{ isIntersecting: true }]);
  assert.equal(env.stats().running, true);
});

test('reduce motion هنگام loss/restore فقط یک فریم ایستا و هیچ RAFای دارد', async (t) => {
  const env = await bootHarness(t, { reducedMotion: true });
  assert.equal(env.stats().draws, 1);
  env.lose();
  assert.equal(env.stats().resumeAfterRestore, false);
  env.motion.setMatches(false);
  assert.equal(env.stats().fallback, true, 'تغییر motion نباید fallback مربوط به loss را پاک کند');
  env.motion.setMatches(true);
  env.restore();
  assert.equal(env.stats().contextGeneration, 2);
  assert.equal(env.stats().draws, 2);
  assert.equal(env.stats().running, false);
  assert.equal(env.raf.pending.size, 0);
});

test('callbackهای فریم ایستا در hidden/offscreen رسم یا RAF تازه نمی‌سازند', async (t) => {
  const env = await bootHarness(t, { reducedMotion: true });
  assert.equal(env.stats().draws, 1);

  env.setHidden(true);
  env.mutationObserver.trigger();
  env.window.dispatch('resize', {});
  env.motion.setMatches(true);
  assert.equal(env.stats().draws, 1);
  assert.equal(env.raf.pending.size, 0);

  env.setHidden(false);
  assert.equal(env.stats().draws, 2);
  env.intersectionObserver.trigger([{ isIntersecting: false }]);
  env.mutationObserver.trigger();
  env.resizeObserver.trigger();
  env.raf.flushCurrent();
  assert.equal(env.stats().draws, 2);
  assert.equal(env.raf.pending.size, 0);

  env.intersectionObserver.trigger([{ isIntersecting: true }]);
  assert.equal(env.stats().draws, 3);
  assert.equal(env.raf.pending.size, 0);
});

test('ResizeQueued هنگام lost پاک می‌شود و callback قدیمی صف تازه را خراب نمی‌کند', async (t) => {
  const env = await bootHarness(t);
  const initialResizeCalls = env.stats().resizeCalls;
  env.resizeObserver.trigger();
  const staleResize = env.raf.firstId();
  assert.equal(env.stats().resizeQueued, true);
  assert.equal(env.stats().resizeRafPending, true);

  env.lose();
  assert.equal(env.stats().resizeQueued, false);
  assert.equal(env.stats().resizeRafPending, false);
  assert.equal(env.raf.pending.size, 0);
  env.restore();
  assert.equal(env.stats().resizeQueued, false);

  env.resizeObserver.trigger();
  assert.equal(env.stats().resizeQueued, true);
  env.raf.invokeEvenIfCancelled(staleResize);
  assert.equal(env.stats().resizeQueued, true, 'callback قدیمی نباید queue جدید را false کند');
  assert.equal(env.stats().resizeRafPending, true);
  assert.equal(env.stats().resizeCalls, initialResizeCalls + 1, 'فقط resize داخل restore اجرا شده است');

  env.raf.flushCurrent();
  assert.equal(env.stats().resizeQueued, false);
  assert.equal(env.stats().resizeRafPending, false);
  assert.equal(env.stats().resizeCalls, initialResizeCalls + 2);
});

test('loss همگام حین draw، صف بعدی را نمی‌سازد و restore نسل تازه را اجرا می‌کند', async (t) => {
  const env = await bootHarness(t);
  env.gl.onDrawElements = () => {
    env.gl.onDrawElements = null;
    env.lose();
  };
  env.raf.flushCurrent();
  assert.equal(env.stats().contextLost, true);
  assert.equal(env.stats().running, false);
  assert.equal(env.stats().resumeAfterRestore, true);
  assert.equal(env.raf.pending.size, 0);

  env.restore();
  assert.equal(env.stats().running, true);
  assert.equal(env.stats().contextGeneration, 2);
  assert.equal(env.raf.pending.size, 1);
});

test('pointer روی stage با مختصات local clamp می‌شود و leave/destroy آن را پاک می‌کند', async (t) => {
  const env = await bootHarness(t);
  assert.equal(env.stats().pointerEvents, true);
  // regression: .hero-stage فرزند #hero3d نیست (مثل public/index.html)؛ شنونده باید
  // روی خود stage نصب شود، نه روی container بوم که pointer-events:none است و هرگز
  // رویداد نمی‌گیرد.
  assert.equal(env.document.container.querySelector('.hero-stage'), null);
  assert.equal(env.document.stage.listenerCount('mousemove'), 1);
  assert.equal(env.document.stage.listenerCount('mouseleave'), 1);
  assert.equal(env.document.container.listenerCount('mousemove'), 0);
  assert.equal(env.document.container.listenerCount('mouseleave'), 0);
  assert.equal(env.document.hero.listenerCount('mousemove'), 0);
  assert.equal(env.fineHover.listenerCount('change'), 1);
  assert.equal(env.window.listenerCount('mousemove'), 0);

  // rect: left=40, top=30, width=1200, height=700؛ بدون offset اضافی.
  // قرارداد مختصات همان قرارداد tools/hero3d-check.mjs (expectedLocalPointer) است:
  // x و y نرمال‌شدهٔ [-1,1] با مبدأ مرکز stage و y به‌سمت پایین مثبت (مثل clientY).
  env.document.stage.dispatch('mousemove', { clientX: 640, clientY: 205 });
  assert.deepEqual(env.stats().pointer, { x: 0, y: -0.5 });

  env.document.stage.dispatch('mousemove', { clientX: -1000, clientY: 2000 });
  assert.deepEqual(env.stats().pointer, { x: -1, y: 1 });

  env.document.stage.dispatch('mousemove', { clientX: 2000, clientY: -1000 });
  assert.deepEqual(env.stats().pointer, { x: 1, y: -1 });

  // نقطهٔ میانی یک‌چهارم پایین-چپ، پیش از clamp محاسبه می‌شود و دقیق می‌ماند.
  env.document.stage.dispatch('mousemove', { clientX: 340, clientY: 380 });
  assert.deepEqual(env.stats().pointer, { x: -0.5, y: 0 });

  env.document.stage.dispatch('mouseleave');
  assert.deepEqual(env.stats().pointer, { x: 0, y: 0 });

  env.fineHover.setMatches(false);
  assert.equal(env.stats().pointerEvents, false);
  assert.equal(env.document.stage.listenerCount('mousemove'), 0);
  assert.equal(env.document.stage.listenerCount('mouseleave'), 0);

  env.fineHover.setMatches(true);
  assert.equal(env.stats().pointerEvents, true);
  assert.equal(env.document.stage.listenerCount('mousemove'), 1);
  env.api.destroy();
  assert.equal(env.document.stage.listenerCount('mousemove'), 0);
  assert.equal(env.document.stage.listenerCount('mouseleave'), 0);
  assert.equal(env.fineHover.listenerCount('change'), 0);
  assert.equal(env.window.listenerCount('mousemove'), 0);
});

test('مختصات نشانگر نسبت به عنصر دارندهٔ شنونده (currentTarget) محاسبه می‌شود', async (t) => {
  const env = await bootHarness(t);
  // مثل صفحهٔ واقعی، بوم کل هیرو را می‌پوشاند ولی صحنه فقط ستون کارت است؛
  // اگر مختصات نسبت به کادر بوم (container) محاسبه شود، مرکز صحنه جابه‌جا می‌شود.
  env.document.container.bounds = { left: 0, top: 0, width: 2000, height: 1000 };
  env.document.stage.bounds = { left: 1000, top: 100, width: 500, height: 400 };
  env.document.stage.dispatch('mousemove', { clientX: 1250, clientY: 300 });
  assert.deepEqual(env.stats().pointer, { x: 0, y: 0 }, 'مرکز stage باید مرکز صحنه باشد');
  env.document.stage.dispatch('mousemove', { clientX: 1000, clientY: 100 });
  assert.deepEqual(env.stats().pointer, { x: -1, y: -1 });
  env.api.destroy();
});

test('اگر .hero-stage در سند نباشد، شنونده روی لایهٔ هیرو نصب می‌شود نه روی container بی‌رویداد', async (t) => {
  const env = await bootHarness(t, { withStage: false });
  assert.equal(env.document.querySelector('.hero-stage'), null);
  assert.equal(env.stats().pointerEvents, true);
  assert.equal(env.document.hero.listenerCount('mousemove'), 1);
  assert.equal(env.document.hero.listenerCount('mouseleave'), 1);
  assert.equal(env.document.container.listenerCount('mousemove'), 0);
  env.document.hero.dispatch('mousemove', { clientX: 640, clientY: 380 });
  assert.deepEqual(env.stats().pointer, { x: 0, y: 0 });
  env.api.destroy();
  assert.equal(env.document.hero.listenerCount('mousemove'), 0);
  assert.equal(env.document.hero.listenerCount('mouseleave'), 0);
});

test('بدون fine hover هیچ pointer listener نصب نمی‌شود', async (t) => {
  const env = await bootHarness(t, { fineHover: false });
  assert.equal(env.stats().pointerEvents, false);
  assert.deepEqual(env.stats().pointer, { x: 0, y: 0 });
  assert.equal(env.document.stage.listenerCount('mousemove'), 0);
  assert.equal(env.document.stage.listenerCount('mouseleave'), 0);
  assert.equal(env.window.listenerCount('mousemove'), 0);

  env.document.stage.dispatch('mousemove', { clientX: 640, clientY: 205 });
  assert.deepEqual(env.stats().pointer, { x: 0, y: 0 });
  env.api.destroy();
  assert.equal(env.fineHover.listenerCount('change'), 0);
});

test('loss تازه حین restore نیمه‌کاره را منتشر نمی‌کند و restore بعدی موفق است', async (t) => {
  const env = await bootHarness(t);
  env.lose();
  let raced = false;
  env.gl.onCreateProgram = () => {
    if (raced) return;
    raced = true;
    env.lose();
  };

  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => { warnings.push(args); };
  try { env.restore(); } finally { console.warn = originalWarn; }
  assert.equal(env.stats().contextLosses, 2);
  assert.equal(env.stats().contextGeneration, 1);
  assert.equal(env.stats().contextLost, true);
  assert.equal(env.stats().running, false);
  assert.equal(env.stats().resumeAfterRestore, true);
  assert.equal(env.stats().resizeQueued, false);
  assert.equal(env.raf.pending.size, 0);
  assert.equal(warnings.length, 1);

  env.gl.onCreateProgram = null;
  env.restore();
  assert.equal(env.stats().restores, 2);
  assert.equal(env.stats().contextGeneration, 2);
  assert.equal(env.stats().running, true);
  assert.equal(env.stats().fallback, false);
  assert.equal(env.raf.pending.size, 1);
});

test('سقف پیکسل بوم: موبایل و دسکتاپ پیکسل واقعی محدود دارند، DPR=1 دسکتاپ دقیق می‌ماند', async (t) => {
  const env = await bootHarness(t);
  const pixels = () => env.stats().canvasWidth * env.stats().canvasHeight;

  // دسکتاپ 1280×800 با DPR=1 → بدون سقف، اندازهٔ CSS دقیق
  assert.deepEqual(
    [env.stats().canvasWidth, env.stats().canvasHeight],
    [1280, 800],
    'در دسکتاپ با DPR=1 بوم باید دقیقاً اندازهٔ CSS باشد'
  );

  // تبلت عمودی (هنوز «موبایل» از نگاه کد): بدون سقف 768×1024×1.5² ≈ ۱٫۷۷ مگاپیکسل
  env.window.innerWidth = 768;
  env.window.innerHeight = 1024;
  env.window.devicePixelRatio = 3;
  env.document.container.clientWidth = 768;
  env.document.container.clientHeight = 1024;
  env.window.dispatch('resize');

  assert.equal(env.stats().isMobile, true);
  assert.ok(pixels() <= 1_200_000, 'بوم موبایل باید <= ۱٫۲ مگاپیکسل باشد، شد ' + pixels());
  assert.ok(pixels() > 1_200_000 * 0.95, 'بوم موبایل باید نزدیک سقف باشد، شد ' + pixels());
  assert.ok(
    env.stats().canvasWidth >= 768 && env.stats().canvasHeight >= 1024,
    'بوم موبایل نباید از اندازهٔ CSS کوچک‌تر شود (بلور): سقف فقط DPR اضافی را می‌بُرد'
  );

  // دسکتاپ بزرگ با DPR=1 → ۳٫۶۹ مگاپیکسل < سقف ۴ → همچنان دقیق
  env.window.innerWidth = 2560;
  env.window.innerHeight = 1440;
  env.window.devicePixelRatio = 1;
  env.document.container.clientWidth = 2560;
  env.document.container.clientHeight = 1440;
  env.window.dispatch('resize');
  assert.equal(env.stats().isMobile, false);
  assert.deepEqual(
    [env.stats().canvasWidth, env.stats().canvasHeight],
    [2560, 1440],
    'دسکتاپ بزرگ با DPR=1 باید بدون سقف بماند'
  );

  // همان دسکتاپ با DPR=2 → ۱۴٫۷ مگاپیکسل درخواستی، باید به سقف ۴ مگاپیکسل برسد
  env.window.devicePixelRatio = 2;
  env.window.dispatch('resize');
  const desktopPixels = pixels();
  assert.ok(desktopPixels <= 4_000_000, 'بوم دسکتاپ باید <= ۴ مگاپیکسل باشد، شد ' + desktopPixels);
  assert.ok(desktopPixels > 3_800_000, 'بوم دسکتاپ باید نزدیک سقف باشد، شد ' + desktopPixels);
});
test('destroy هر دو RAF و observer/listenerها را خنثی می‌کند و callbackهای قدیمی بی‌اثرند', async (t) => {
  const env = await bootHarness(t);
  env.resizeObserver.trigger();
  const callbacks = [...env.raf.pending.keys()];
  assert.equal(callbacks.length, 2);
  const oldPrograms = [...env.gl.programs];

  env.api.destroy();
  assert.equal(env.stats().mounted, false);
  assert.equal(env.stats().canvases, 0);
  assert.equal(env.raf.pending.size, 0);
  assert.equal(env.intersectionObserver.disconnected, true);
  assert.equal(env.resizeObserver.disconnected, true);
  assert.equal(env.mutationObserver.disconnected, true);
  assert.equal(env.window.listenerCount('resize'), 0);
  assert.equal(env.window.listenerCount('mousemove'), 0);
  assert.equal(env.document.stage.listenerCount('mousemove'), 0);
  assert.equal(env.document.stage.listenerCount('mouseleave'), 0);
  assert.equal(env.motion.listenerCount('change'), 0);
  assert.equal(env.fineHover.listenerCount('change'), 0);
  assert.equal(env.document.listenerCount('visibilitychange'), 0);
  for (const program of oldPrograms) assert.ok(env.gl.deletedPrograms.has(program));

  for (const id of callbacks) env.raf.invokeEvenIfCancelled(id);
  env.resizeObserver.trigger();
  env.intersectionObserver.trigger([{ isIntersecting: true }]);
  env.mutationObserver.trigger();
  env.api.resume();
  env.api.pause();
  env.api.destroy();
  assert.equal(env.raf.pending.size, 0);
  assert.equal(env.stats().canvases, 0);
});
