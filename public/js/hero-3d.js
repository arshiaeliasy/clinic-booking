/* ═══════════════════════════════════════════════════════════════════════
   اطلس — لوح یکم: نمای سه‌بعدی گوش
   مدل آناتومیک واقعی (GLB با فشرده‌سازی Draco) با three.js، بدون CDN.
   دارایی‌ها همه محلی‌اند: /vendor/three/* و /assets/ear-atlas.glb
   ═══════════════════════════════════════════════════════════════════════ */
import * as THREE from '../vendor/three/three.module.min.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';
import { DRACOLoader } from '../vendor/three/DRACOLoader.js';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';

const ASSET = {
  model: '/assets/ear-atlas.glb',
  draco: '/vendor/three/draco/',
};

const CAPTION = {
  loading: 'در حال آماده‌سازی نمای سه‌بعدی گوش…',
  ready: 'نمای برش‌خوردهٔ گوش — برای چرخش نشانگر را روی صحنه بکشید',
  fallback: 'نمای برش‌خوردهٔ گوش — دیدن اجزای سه لایهٔ گوش',
};

const BASE_PITCH = 0.06;
const BASE_YAW = -0.34;
const IDLE_SWAY = 0.24;
const IDLE_SPEED = 0.32;
const POINTER_YAW = 0.52;
const POINTER_PITCH = 0.3;

