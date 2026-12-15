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
  buildIcosphere,
  buildTorus,
  buildTube,
  buildSpiral,
  buildLayout,
} from '../public/js/hero-3d.js';

/* ── ابزار کمکی ────────────────────────────────────────────────────────── */

const THEME = {
  isDark: true,
  brand: [0.435, 0.549, 1],
  brand2: [0.204, 0.82, 0.769],
  brand3: [0.655, 0.545, 0.98],
  gold: [0.961, 0.769, 0.318],
};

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
  assert.ok(vertexCount < 65536, `${name}: تعداد رأس ${vertexCount} برای Uint16 زیاد است`);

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

test('همهٔ هندسه‌ها ساختار سالم دارند و نرمال‌هایشان واحد است', () => {
  assertGeometrySane('کره', buildIcosphere(2));
  assertGeometrySane('حلقه', buildTorus(1, 0.32, 32, 14));
  assertGeometrySane('مارپیچ', buildSpiral(3.1, 120, 8, 0.085));
});

test('کرهٔ چندوجهی روی سطح واحد می‌نشیند و با تقسیم بیشتر نرم‌تر می‌شود', () => {
  const coarse = buildIcosphere(0);
  const fine = buildIcosphere(2);

  // همهٔ رأس‌ها باید دقیقاً روی کرهٔ واحد باشند
  for (let i = 0; i < fine.positions.length; i += 3) {
    const r = Math.hypot(fine.positions[i], fine.positions[i + 1], fine.positions[i + 2]);
    assert.ok(Math.abs(r - 1) < 1e-6, `رأس بیرون از کرهٔ واحد: r=${r}`);
  }

  // هر تقسیم، هر مثلث را به چهار مثلث می‌شکند: ۲۰ مثلث → ۸۰ → ۳۲۰
  assert.equal(coarse.indices.length / 3, 20);
  assert.equal(fine.indices.length / 3, 320);
});

test('حلقه ضخامت درست دارد: فاصلهٔ رأس‌ها از مرکز بین R−r و R+r است', () => {
  const R = 1;
  const r = 0.32;
  const { positions } = buildTorus(R, r, 32, 14);

  for (let i = 0; i < positions.length; i += 3) {
    const distance = Math.hypot(positions[i], positions[i + 1], positions[i + 2]);
    assert.ok(
      distance >= R - r - 1e-6 && distance <= R + r + 1e-6,
      `فاصلهٔ ${distance} بیرون از بازهٔ [${R - r}, ${R + r}] است`
    );
  }
});

test('مارپیچ حلزونی به‌تدریج باریک می‌شود (شبیه حلزون گوش)', () => {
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
  const actors = buildLayout(THEME, false);
  assert.ok(actors.length >= 4, 'تعداد اجسام صحنه کم است');

  const aspect = 1440 / 1000;
  const proj = M4.create();
  const view = M4.create();
  const mvp = M4.create();
  const eye = [0, 0, 7.2];

  M4.perspective(proj, (52 * Math.PI) / 180, aspect, 0.1, 60);
  M4.lookAt(view, eye, [0, 0, 0], [0, 1, 0]);
  M4.multiply(mvp, proj, view);

  for (const actor of actors) {
    const point = project(mvp, actor.base);

    // w مثبت یعنی نقطه جلوی دوربین است (پشت دوربین نباشد)
    assert.ok(point.w > 0, `جسم «${actor.kind}» پشت دوربین است (w=${point.w})`);

    // مرکز جسم باید داخل کادر بیفتد
    assert.ok(
      Math.abs(point.x) <= 1,
      `جسم «${actor.kind}» افقی از کادر بیرون است (ndc.x=${point.x.toFixed(3)})`
    );
    assert.ok(
      Math.abs(point.y) <= 1,
      `جسم «${actor.kind}» عمودی از کادر بیرون است (ndc.y=${point.y.toFixed(3)})`
    );

    // و در بازهٔ عمق مجاز باشد
    assert.ok(
      point.z >= -1 && point.z <= 1,
      `جسم «${actor.kind}» بیرون از بازهٔ عمق است (ndc.z=${point.z.toFixed(3)})`
    );

    // مقیاس باید مثبت و معقول باشد
    assert.ok(actor.scale > 0.2 && actor.scale < 4, `مقیاس نامعقول: ${actor.scale}`);
  }
});

test('چیدمان موبایل جمع‌وجورتر است و اشکالی از کادر بیرون نمی‌زند', () => {
  const desktop = buildLayout(THEME, false);
  const mobile = buildLayout(THEME, true);
  assert.equal(desktop.length, mobile.length, 'تعداد اجسام باید یکی بماند');

  // روی موبایل اجسام به مرکز نزدیک‌تر می‌شوند تا کادر باریک‌تر را پر کنند
  const desktopSpread = Math.max(...desktop.map((a) => Math.abs(a.base[0])));
  const mobileSpread = Math.max(...mobile.map((a) => Math.abs(a.base[0])));
  assert.ok(mobileSpread < desktopSpread, 'چیدمان موبایل باید جمع‌وجورتر باشد');

  // با نسبت تصویر باریک موبایل هم باید همه داخل کادر باشند
  const aspect = 390 / 700;
  const proj = M4.create();
  const view = M4.create();
  const mvp = M4.create();
  M4.perspective(proj, (52 * Math.PI) / 180, aspect, 0.1, 60);
  M4.lookAt(view, [0, 0, 7.2], [0, 0, 0], [0, 1, 0]);
  M4.multiply(mvp, proj, view);

  for (const actor of mobile) {
    const point = project(mvp, actor.base);
    assert.ok(point.w > 0, `جسم «${actor.kind}» روی موبایل پشت دوربین است`);
    assert.ok(
      Math.abs(point.x) <= 1,
      `جسم «${actor.kind}» روی موبایل افقی بیرون است (${point.x.toFixed(3)})`
    );
  }
});

test('رنگ اجسام از پالت تم می‌آید و مقدار نامعتبر ندارد', () => {
  const actors = buildLayout(THEME, false);
  for (const actor of actors) {
    assert.ok(Array.isArray(actor.color), 'رنگ باید آرایهٔ RGB باشد');
    assert.equal(actor.color.length, 3);
    for (const channel of actor.color) {
      assert.ok(Number.isFinite(channel) && channel >= 0 && channel <= 1, `کانال رنگ نامعتبر: ${channel}`);
    }
  }
});
