/**
 * تست بخش سه‌بعدی هیرو (public/js/hero-3d.js)
 *
 * این ماژول در مرورگر یک بوم WebGL می‌سازد، اما بخش‌های مهم آن — ساخت هندسه،
 * ریاضیات ماتریس و چیدمان اجسام — کاملاً خالص‌اند و همان‌جا هم قابل آزمون‌اند.
 * چون اجرای مرورگر در محیط بسته ممکن نیست، درستی رندر را از راه ریاضی
 * بررسی می‌کنیم: هر جسم باید داخل مخروط دید دوربین و جلوی آن بیفتد.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  M4,
  buildEarParts,
  buildSpiral,
  buildTube,
  buildLayout,
  getNarrativeStage,
  paintHearingPath,
} from '../public/js/hero-3d.js';

/* ── ابزار کمکی ────────────────────────────────────────────────────────── */

const THEME = {
  brand: [0.243, 0.788, 0.690],
};
const PART_NAMES = [
  'helix', 'antihelix', 'concha', 'canal',
  'eardrum', 'ossicles', 'cochlea', 'lobe',
];

/** ضرب ماتریس در بردار همگن و تبدیل به مختصات NDC */
function project(mvp, point) {
  const [x, y, z] = point;
  const out = [0, 0, 0, 0];
  for (let row = 0; row < 4; row += 1) {
    out[row] = mvp[row] * x + mvp[4 + row] * y + mvp[8 + row] * z + mvp[12 + row];
  }
  const w = out[3];
  return { x: out[0] / w, y: out[1] / w, z: out[2] / w, w };
}

function assertClosePoint(actual, expected, label) {
  assert.equal(actual.length, 3, `${label}: لنگر باید سه‌بعدی باشد`);
  for (let axis = 0; axis < 3; axis += 1) {
    assert.ok(
      Math.abs(actual[axis] - expected[axis]) <= 1e-6,
      `${label}: انفصال روی محور ${axis}: ${actual[axis]} ≠ ${expected[axis]}`
    );
  }
}

function assertEarParts(quality) {
  const parts = buildEarParts(quality);
  assert.deepEqual(Object.keys(parts).filter((key) => key !== 'anchors').sort(), PART_NAMES.slice().sort());
  for (const name of PART_NAMES) {
    assertGeometrySane(`${quality}/${name}`, parts[name]);
  }

  const { anchors } = parts;
  assert.ok(anchors.concha.every(Number.isFinite));
  assertClosePoint(anchors.canal.end, anchors.eardrum.start, `${quality}/کانال→پرده`);
  assertClosePoint(anchors.eardrum.end, anchors.ossicles.start, `${quality}/پرده→استخوانچه‌ها`);
  assertClosePoint(anchors.ossicles.end, anchors.cochlea.start, `${quality}/استخوانچه‌ها→حلزون`);
  return parts;
}

/** بررسی کادر با همان دوربین و ترکیب ماتریس مدل موتور، نه فقط مرکز actor. */
function assertAllVerticesInFrame(isMobile) {
  const quality = isMobile ? 'mobile' : 'desktop';
  const actors = buildLayout(THEME, isMobile);
  const parts = buildEarParts(quality);
  const aspect = isMobile ? 390 / 700 : 1440 / 1000;
  const xFactor = isMobile ? 1 : Math.min(1, Math.max(0.72, aspect / 1.5));
  const projection = M4.create();
  const view = M4.create();
  const viewProjection = M4.create();
  const model = M4.create();
  const mvp = M4.create();
  M4.perspective(projection, (52 * Math.PI) / 180, aspect, 0.1, 60);
  M4.lookAt(view, [0, 0, 7.2], [0, 0, 0], [0, 1, 0]);
  M4.multiply(viewProjection, projection, view);

  for (const actor of actors) {
    assert.ok(actor.scale > 0.2 && actor.scale < 4, `${quality}/${actor.kind}: مقیاس نامعقول است`);
    for (const elapsed of [0, 8, 20]) {
      const rx = -0.04 + Math.sin(elapsed * 0.16) * 0.012;
      const ry = -0.20 + Math.sin(elapsed * 0.13) * 0.025;
      const py = actor.base[1] + Math.sin(elapsed * 0.24) * 0.012;
      M4.compose(model, rx, ry, 0.025, actor.base[0] * xFactor, py, actor.base[2], actor.scale);
      M4.multiply(mvp, viewProjection, model);
      const positions = parts[actor.kind].positions;
      for (let i = 0; i < positions.length; i += 3) {
        const point = project(mvp, positions.subarray(i, i + 3));
        const label = `${quality}/${actor.kind} رأس ${i / 3} در t=${elapsed}`;
        assert.ok(point.w > 0, `${label}: پشت دوربین است`);
        assert.ok(Math.abs(point.x) <= 1, `${label}: بیرون از کادر افقی، x=${point.x}`);
        assert.ok(Math.abs(point.y) <= 1, `${label}: بیرون از کادر عمودی، y=${point.y}`);
        assert.ok(point.z >= -1 && point.z <= 1, `${label}: بیرون از عمق، z=${point.z}`);
      }
    }
  }
}