function hasDom() {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

/** ضریب فاصلهٔ دوربین بر پایهٔ نسبت ابعاد بوم: باریک‌تر ⇒ عقب‌تر تا گوش کامل دیده شود. */
function fitFactor(aspect) {
  return aspect < 0.85 ? 1.95 : aspect < 1.15 ? 1.7 : 1.5;
}

/** ژست هدف در هر لحظه: چرخش آرام طبیعی + پارالاکس نشانگر (خالص و آزمون‌پذیر). */
function poseAt(idleClock, pointerX, pointerY) {
  const yaw = BASE_YAW + Math.sin(idleClock * IDLE_SPEED) * IDLE_SWAY + pointerX * POINTER_YAW;
  const pitch =
    BASE_PITCH + Math.sin(idleClock * IDLE_SPEED * 0.6 + 0.8) * 0.05 - pointerY * POINTER_PITCH;
  return { yaw, pitch };
}

function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** @returns {null | { destroy(): void, pause(): void, resume(): void, stats(): object }} */
function boot() {
  if (!hasDom()) return null;
  const host = document.getElementById('hero3d');
  if (!host) return null;

  const captionEl = document.getElementById('heroStageCaptionText');
  const stage = host.closest('.hero-stage') || host.parentElement;
  const setCaption = (text) => {
    if (captionEl && text) captionEl.textContent = text;
  };

  // اگر پیش‌تر نمونه‌ای ساخته شده، اول پاکش کن
  if (window.__hero3d && typeof window.__hero3d.destroy === 'function') {
    try {
      window.__hero3d.destroy();
    } catch {
      /* بی‌اهمیت */
    }
  }

  let renderer = null;
  let canvas = null;
  const state = {
    engine: 'three',
    version: THREE.REVISION,
    webgl: false,
    loaded: false,
    failed: false,
    frames: 0,
    running: false,
    paused: false,
    inView: true,
    reducedMotion: prefersReducedMotion(),
    destroyed: false,
    meshes: 0,
    triangles: 0,
    pointerX: 0,
    pointerY: 0,
    yaw: BASE_YAW,
    pitch: BASE_PITCH,
    width: 0,
    height: 0,
    dpr: 1,
  };

  const cleanups = [];
  const on = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  };

  setCaption(CAPTION.loading);

  // متغیرهای مشترک چرخهٔ حیات پیش از ساخت رندرر تعریف می‌شوند تا مسیر «بدون WebGL»
  // هم بتواند API کامل (destroy/stats) برگرداند.
  let rafId = 0;
  let lastTime = 0;
  let idleClock = 0;
  let ro = null;
  let io = null;
  let draco = null;
  let loader = null;
  let disposed = false;
  let scene = null;
  let pmrem = null;
  let envRT = null;

  const api = {
    destroy,
    pause,
    resume,
    stats() {
      return {
        engine: state.engine,
        version: state.version,
        webgl: state.webgl,
        loaded: state.loaded,
        failed: state.failed,
        frames: state.frames,
        running: state.running,
        paused: state.paused,
        inView: state.inView,
        reducedMotion: state.reducedMotion,
        meshes: state.meshes,
        triangles: state.triangles,
        pointerX: Number(state.pointerX.toFixed(3)),
        pointerY: Number(state.pointerY.toFixed(3)),
        yaw: Number(state.yaw.toFixed(3)),
        pitch: Number(state.pitch.toFixed(3)),
        width: state.width,
        height: state.height,
        dpr: state.dpr,
        canvasWidth: canvas ? canvas.width : 0,
        canvasHeight: canvas ? canvas.height : 0,
        hasCanvas: !!canvas,
        caption: captionEl ? captionEl.textContent : '',
      };
    },
  };
  window.__hero3d = api;
  instance = api;

  // ── بوم و رندرر ──────────────────────────────────────────────────────
  try {
    canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    host.prepend(canvas);

    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    state.webgl = true;
  } catch (err) {
    fail(err);
    return api;
  }

  scene = new THREE.Scene();
  pmrem = new THREE.PMREMGenerator(renderer);
  try {
    envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.9;
  } catch {
    /* محیط اختیاری است؛ نورهای جهت‌دار کافی‌اند */
  }

  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
  camera.position.set(0, 0, 6);
  camera.lookAt(0, 0, 0);

  /* نورها بر پایهٔ پالت ۱: کلید کرم گرم، لبهٔ مرجانی، پرکنندهٔ یشمی */
  const key = new THREE.DirectionalLight(0xfff3e2, 2.1);
  key.position.set(2.5, 3, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xf08a6f, 1.15);
  rim.position.set(-4, 1, -3);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0x5fc9b5, 0.85);
  fill.position.set(3, -2, 2);
  scene.add(fill);

  const pivot = new THREE.Group();
  const holder = new THREE.Group();
  pivot.add(holder);
  scene.add(pivot);

  let radius = 1;
  let modelRoot = null;

  // ── اندازه و چیدمان ─────────────────────────────────────────────────
  function fitDistance() {
    const aspect = state.width / Math.max(1, state.height);
    return radius * fitFactor(aspect);
  }

  function resize() {
    if (!renderer || state.destroyed) return;
    const rect = host.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || host.clientWidth || 480));
    const h = Math.max(1, Math.round(rect.height || host.clientHeight || 420));
    state.width = w;
    state.height = h;
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(state.dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (state.loaded) {
      camera.position.set(0, 0, fitDistance());
      camera.lookAt(0, 0, 0);
    }
    if (state.loaded && (state.paused || state.reducedMotion || state.failed)) renderOnce();
  }

  // ── حلقهٔ رندر ──────────────────────────────────────────────────────
  function applyPose(yaw, pitch) {
    state.yaw = yaw;
    state.pitch = pitch;
    pivot.rotation.set(pitch, yaw, 0);
  }

  function renderOnce() {
    if (!renderer || state.destroyed) return;
    renderer.render(scene, camera);
    state.frames += 1;
  }

  function tick(now) {
    if (state.destroyed) return;
    rafId = 0;
    if (state.paused || state.failed) {
      state.running = false;
      return;
    }
    if (!state.loaded) {
      state.running = true;
      rafId = requestAnimationFrame(tick);
      return;
    }
    if (state.reducedMotion) {
      // یک فریم ثابت؛ فقط در صورت تغییر اندازه دوباره رندر می‌شود
      applyPose(BASE_YAW, BASE_PITCH);
      renderOnce();
      state.running = false;
      return;
    }
    state.running = true;
    const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0.016;
    lastTime = now;
    idleClock += dt;

    const target = poseAt(idleClock, state.pointerX, state.pointerY);
    // میان‌یابی نرم برای چرخش طبیعی
    const ease = 1 - Math.pow(0.001, dt);
    applyPose(
      state.yaw + (target.yaw - state.yaw) * ease,
      state.pitch + (target.pitch - state.pitch) * ease
    );
    renderOnce();
    rafId = requestAnimationFrame(tick);
  }

  function start() {
    if (state.destroyed || !renderer) return;
    if (state.paused || state.failed || !state.loaded) return;
    if (state.reducedMotion) {
      applyPose(BASE_YAW, BASE_PITCH);
      renderOnce();
      state.running = false;
      return;
    }
    if (!rafId) {
      lastTime = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  function stop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    lastTime = 0;
    state.running = false;
  }

  function pause() {
    state.paused = true;
    stop();
    state.running = false;
  }

  function resume() {
    if (state.destroyed) return;
    state.paused = false;
    if (!state.failed && state.loaded) start();
  }

  function fail(err) {
    state.failed = true;
    state.loaded = false;
    stop();
    host.classList.add('hero-3d-fallback');
    setCaption(CAPTION.fallback);
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
    canvas = null;
    // eslint-disable-next-line no-console
    if (typeof console !== 'undefined') console.warn('[hero-3d] unavailable:', err && err.message ? err.message : err);
  }

  // ── نشانگر و تعامل ──────────────────────────────────────────────────
  const pointerTarget = stage || host;
  function onPointerMove(e) {
    if (state.reducedMotion || state.failed) return;
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    state.pointerX = Math.max(-1, Math.min(1, nx));
    state.pointerY = Math.max(-1, Math.min(1, ny));
  }
  function onPointerLeave() {
    state.pointerX = 0;
    state.pointerY = 0;
  }
  if (pointerTarget && typeof pointerTarget.addEventListener === 'function') {
    on(pointerTarget, 'pointermove', onPointerMove, { passive: true });
    on(pointerTarget, 'pointerleave', onPointerLeave, { passive: true });
    on(pointerTarget, 'pointercancel', onPointerLeave, { passive: true });
  }

  // ── چرخهٔ حیات: اندازه، دید، تب ────────────────────────────────────
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => resize());
    ro.observe(host);
  }
  on(window, 'resize', () => resize(), { passive: true });

  if (typeof IntersectionObserver !== 'undefined' && stage) {
    io = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        state.inView = !!(entry && entry.isIntersecting);
        if (state.inView && !document.hidden) resume();
        else pause();
      },
      { threshold: 0.02 }
    );
    io.observe(stage);
  }

  function onVisibility() {
    if (document.hidden) pause();
    else if (state.inView) resume();
  }
  on(document, 'visibilitychange', onVisibility);

  // ── بارگذاری مدل ────────────────────────────────────────────────────
  draco = new DRACOLoader();
  draco.setDecoderPath(ASSET.draco);
  // درخواست‌ها با مسیر مطلق از ریشهٔ سایت انجام می‌شوند
  draco.setDecoderConfig({ type: 'wasm' });
  loader = new GLTFLoader();
  loader.setDRACOLoader(draco);

  function disposeScene() {
    if (disposed || !scene) return;
    disposed = true;
    scene.traverse((obj) => {
      if (obj.isMesh) {
        if (obj.geometry) obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m) continue;
          for (const k of Object.keys(m)) {
            const v = m[k];
            if (v && v.isTexture) v.dispose();
          }
          m.dispose();
        }
      }
    });
    if (envRT) envRT.dispose();
    pmrem.dispose();
  }

  loader.load(
    ASSET.model,
    (gltf) => {
      if (state.destroyed) {
        gltf.scene?.traverse?.((o) => {
          o.geometry?.dispose?.();
        });
        return;
      }
      try {
        modelRoot = gltf.scene || (gltf.scenes && gltf.scenes[0]);
        if (!modelRoot) throw new Error('empty glb scene');
        holder.add(modelRoot);
        modelRoot.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(modelRoot);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        modelRoot.position.sub(center);
        radius = Math.max(0.001, size.length());

        let meshes = 0;
        let triangles = 0;
        modelRoot.traverse((o) => {
          if (o.isMesh) {
            meshes += 1;
            const g = o.geometry;
            const count = g?.index ? g.index.count : g?.attributes?.position?.count || 0;
            triangles += Math.floor(count / 3);
            o.frustumCulled = false;
          }
        });
        state.meshes = meshes;
        state.triangles = triangles;
        state.loaded = true;

        resize();
        applyPose(BASE_YAW, BASE_PITCH);
        setCaption(CAPTION.ready);
        renderOnce();
        if (!state.paused) start();
      } catch (err) {
        fail(err);
      }
    },
    undefined,
    (err) => {
      fail(err || new Error('model load failed'));
    }
  );

  // اولین اندازه‌گیری پیش از رسیدن مدل
  state.width = Math.max(1, Math.round(host.clientWidth || 480));
  state.height = Math.max(1, Math.round(host.clientHeight || 420));
  state.dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(state.dpr);
  renderer.setSize(state.width, state.height, false);
  camera.aspect = state.width / state.height;
  camera.updateProjectionMatrix();

  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;
    stop();
    if (ro) ro.disconnect();
    if (io) io.disconnect();
    while (cleanups.length) {
      try {
        cleanups.pop()();
      } catch {
        /* بی‌اهمیت */
      }
    }
    try {
      loader?.abort?.();
    } catch {
      /* بی‌اهمیت */
    }
    try {
      draco?.dispose?.();
    } catch {
      /* بی‌اهمیت */
    }
    try {
      disposeScene();
    } catch {
      /* بی‌اهمیت */
    }
    try {
      renderer?.dispose?.();
    } catch {
      /* بی‌اهمیت */
    }
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
    host.classList.remove('hero-3d-fallback');
    if (window.__hero3d === api) window.__hero3d = null;
    if (instance === api) instance = null;
  }

  return api;
}

let instance = null;
if (hasDom()) {
  const start = () => {
    try {
      instance = boot();
    } catch (err) {
      const host = document.getElementById('hero3d');
      if (host) host.classList.add('hero-3d-fallback');
      // eslint-disable-next-line no-console
      console.warn('[hero-3d] boot failed:', err && err.message ? err.message : err);
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

export {
  boot,
  fitFactor,
  poseAt,
  ASSET,
  CAPTION,
  BASE_YAW,
  BASE_PITCH,
  IDLE_SWAY,
  POINTER_YAW,
  POINTER_PITCH,
};
export default { boot, get instance() { return instance; } };