/** هر هندسه باید ساختار سالم و بدون NaN داشته باشد */
function assertGeometrySane(name, geometry) {
  const { positions, normals, indices } = geometry;
  const vertexCount = positions.length / 3;

  assert.ok(vertexCount > 0, `${name}: هندسه خالی است`);
  assert.equal(positions.length % 3, 0, `${name}: طول موقعیت‌ها مضرب ۳ نیست`);
  assert.equal(normals.length, positions.length, `${name}: تعداد نرمال با موقعیت برابر نیست`);
  assert.equal(indices.length % 3, 0, `${name}: شمار مثلث‌ها صحیح نیست`);
  assert.ok(indices.length > 0, `${name}: هیچ مثلثی ساخته نشد`);

  // ایندکس‌ها باید به رأس‌های موجود اشاره کنند
  let maxIndex = -1;
  for (const index of indices) maxIndex = Math.max(maxIndex, index);
  assert.ok(
    maxIndex < vertexCount,
    `${name}: ایندکس ${maxIndex} از تعداد رأس‌ها (${vertexCount}) بیرون است`
  );

  // برای بافر Uint16 باید زیر ۶۵۵۳۶ رأس بمانیم
  assert.ok(vertexCount <= 65536, `${name}: تعداد رأس ${vertexCount} برای Uint16 زیاد است`);
  assert.ok(indices instanceof Uint16Array, `${name}: ایندکس‌ها Uint16 نیستند`);

  for (let i = 0; i < positions.length; i += 1) {
    assert.ok(Number.isFinite(positions[i]), `${name}: موقعیت نامعتبر در ایندکس ${i}`);
    assert.ok(Number.isFinite(normals[i]), `${name}: نرمال نامعتبر در ایندکس ${i}`);
  }

  // نرمال‌ها باید بردار واحد باشند، وگرنه نورپردازی می‌شکند
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    assert.ok(
      Math.abs(length - 1) < 1e-4,
      `${name}: طول نرمال در رأس ${i / 3} برابر ${length} است، نه ۱`
    );
  }
}

/* ── هندسه‌ها ──────────────────────────────────────────────────────────── */

test('هندسه‌های دسکتاپ ساختار سالم، نرمال واحد و ایندکس معتبر دارند', () => {
  assertEarParts('desktop');
});

test('هندسه‌های موبایل همان هشت بخش را با لنگرهای پیوسته می‌سازند', () => {
  const mobile = assertEarParts('mobile');
  const desktop = assertEarParts('desktop');
  for (const name of PART_NAMES) {
    assert.ok(mobile[name].indices.length <= desktop[name].indices.length, `${name}: کیفیت موبایل سنگین‌تر است`);
  }
});

test('مارپیچ حلزونی به‌تدریج باریک می‌شود (شبیه حلزون گوش)', () => {
  assertGeometrySane('مارپیچ', buildSpiral(3.1, 120, 8, 0.085));
  const turns = 3;
  const segments = 200;
  const points = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const angle = t * Math.PI * 2 * turns;
    const radius = 1.12 * (1 - 0.74 * t);
    points.push([radius * Math.cos(angle), radius * Math.sin(angle), (t - 0.5) * 0.95]);
  }

  const geometry = buildTube(points, 8, 0.085);
  assertGeometrySane('لولهٔ مارپیچ', geometry);

  // شعاع ابتدا و انتهای منحنی باید کاهش یافته باشد
  const startRadius = Math.hypot(points[0][0], points[0][1]);
  const endRadius = Math.hypot(points[points.length - 1][0], points[points.length - 1][1]);
  assert.ok(endRadius < startRadius, 'مارپیچ باید به سمت انتها باریک‌تر شود');

  // و لوله باید ضخامت خود را حفظ کند: هیچ رأسی نباید از منحنی دورتر از شعاع لوله باشد
  const maxAllowed = 0.085 + 1e-6;
  for (let i = 0; i <= segments; i += 1) {
    for (let j = 0; j <= 8; j += 1) {
      const vertexIndex = i * 9 + j;
      const vx = geometry.positions[vertexIndex * 3];
      const vy = geometry.positions[vertexIndex * 3 + 1];
      const vz = geometry.positions[vertexIndex * 3 + 2];
      const distance = Math.hypot(vx - points[i][0], vy - points[i][1], vz - points[i][2]);
      assert.ok(distance <= maxAllowed, `رأس لوله ${distance} از منحنی فاصله دارد`);
    }
  }
});

/* ── ریاضیات ماتریس ───────────────────────────────────────────────────── */

test('ماتریس پرسپکتیو مقادیر مورد انتظار را می‌دهد', () => {
  const out = M4.create();
  M4.perspective(out, Math.PI / 2, 1, 1, 101);

  assert.ok(Math.abs(out[0] - 1) < 1e-6, 'f/aspect باید ۱ باشد');
  assert.ok(Math.abs(out[5] - 1) < 1e-6, 'f باید ۱ باشد');
  assert.equal(out[11], -1);
  assert.ok(Math.abs(out[10] - (101 + 1) / (1 - 101)) < 1e-6, 'درایهٔ عمق نادرست است');
  assert.ok(Math.abs(out[14] - (2 * 101 * 1) / (1 - 101)) < 1e-6, 'درایهٔ ترجمهٔ عمق نادرست است');
  assert.equal(out[15], 0);
});

test('دوربین lookAt مبدأ را به فاصلهٔ درست جلوی خود می‌برد', () => {
  const view = M4.create();
  M4.lookAt(view, [0, 0, 5], [0, 0, 0], [0, 1, 0]);

  // مبدأ باید در فضای دید روی (0, 0, −5) بیفتد
  const origin = project(view, [0, 0, 0]);
  assert.ok(Math.abs(origin.x) < 1e-6, 'x باید صفر باشد');
  assert.ok(Math.abs(origin.y) < 1e-6, 'y باید صفر باشد');
  assert.ok(Math.abs(origin.z + 5) < 1e-6, `z باید −۵ باشد، بود ${origin.z}`);

  // نقطهٔ سمت راست دوربین باید x مثبت بگیرد
  const right = project(view, [1, 0, 0]);
  assert.ok(right.x > 0, 'نقطهٔ سمت راست باید x مثبت داشته باشد');
});

test('ضرب ماتریس: یکه × A = A و ترتیب ضرب مهم است', () => {
  const identity = M4.create();
  identity[0] = identity[5] = identity[10] = identity[15] = 1;

  const a = M4.create();
  M4.compose(a, 0.3, -0.7, 1.1, 2, -3, 4, 1.5);

  const product = M4.create();
  M4.multiply(product, identity, a);
  for (let i = 0; i < 16; i += 1) {
    assert.ok(Math.abs(product[i] - a[i]) < 1e-6, `درایهٔ ${i} در ضرب با یکه تغییر کرد`);
  }

  // ضرب جابه‌جایی‌پذیر نیست: A×B ≠ B×A در حالت کلی
  const b = M4.create();
  M4.compose(b, 0, 0, 0, 5, 0, 0, 1);
  const ab = M4.create();
  const ba = M4.create();
  M4.multiply(ab, a, b);
  M4.multiply(ba, b, a);
  let differs = false;
  for (let i = 0; i < 16; i += 1) if (Math.abs(ab[i] - ba[i]) > 1e-6) differs = true;
  assert.ok(differs, 'ضرب ماتریس‌ها باید ترتیب‌دار باشد');
});

test('compose جابه‌جایی را در ستون آخر می‌گذارد و چرخش ۹۰ درجه درست است', () => {
  const m = M4.create();
  M4.compose(m, 0, Math.PI / 2, 0, 7, -2, 3, 1);

  assert.ok(Math.abs(m[12] - 7) < 1e-6, 'x جابه‌جایی');
  assert.ok(Math.abs(m[13] + 2) < 1e-6, 'y جابه‌جایی');
  assert.ok(Math.abs(m[14] - 3) < 1e-6, 'z جابه‌جایی');
  assert.equal(m[15], 1);

  // چرخش ۹۰ درجه حول Y، بدون جابه‌جایی: (1,0,0) باید به (0,0,−1) برود
  const rotationOnly = M4.create();
  M4.compose(rotationOnly, 0, Math.PI / 2, 0, 0, 0, 0, 1);
  const p = project(rotationOnly, [1, 0, 0]);
  assert.ok(Math.abs(p.x) < 1e-6, `x باید صفر شود، شد ${p.x}`);
  assert.ok(Math.abs(p.y) < 1e-6, `y باید صفر شود، شد ${p.y}`);
  assert.ok(Math.abs(p.z + 1) < 1e-6, `z باید −۱ شود، شد ${p.z}`);

  // و با جابه‌جایی، نقطه باید به همان اندازه جابه‌جا شود
  const withTranslation = project(m, [1, 0, 0]);
  assert.ok(Math.abs(withTranslation.x - 7) < 1e-6, `نقطهٔ چرخیده باید ۷ واحد جابه‌جا شود، شد ${withTranslation.x}`);
});

test('ماتریس نرمال برای چرخش خالص همان چرخش است و نسبت به مقیاس یکنواخت جهت را نگه می‌دارد', () => {
  const rotation = M4.create();
  M4.compose(rotation, 0.4, 1.2, -0.3, 0, 0, 0, 1);

  const scaled = M4.create();
  M4.compose(scaled, 0.4, 1.2, -0.3, 0, 0, 0, 3.5);

  const normalFromRotation = new Float32Array(9);
  const normalFromScaled = new Float32Array(9);
  M4.normalMat3(normalFromRotation, rotation);
  M4.normalMat3(normalFromScaled, scaled);

  // چرخش خالص: ماتریس نرمال باید دقیقاً همان چرخش باشد
  const rotationComponents = [
    rotation[0], rotation[1], rotation[2],
    rotation[4], rotation[5], rotation[6],
    rotation[8], rotation[9], rotation[10],
  ];
  for (let i = 0; i < 9; i += 1) {
    assert.ok(
      Math.abs(normalFromRotation[i] - rotationComponents[i]) < 1e-5,
      `ماتریس نرمال با چرخش خالص یکسان نیست (درایهٔ ${i})`
    );
  }

  // مقیاس یکنواخت: جهت نرمال باید حفظ شود، یعنی دو ماتریس باید متناسب باشند.
  // (شیدر خودش نرمال را یکه می‌کند، پس ضریب ثابت بی‌اثر است.)
  let ratio = null;
  for (let i = 0; i < 9; i += 1) {
    if (Math.abs(rotationComponents[i]) < 1e-6) {
      assert.ok(Math.abs(normalFromScaled[i]) < 1e-6, `درایهٔ ${i} باید صفر بماند`);
      continue;
    }
    const current = normalFromScaled[i] / rotationComponents[i];
    if (ratio === null) ratio = current;
    else {
      assert.ok(
        Math.abs(current - ratio) < 1e-5,
        `نسبت درایهٔ ${i} با بقیه یکی نیست؛ جهت نرمال به‌هم ریخته است`
      );
    }
  }
  assert.ok(ratio !== null && Number.isFinite(ratio) && Math.abs(ratio) > 1e-6, 'نسبت نامعتبر است');
});

test('ماتریس نرمال زیر مقیاس نامساوی درست کار می‌کند (وارونگی نرمال)', () => {
  // مقیاس غیریکنواخت: ۲ برابر روی محور X
  const m = M4.create();
  m[0] = 2;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;

  const normal = new Float32Array(9);
  M4.normalMat3(normal, m);

  // وارونِ ترانهادهٔ diag(2,1,1) می‌شود diag(0.5,1,1)
  assert.ok(Math.abs(normal[0] - 0.5) < 1e-6, `N00 باید ۰٫۵ باشد، بود ${normal[0]}`);
  assert.ok(Math.abs(normal[4] - 1) < 1e-6, `N11 باید ۱ باشد، بود ${normal[4]}`);
  assert.ok(Math.abs(normal[8] - 1) < 1e-6, `N22 باید ۱ باشد، بود ${normal[8]}`);

  // درایه‌های خارج از قطر باید صفر بمانند
  for (const index of [1, 2, 3, 5, 6, 7]) {
    assert.ok(Math.abs(normal[index]) < 1e-6, `درایهٔ ${index} باید صفر باشد`);
  }
});

/* ── چیدمان صحنه: مهم‌ترین سنجه — آیا چیزی دیده می‌شود؟ ────────────────── */

test('همهٔ اجسام صحنه داخل میدان دید دوربین و جلوی آن می‌افتند', () => {
  assertAllVerticesInFrame(false);
});

test('چیدمان موبایل جمع‌وجورتر است و اشکالی از کادر بیرون نمی‌زند', () => {
  const desktop = buildLayout(THEME, false);
  const mobile = buildLayout(THEME, true);
  assert.deepEqual(desktop.map((actor) => actor.kind), PART_NAMES);
  assert.deepEqual(mobile.map((actor) => actor.name), PART_NAMES);
  assert.ok(mobile.every((actor) => actor.group === 'hearing-path'));

  // روی موبایل اجسام به مرکز نزدیک‌تر می‌شوند تا کادر باریک‌تر را پر کنند
  const desktopSpread = Math.max(...desktop.map((a) => Math.abs(a.base[0])));
  const mobileSpread = Math.max(...mobile.map((a) => Math.abs(a.base[0])));
  assert.ok(mobileSpread < desktopSpread, 'چیدمان موبایل باید جمع‌وجورتر باشد');
  assertAllVerticesInFrame(true);
});

test('در هر مرحله فقط گروه مربوط برجسته است و رنگ‌ها معتبر می‌مانند', () => {
  const actors = buildLayout(THEME, false);
  const activeGroups = [
    ['helix', 'antihelix', 'concha', 'lobe'],
    ['canal'],
    ['eardrum', 'ossicles'],
    ['cochlea'],
  ];
  const times = [0, 4.6, 8.5, 12.3, 16.1, -0.1];
  for (const isDark of [false, true]) {
    for (const elapsed of times) {
      const stage = getNarrativeStage(elapsed);
      paintHearingPath(actors, { ...THEME, isDark }, elapsed);
      const active = actors.filter((actor) => actor.highlight === 1).map((actor) => actor.kind);
      assert.deepEqual(active, activeGroups[stage], `گروه نادرست در زمان ${elapsed}`);
      assert.equal(actors.filter((actor) => actor.highlight !== 0 && actor.highlight !== 1).length, 0);
      for (const actor of actors) {
        assert.equal(actor.color.length, 3);
        for (const channel of actor.color) {
          assert.ok(Number.isFinite(channel) && channel >= 0 && channel <= 1, `کانال نامعتبر: ${channel}`);
        }
      }
    }
  }
});

test('حالت کاهش حرکت همیشه فقط حلزون را در مرحلهٔ پایانی برجسته می‌کند', () => {
  const actors = buildLayout(THEME, true);
  for (const elapsed of [-100, 0, 4.6, 8.5, 12.3, 1e9]) {
    assert.equal(getNarrativeStage(elapsed, true), 3);
    paintHearingPath(actors, THEME, elapsed, true);
    assert.deepEqual(actors.filter((actor) => actor.highlight === 1).map((actor) => actor.kind), ['cochlea']);
    assert.equal(actors.filter((actor) => actor.highlight !== 0).length, 1);
  }
});
