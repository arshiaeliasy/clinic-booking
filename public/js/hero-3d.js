/**
 * hero-3d.js — موتور سه‌بعدی خودبسندهٔ بخش هیرو
 *
 * چرا کتابخانهٔ آماده استفاده نشده؟
 *   این پروژه عمداً هیچ وابستگی بیرونی ندارد و هدر CSP آن `script-src 'self'` است؛
 *   بنابراین نه CDN بارگذاری می‌شود و نه بستهٔ npm مجاز است. این فایل یک رندرر
 *   کوچک و کامل WebGL است که همه‌چیز را خودش می‌سازد.
 *
 * چه چیزی می‌سازد؟
 *   • هشت هندسهٔ رویه‌تولید برای نمای مفهومی لاله، مجرا، پرده، استخوانچه‌ها و حلزون
 *   • مسیر پیوستهٔ کانال→پرده→استخوانچه‌ها→حلزون با لنگرهای مشترک
 *   • نورپردازی دوطرفه و برجسته‌سازی مرحله‌ای فقط با رنگ --brand
 *   • پس‌زمینهٔ کاملاً شفاف تا تم روشن/تاریک سایت خودکار دنبال شود
 *
 * رفتار:
 *   • با prefers-reduced-motion فقط یک فریم ایستا رسم می‌شود
 *   • با پنهان‌شدن تب یا خروج هیرو از دید، رندر متوقف می‌شود
 *   • روی موبایل: هندسهٔ سبک‌تر و سقف پایین‌تر pixel ratio
 */

const CONTAINER_SELECTOR = '#hero3d';
const REDUCE_MOTION = '(prefers-reduced-motion: reduce)';
const FINE_HOVER = '(hover:hover) and (pointer:fine)';
const BRAND_FALLBACK = '#3ec9b0';
const REDUCED_TIME = 1.2;
const REDUCED_STAGE = 3;
const REDUCED_CAPTION = 'نمای مفهومی ایستای مسیر شنیدن؛ از مجرای گوش تا حلزون، بدون انیمیشن.';
const TONES = {
  helix: [0.73, 0.83, 0.79],
  antihelix: [0.69, 0.80, 0.76],
  concha: [0.62, 0.76, 0.71],
  canal: [0.61, 0.75, 0.70],
  eardrum: [0.77, 0.84, 0.81],
  ossicles: [0.88, 0.90, 0.87],
  cochlea: [0.66, 0.81, 0.76],
  lobe: [0.73, 0.83, 0.79],
};
const STAGES = [
  { at: 0, parts: ['helix', 'antihelix', 'concha', 'lobe'], text: 'نمای مفهومی: گردش صدا از لالهٔ گوش به مجرای گوش.' },
  { at: 0.28, parts: ['canal'], text: 'نمای مفهومی: صدا در مجرای گوش به پردهٔ صماخ می‌رسد.' },
  { at: 0.52, parts: ['eardrum', 'ossicles'], text: 'نمای مفهومی: لرزش پردهٔ صماخ به سه استخوانچهٔ گوش میانی منتقل می‌شود.' },
  { at: 0.76, parts: ['cochlea'], text: 'نمای مفهومی: حلزون گوش، مقصد لرزش‌ها در مسیر شنیدن.' },
];

/* ═══════════════════════════════════════════════════════════════════════
   ریاضیات ماتریس — فقط آن‌چه لازم داریم (ستون‌مبنا، مطابق WebGL)
   ═══════════════════════════════════════════════════════════════════════ */

export const M4 = {
  create: () => new Float32Array(16),

  perspective(out, fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2);
    const nf = 1 / (near - far);
    out.fill(0);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = (far + near) * nf;
    out[11] = -1;
    out[14] = 2 * far * near * nf;
    return out;
  },

  lookAt(out, eye, center, up) {
    let zx = eye[0] - center[0];
    let zy = eye[1] - center[1];
    let zz = eye[2] - center[2];
    let zl = Math.hypot(zx, zy, zz) || 1;
    zx /= zl;
    zy /= zl;
    zz /= zl;

    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    let xl = Math.hypot(xx, xy, xz);
    if (xl < 1e-6) {
      xx = 1;
      xy = 0;
      xz = 0;
    } else {
      xx /= xl;
      xy /= xl;
      xz /= xl;
    }

    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;

    out[0] = xx;
    out[1] = yx;
    out[2] = zx;
    out[3] = 0;
    out[4] = xy;
    out[5] = yy;
    out[6] = zy;
    out[7] = 0;
    out[8] = xz;
    out[9] = yz;
    out[10] = zz;
    out[11] = 0;
    out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    out[15] = 1;
    return out;
  },

  /** out = a × b */
  multiply(out, a, b) {
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4];
      const b1 = b[c * 4 + 1];
      const b2 = b[c * 4 + 2];
      const b3 = b[c * 4 + 3];
      out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  },

  /**
   * ساخت ماتریس مدل از چرخش اویلری (Rz·Ry·Rx)، جابه‌جایی و مقیاس یکنواخت.
   * برای مقیاس یکنواخت، همان بخش چرخشی ماتریس، ماتریس نرمال هم هست.
   */
  compose(out, rx, ry, rz, tx, ty, tz, s) {
    const cx = Math.cos(rx);
    const sx = Math.sin(rx);
    const cy = Math.cos(ry);
    const sy = Math.sin(ry);
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);

    const m00 = cz * cy;
    const m01 = cz * sy * sx - sz * cx;
    const m02 = cz * sy * cx + sz * sx;
    const m10 = sz * cy;
    const m11 = sz * sy * sx + cz * cx;
    const m12 = sz * sy * cx - cz * sx;
    const m20 = -sy;
    const m21 = cy * sx;
    const m22 = cy * cx;

    out[0] = m00 * s;
    out[1] = m10 * s;
    out[2] = m20 * s;
    out[3] = 0;
    out[4] = m01 * s;
    out[5] = m11 * s;
    out[6] = m21 * s;
    out[7] = 0;
    out[8] = m02 * s;
    out[9] = m12 * s;
    out[10] = m22 * s;
    out[11] = 0;
    out[12] = tx;
    out[13] = ty;
    out[14] = tz;
    out[15] = 1;
    return out;
  },

  /** ماتریس نرمال (۳×۳) از بخش چرخشی ماتریس مدل با فرض مقیاس یکنواخت */
  normalMat3(out, m) {
    const inv = 1 / (m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]) || 1);
    out[0] = (m[5] * m[10] - m[6] * m[9]) * inv;
    out[1] = (m[6] * m[8] - m[4] * m[10]) * inv;
    out[2] = (m[4] * m[9] - m[5] * m[8]) * inv;
    out[3] = (m[2] * m[9] - m[1] * m[10]) * inv;
    out[4] = (m[0] * m[10] - m[2] * m[8]) * inv;
    out[5] = (m[1] * m[8] - m[0] * m[9]) * inv;
    out[6] = (m[1] * m[6] - m[2] * m[5]) * inv;
    out[7] = (m[2] * m[4] - m[0] * m[6]) * inv;
    out[8] = (m[0] * m[5] - m[1] * m[4]) * inv;
    return out;
  },
};

/* ═══════════════════════════════════════════════════════════════════════
   هندسه‌ها — همه رویه‌تولید، بدون فایل بیرونی
   ═══════════════════════════════════════════════════════════════════════ */

/** لولهٔ پیرامون یک منحنی — برای ساخت مارپیچ حلزونی */
export function buildTube(points, sides, tubeRadius) {
  const positions = [];
  const normals = [];
  const indices = [];
  const rings = points.length;
  const ref = [0, 0, 1];

  for (let i = 0; i < rings; i++) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(rings - 1, i + 1)];

    let tx = next[0] - prev[0];
    let ty = next[1] - prev[1];
    let tz = next[2] - prev[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;

    // بردار نرمال عمود بر مماس
    let nx = ty * ref[2] - tz * ref[1];
    let ny = tz * ref[0] - tx * ref[2];
    let nz = tx * ref[1] - ty * ref[0];
    let nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-6) {
      nx = 1;
      ny = 0;
      nz = 0;
      nl = 1;
    }
    nx /= nl;
    ny /= nl;
    nz /= nl;

    // بردار دوسویه‌ی عمود: b = t × n
    const bx = ty * nz - tz * ny;
    const by = tz * nx - tx * nz;
    const bz = tx * ny - ty * nx;

    for (let j = 0; j <= sides; j++) {
      const v = (j / sides) * Math.PI * 2;
      const cv = Math.cos(v);
      const sv = Math.sin(v);
      const ox = nx * cv + bx * sv;
      const oy = ny * cv + by * sv;
      const oz = nz * cv + bz * sv;
      positions.push(p[0] + ox * tubeRadius, p[1] + oy * tubeRadius, p[2] + oz * tubeRadius);
      normals.push(ox, oy, oz);
    }
  }

  const rowLength = sides + 1;
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * rowLength + j;
      const b = (i + 1) * rowLength + j;
      const c = (i + 1) * rowLength + j + 1;
      const d = i * rowLength + j + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint16Array(indices),
  };
}

/** مارپیچ مخروطی — اشاره‌ای به حلزون گوش (cochlea) */
export function buildSpiral(turns = 3.1, segments = 220, sides = 10, tube = 0.085) {
  const points = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = t * Math.PI * 2 * turns;
    // شعاع به‌تدریج کم می‌شود تا شکل حلزونی بگیرد
    const r = 1.12 * (1 - 0.74 * t);
    points.push([r * Math.cos(angle), r * Math.sin(angle), (t - 0.5) * 0.95]);
  }
  return buildTube(points, sides, tube);
}

/* ═══════════════════════════════════════════════════════════════════════
   هندسه‌های اختصاصی گوش — نمای مفهومی سبک از مسیر شنیدن
   همه چیز رویه‌تولید است؛ هیچ فایل مدل یا کتابخانهٔ بیرونی لازم نیست.
   ═══════════════════════════════════════════════════════════════════════ */

/** نمونه‌برداری نرم (Catmull–Rom) از چند نقطهٔ کنترلی سه‌بعدی */
export function catmullRom(control, samplesPerSegment = 16) {
  const pts = [];
  const n = control.length;
  if (n < 2) return control.slice();
  const at = (i) => control[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < n - 1; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const steps = samplesPerSegment;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const q = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        q[k] =
          0.5 *
          (2 * p1[k] +
            (-p0[k] + p2[k]) * t +
            (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
            (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
      }
      pts.push(q);
    }
  }
  pts.push(control[n - 1].slice());
  return pts;
}

/** کاسهٔ بیضوی (لاتین‌سطح) — حفرهٔ لالهٔ گوش؛ دهانه رو به دوربین (+Z) */
export function buildDish({ rx = 0.52, ry = 0.74, depth = 0.42, rings = 22, segments = 48 } = {}) {
  const positions = [];
  const normals = [];
  const indices = [];
  for (let i = 0; i <= rings; i++) {
    // r=0 مرکز گودترین نقطه، r=1 لبهٔ کاسه
    const r = i / rings;
    for (let j = 0; j <= segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const x = rx * r * ca;
      const y = ry * r * sa;
      // نمای یک‌چهارم بیضی: مرکز عقب‌تر، لبه جلویی‌تر
      const z = -depth * (1 - r * r);
      positions.push(x, y, z);
      // نرمال تقریبی سطح (به سمت داخل کاسه)
      const nx = (x / (rx * rx)) * 0.5;
      const ny = (y / (ry * ry)) * 0.5;
      const nz = 1;
      const nl = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / nl, ny / nl, nz / nl);
    }
  }
  const row = segments + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * row + j;
      const b = (i + 1) * row + j;
      const c = (i + 1) * row + j + 1;
      const d = i * row + j + 1;
      indices.push(a, b, d, b, c, d);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint16Array(indices),
  };
}

/** کرهٔ بیضوی (UV sphere) — برای لالهٔ گوش و تراگوس */
export function buildEllipsoid({ rx = 0.4, ry = 0.5, rz = 0.3, lat = 20, lon = 28 } = {}) {
  const positions = [];
  const normals = [];
  const indices = [];
  for (let i = 0; i <= lat; i++) {
    const v = (i / lat) * Math.PI;
    const sv = Math.sin(v);
    const cv = Math.cos(v);
    for (let j = 0; j <= lon; j++) {
      const u = (j / lon) * Math.PI * 2;
      const cu = Math.cos(u);
      const su = Math.sin(u);
      const x = sv * cu;
      const y = cv;
      const z = sv * su;
      positions.push(x * rx, y * ry, z * rz);
      const nx = x / rx;
      const ny = y / ry;
      const nz = z / rz;
      const nl = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / nl, ny / nl, nz / nl);
    }
  }
  const row = lon + 1;
  for (let i = 0; i < lat; i++) {
    for (let j = 0; j < lon; j++) {
      const a = i * row + j;
      const b = (i + 1) * row + j;
      const c = (i + 1) * row + j + 1;
      const d = i * row + j + 1;
      indices.push(a, b, d, b, c, d);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint16Array(indices),
  };
}

/** جابه‌جایی هندسه در فضای مدل (برای چسباندن قطعات گوش روی هم) */
function translateGeometry(geometry, [dx, dy, dz]) {
  const positions = geometry.positions.slice();
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] += dx;
    positions[i + 1] += dy;
    positions[i + 2] += dz;
  }
  return { positions, normals: geometry.normals.slice(), indices: geometry.indices.slice() };
}

/** ادغام چند هندسه در یک مش (برای کاسه + تراگوس یا سه استخوانچه) */
export function mergeGeometries(list) {
  let vertexCount = 0;
  let indexCount = 0;
  for (const g of list) {
    vertexCount += g.positions.length / 3;
    indexCount += g.indices.length;
  }
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const indices = new Uint16Array(indexCount);
  let vOffset = 0;
  let iOffset = 0;
  for (const g of list) {
    positions.set(g.positions, vOffset * 3);
    normals.set(g.normals, vOffset * 3);
    for (let i = 0; i < g.indices.length; i++) indices[iOffset + i] = g.indices[i] + vOffset;
    vOffset += g.positions.length / 3;
    iOffset += g.indices.length;
  }
  return { positions, normals, indices };
}

/** لوله با شعاع متغیر در طول منحنی — برای برجستگی بیرونی گوش (هلیکس) */
function buildTaperedTube(points, sides, radiusFn) {
  const base = buildTube(points, sides, 1);
  const positions = base.positions.slice();
  const normals = base.normals.slice();
  const rings = points.length;
  const row = sides + 1;
  for (let i = 0; i < rings; i++) {
    const p = points[i];
    const radius = radiusFn(i / Math.max(1, rings - 1));
    for (let j = 0; j < row; j++) {
      const idx = (i * row + j) * 3;
      // buildTube با شعاع ۱ ساخته شده؛ مرکز مقطع = نقطهٔ منحنی + بردار شعاع
      positions[idx] = p[0] + normals[idx] * radius;
      positions[idx + 1] = p[1] + normals[idx + 1] * radius;
      positions[idx + 2] = p[2] + normals[idx + 2] * radius;
    }
  }
  return { positions, normals, indices: base.indices.slice() };
}

/** چهار قطعهٔ لالهٔ گوش در فضای محلی: هلیکس، آنتی‌هلیکس، کاسه، لاله/تراگوس */
export function buildEarParts(quality = 'desktop') {
  const hi = quality !== 'mobile';
  const segments = hi ? 18 : 10;
  const sides = hi ? 12 : 8;

  // هلیکس — از نزدیکی لاله بالا می‌رود، دور لبه می‌چرخد و به جلو برمی‌گردد
  const helixCurve = catmullRom(
    [
      [0.1, -1.26, 0.02],
      [-0.42, -1.38, 0.14],
      [-1.04, -1.0, 0.26],
      [-1.44, -0.3, 0.36],
      [-1.44, 0.5, 0.36],
      [-0.98, 1.18, 0.28],
      [-0.22, 1.42, 0.2],
      [0.48, 1.18, 0.12],
      [0.82, 0.56, 0.04],
      [0.62, -0.1, -0.04],
    ],
    segments
  );
  const helix = buildTaperedTube(helixCurve, sides, (t) => 0.17 * (0.88 + 0.2 * Math.sin(t * Math.PI)) - 0.035 * t);

  // آنتی‌هلیکس — برجستگی درونی موازی هلیکس
  const antiCurve = catmullRom(
    [
      [0.22, -0.94, 0.0],
      [-0.22, -1.02, 0.13],
      [-0.7, -0.62, 0.24],
      [-0.94, 0.0, 0.3],
      [-0.74, 0.64, 0.27],
      [-0.26, 0.98, 0.2],
      [0.22, 0.82, 0.13],
      [0.44, 0.36, 0.07],
      [0.36, -0.16, 0.02],
    ],
    segments
  );
  const antihelix = buildTaperedTube(antiCurve, sides, (t) => 0.09 * (0.8 + 0.35 * Math.sin(t * Math.PI)));

  // کاسهٔ گوش + تراگوس (برآمدگی کوچک جلوی مجرا) در یک مش
  const conchaBowl = translateGeometry(buildDish({ rx: 0.5, ry: 0.72, depth: 0.44, rings: hi ? 20 : 12, segments: hi ? 44 : 26 }), [0.08, -0.14, -0.02]);
  const tragus = translateGeometry(buildEllipsoid({ rx: 0.2, ry: 0.3, rz: 0.22, lat: 14, lon: 20 }), [0.58, -0.26, 0.14]);
  const concha = mergeGeometries([conchaBowl, tragus]);

  // لالهٔ گوش (پایین) — بیضوی نرم
  const lobe = translateGeometry(buildEllipsoid({ rx: 0.4, ry: 0.46, rz: 0.3, lat: hi ? 18 : 12, lon: hi ? 26 : 16 }), [-0.24, -1.24, 0.2]);

  // لنگرهای مسیر از دهانهٔ کاسه مشتق می‌شوند. همهٔ بخش‌های بعدی این نقاط را
  // مشترک می‌گیرند تا مسیر مفهومی شکاف یا پرش مکانی نداشته باشد.
  const canalStart = [0.58, -0.26, -0.08];
  const canalEnd = [1.36, -0.08, -0.2];
  const canalCurve = catmullRom([
    canalStart,
    [0.84, -0.32, -0.08],
    [1.10, -0.21, -0.17],
    canalEnd,
  ], segments);
  const canal = buildTaperedTube(canalCurve, sides, (t) => 0.20 - 0.065 * t);

  // پرده در صفحهٔ YZ قرار می‌گیرد؛ مقدار X با انحنای بیضی تغییر می‌کند.
  // محور مایل آن در امتداد مجراست و مرکز دقیقاً انتهای مجراست.
  const drum = buildDish({ rx: 0.25, ry: 0.34, depth: 0.075, rings: hi ? 12 : 8, segments: hi ? 32 : 20 });
  const drumPositions = drum.positions.slice();
  const drumNormals = drum.normals.slice();
  const tilt = 0.24;
  for (let i = 0; i < drumPositions.length; i += 3) {
    const x = drumPositions[i];
    const y = drumPositions[i + 1];
    const z = drumPositions[i + 2];
    drumPositions[i] = canalEnd[0] + z + x * tilt;
    drumPositions[i + 1] = canalEnd[1] + y;
    drumPositions[i + 2] = canalEnd[2] + x;
    const nx = drumNormals[i];
    const ny = drumNormals[i + 1];
    const nz = drumNormals[i + 2];
    const world = [nz + nx * tilt, ny, nx];
    const length = Math.hypot(...world) || 1;
    drumNormals[i] = world[0] / length;
    drumNormals[i + 1] = world[1] / length;
    drumNormals[i + 2] = world[2] / length;
  }
  const eardrum = { positions: drumPositions, normals: drumNormals, indices: drum.indices.slice() };

  const hammerStart = canalEnd.slice();
  const hammerEnd = [1.78, 0.31, -0.18];
  const anvilEnd = [2.14, 0.25, -0.13];
  const stirrupEnd = [2.34, -0.03, -0.08];
  const bone = (start, end, radius) => buildTaperedTube(
    catmullRom([start, [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2 + 0.035, (start[2] + end[2]) / 2], end], 4),
    hi ? 8 : 6,
    (t) => radius * (1.15 - 0.3 * t)
  );
  const joint = (at, size) => translateGeometry(buildEllipsoid({ rx: size * 1.2, ry: size, rz: size, lat: hi ? 10 : 7, lon: hi ? 12 : 8 }), at);
  const ossicles = mergeGeometries([
    bone(hammerStart, hammerEnd, 0.055),
    joint(hammerEnd, 0.09),
    bone(hammerEnd, anvilEnd, 0.052),
    joint(anvilEnd, 0.082),
    bone(anvilEnd, stirrupEnd, 0.044),
    joint(stirrupEnd, 0.067),
  ]);

  // حلزون رو به دوربین (+Z)، با دو و نیم دور پیوسته؛ شروع آن روی انتهای
  // استخوانچه قرار دارد تا مسیر کانال→پرده→استخوانچه‌ها→حلزون بسته شود.
  const cochleaCenter = [2.99, -0.03, -0.08];
  const cochleaRadius = 0.65;
  const cochleaPoints = [];
  const coilSegments = hi ? 160 : 96;
  for (let i = 0; i <= coilSegments; i += 1) {
    const t = i / coilSegments;
    const angle = Math.PI + t * Math.PI * 5;
    const radius = cochleaRadius * (1 - 0.91 * t);
    cochleaPoints.push([
      cochleaCenter[0] + radius * Math.cos(angle),
      cochleaCenter[1] + radius * Math.sin(angle),
      cochleaCenter[2] + 0.055 * Math.sin(t * Math.PI),
    ]);
  }
  const cochlea = buildTaperedTube(cochleaPoints, hi ? 10 : 8, (t) => 0.105 * (1 - 0.48 * t));
  const anchors = {
    concha: canalStart,
    canal: { start: canalStart, end: canalEnd },
    eardrum: { start: canalEnd, end: canalEnd },
    ossicles: { start: canalEnd, end: stirrupEnd },
    cochlea: { start: stirrupEnd, end: cochleaPoints[cochleaPoints.length - 1] },
  };
  return { helix, antihelix, concha, lobe, canal, eardrum, ossicles, cochlea, anchors };
}

/** تنها یک گروه در هر لحظه برند را دریافت می‌کند؛ بقیه خنثی می‌مانند. */
export function getNarrativeStage(elapsed, reducedMotion = false) {
  if (reducedMotion) return REDUCED_STAGE;
  const cycle = ((elapsed % 16) + 16) % 16 / 16;
  let stage = 0;
  for (let i = 1; i < STAGES.length; i += 1) if (cycle >= STAGES[i].at) stage = i;
  return stage;
}

export function paintHearingPath(list, theme, elapsed = 0, reducedMotion = false) {
  const stage = getNarrativeStage(elapsed, reducedMotion);
  const active = new Set(STAGES[stage].parts);
  const neutral = theme.isDark ? 1 : 0.86;
  for (const mesh of list) {
    const tone = TONES[mesh.kind] || TONES.helix;
    const saturation = active.has(mesh.kind) ? 0.68 : 0.08;
    mesh.highlight = active.has(mesh.kind) ? 1 : 0;
    mesh.color = tone.map((value, index) => (
      (value * (1 - saturation) + theme.brand[index] * saturation) * neutral
    ));
  }
  return list;
}

/* ═══════════════════════════════════════════════════════════════════════
   شیدرها
   ═══════════════════════════════════════════════════════════════════════ */

const MESH_VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;
uniform mat3 uNorm;
varying vec3 vNormal;
varying vec3 vWorld;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vWorld = world.xyz;
  vNormal = uNorm * aNormal;
  gl_Position = uProj * uView * world;
}
`;

const MESH_FRAG = `
precision mediump float;
uniform vec3 uColor;
uniform vec3 uTintA;
uniform vec3 uTintB;
uniform vec3 uEye;
uniform float uRim;
uniform float uGlow;
varying vec3 vNormal;
varying vec3 vWorld;

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uEye - vWorld);
  if (dot(N, V) < 0.0) N = -N;              // متریال دوطرفه

  // نور اصلی گرم از بالا-راست، نور پرکنندهٔ سرد از پایین-چپ
  vec3 L1 = normalize(vec3(0.45, 0.72, 0.72));
  vec3 L2 = normalize(vec3(-0.66, -0.25, 0.45));

  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);
  // نور نیمه‌پخته (wrap) تا سطح مثل گِل مجسمه‌سازی نرم سایه بخورد، نه براق و نئونی
  float wrap = max((dot(N, L1) + 0.35) / 1.35, 0.0);

  vec3 H1 = normalize(L1 + V);
  float spec = pow(max(dot(N, H1), 0.0), 38.0);

  // لبهٔ فرنل ملایم: فقط کمی عمق می‌دهد
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);

  vec3 color = uColor * (0.24 + 0.56 * wrap + 0.20 * diff1)
             + uTintB * diff2 * uGlow * 0.55
             + uTintA * fres * uRim * 0.35
             + vec3(spec) * 0.38;

  gl_FragColor = vec4(color, 1.0);
}
`;

/* ═══════════════════════════════════════════════════════════════════════
   ابزارهای WebGL
   ═══════════════════════════════════════════════════════════════════════ */

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`خطای کامپایل شیدر: ${log}`);
  }
  return shader;
}

function createProgram(gl, vertSource, fragSource) {
  const program = gl.createProgram();
  const vert = compile(gl, gl.VERTEX_SHADER, vertSource);
  const frag = compile(gl, gl.FRAGMENT_SHADER, fragSource);
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`خطای لینک برنامه: ${log}`);
  }
  return program;
}

function uploadGeometry(gl, program, geometry) {
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  // موقعیت و نرمال در یک بافر درهم‌بافته ذخیره می‌شوند: [px,py,pz,nx,ny,nz]
  const count = geometry.positions.length / 3;
  const interleaved = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) {
    interleaved[i * 6] = geometry.positions[i * 3];
    interleaved[i * 6 + 1] = geometry.positions[i * 3 + 1];
    interleaved[i * 6 + 2] = geometry.positions[i * 3 + 2];
    interleaved[i * 6 + 3] = geometry.normals[i * 3];
    interleaved[i * 6 + 4] = geometry.normals[i * 3 + 1];
    interleaved[i * 6 + 5] = geometry.normals[i * 3 + 2];
  }
  gl.bufferData(gl.ARRAY_BUFFER, interleaved, gl.STATIC_DRAW);

  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.indices, gl.STATIC_DRAW);

  return {
    vbo,
    ibo,
    indexCount: geometry.indices.length,
    aPos: gl.getAttribLocation(program, 'aPos'),
    aNormal: gl.getAttribLocation(program, 'aNormal'),
  };
}

function hexToRgb(value, fallback) {
  const text = (value || '').trim();
  const short = /^#([0-9a-f]{3})$/i.exec(text);
  const long = /^#([0-9a-f]{6})$/i.exec(text);
  let hex = null;
  if (long) hex = long[1];
  else if (short) hex = short[1].split('').map((c) => c + c).join('');
  if (!hex) return fallback;
  return [
    parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255,
    parseInt(hex.slice(4, 6), 16) / 255,
  ];
}

/** خواندن رنگ‌های تم از متغیرهای CSS تا با تم روشن/تاریک هماهنگ بماند */
function readTheme() {
  const style = getComputedStyle(document.documentElement);
  const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
  const fallback = hexToRgb(BRAND_FALLBACK, [0.243, 0.788, 0.690]);
  const brand = hexToRgb(style.getPropertyValue('--brand'), fallback);
  return {
    isDark,
    brand,
    brand2: brand.slice(),
  };
}

/* ═══════════════════════════════════════════════════════════════════════
   چیدمان صحنه — چند شیء در عمق‌های مختلف، مرکز برای متن آزاد می‌ماند
   ═══════════════════════════════════════════════════════════════════════ */

export function buildLayout(theme, isMobile) {
  // در چیدمان راست‌به‌چپ، ستون متن سمت راست و «برگهٔ نوبت» سمت چپ است.
  // مدل سه‌بعدی گوش پشت برگه در نیمهٔ چپ می‌نشیند تا مزاحم متن نباشد؛
  // روی موبایل کوچک‌تر و کمی عقب‌تر، پشت برگهٔ نوبت قرار می‌گیرد.
  const size = isMobile ? 0.716 : 0.938;
  const center = isMobile ? [-0.90, -0.1, -0.8] : [-4.20, 0.1, -1.0];

  const parts = [
    { kind: 'helix', phase: 0.2 },
    { kind: 'antihelix', phase: 0.9 },
    { kind: 'concha', phase: 1.7 },
    { kind: 'canal', phase: 2.0 },
    { kind: 'eardrum', phase: 2.2 },
    { kind: 'ossicles', phase: 2.3 },
    { kind: 'cochlea', phase: 2.4 },
    { kind: 'lobe', phase: 2.5 },
  ];

  return parts.map(({ kind, phase }) => ({
    kind,
    name: kind,
    color: theme.brand,
    base: center.slice(),
    scale: size,
    group: 'hearing-path',
    floatAmp: 0,
    phase,
  }));
}

/* ═══════════════════════════════════════════════════════════════════════
   راه‌اندازی
   ═══════════════════════════════════════════════════════════════════════ */

const HERO_FALLBACK_TEXT = 'نمای تعاملی سه‌بعدی در دسترس نیست؛ محتوای هیرو و نوبت‌دهی بدون آن در دسترس‌اند.';
const HERO_CAPTION_FALLBACK = 'فهرست نوبت‌های آزاد بدون نمای سه‌بعدی نیز قابل استفاده است.';
const HERO_CAPTION_ACTIVE = 'نمای مفهومی مسیر شنیدن؛ از لاله و مجرای گوش تا پردهٔ صماخ و حلزون.';

// وضعیت ماژول حتی پس از شکست boot یا destroy باید برای تشخیص باقی بماند.
const diagnostics = {
  destroyed: false,
  restores: 0,
  restoreFailures: 0,
  contextLosses: 0,
  contextGeneration: 0,
  fallback: true,
  fallbackReason: 'initializing',
};

function updateCaption(text) {
  const caption = document.querySelector('#heroStageCaptionText');
  if (caption) caption.textContent = text;
}

function showHeroFallback(reason = 'webgl-unavailable') {
  const container = document.querySelector(CONTAINER_SELECTOR);
  diagnostics.fallback = true;
  diagnostics.fallbackReason = reason;
  if (!container) return;

  container.setAttribute('aria-hidden', 'false');
  let fallback = container.querySelector('[data-hero3d-fallback]');
  if (!fallback) {
    fallback = document.createElement('p');
    fallback.className = 'hero-3d-fallback';
    fallback.dataset.hero3dFallback = '';
    fallback.style.cssText = 'max-width:28rem;margin:1rem;color:var(--muted);font-size:.875rem;line-height:1.8;pointer-events:none;';
    container.appendChild(fallback);
  }
  fallback.textContent = reason === 'context-lost'
    ? 'نمای سه‌بعدی موقتاً در دسترس نیست؛ محتوای هیرو و نوبت‌دهی همچنان در دسترس‌اند.'
    : HERO_FALLBACK_TEXT;
  updateCaption(reason === 'context-lost'
    ? 'نمای سه‌بعدی موقتاً در دسترس نیست؛ فهرست نوبت‌های آزاد همچنان قابل استفاده است.'
    : HERO_CAPTION_FALLBACK);
}

function showHeroScene(reducedMotion = false) {
  const container = document.querySelector(CONTAINER_SELECTOR);
  diagnostics.fallback = false;
  diagnostics.fallbackReason = null;
  container?.setAttribute('aria-hidden', 'true');
  container?.querySelector('[data-hero3d-fallback]')?.remove();
  updateCaption(reducedMotion ? REDUCED_CAPTION : HERO_CAPTION_ACTIVE);
}

function unavailableFrame(reason, canvas = null) {
  return {
    available: false,
    unavailable: true,
    reason,
    width: canvas?.width || 0,
    height: canvas?.height || 0,
    totalPixels: 0,
    opaquePixels: 0,
    brightPixels: 0,
    coverage: 0,
    meanRGB: [0, 0, 0],
    glError: 0,
    contextGeneration: diagnostics.contextGeneration,
  };
}

function createHero3D() {
  const container = document.querySelector(CONTAINER_SELECTOR);
  if (!container) {
    diagnostics.fallbackReason = 'host-missing';
    return null;
  }

  diagnostics.destroyed = false;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  let gl = null;
  try {
    gl =
      canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false, powerPreference: 'high-performance' }) ||
      canvas.getContext('experimental-webgl', { alpha: true, antialias: true, premultipliedAlpha: false });
  } catch {
    gl = null;
  }

  if (!gl) {
    showHeroFallback('webgl-unavailable');
    return null;
  }

  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
  container.appendChild(canvas);

  let theme = readTheme();
  let isMobile = window.innerWidth <= 768;

  // همهٔ منابع وابسته به context متغیرند؛ restore هیچ object قدیمی را reuse نمی‌کند.
  let meshProgram = null;
  let meshUploads = {};
  let meshLoc = null;
  let geometries = {};
  let meshes = [];
  let resourcesReady = false;
  let destroyed = false;
  let contextLost = false;
  let awaitingRestore = false;
  let restoring = false;
  let resumeAfterRestore = false;
  let generationDraws = 0;

  function paintMeshes(list = meshes) {
    paintHearingPath(list, theme, lastElapsed, reduceMotion);
  }

  /* ── ماتریس‌های دوربین ── */
  const proj = M4.create();
  const view = M4.create();
  const model = M4.create();
  const normalMat = new Float32Array(9);
  const eye = [0, 0, 7.2];

  function deleteResourceSet(resourceSet) {
    if (!resourceSet || gl.isContextLost()) return;
    for (const upload of Object.values(resourceSet.uploads || {})) {
      gl.deleteBuffer(upload.vbo);
      gl.deleteBuffer(upload.ibo);
    }
    if (resourceSet.meshProgram) gl.deleteProgram(resourceSet.meshProgram);
  }

  function releaseResources() {
    deleteResourceSet({ uploads: meshUploads, meshProgram });
    meshProgram = null;
    meshUploads = {};
    meshLoc = null;
    geometries = {};
    resourcesReady = false;
  }

  /** ساخت کامل و اتمیک منابع؛ در صورت شکست، state نیمه‌کاره منتشر نمی‌شود. */
  function buildContextResources() {
    if (destroyed || gl.isContextLost()) return false;
    let next = null;
    try {
      const nextMeshProgram = createProgram(gl, MESH_VERT, MESH_FRAG);
      next = { uploads: {}, meshProgram: nextMeshProgram };
      const earParts = buildEarParts(isMobile ? 'mobile' : 'desktop');
      const { anchors, ...nextGeometries } = earParts;
      for (const [key, geometry] of Object.entries(nextGeometries)) {
        next.uploads[key] = uploadGeometry(gl, nextMeshProgram, geometry);
      }

      const nextMeshes = buildLayout(theme, isMobile);
      nextMeshes.anchors = anchors;
      paintMeshes(nextMeshes);

      // attribute و uniform location نیز متعلق به generation جدید هستند.
      const nextMeshLoc = {
        proj: gl.getUniformLocation(nextMeshProgram, 'uProj'),
        view: gl.getUniformLocation(nextMeshProgram, 'uView'),
        model: gl.getUniformLocation(nextMeshProgram, 'uModel'),
        norm: gl.getUniformLocation(nextMeshProgram, 'uNorm'),
        color: gl.getUniformLocation(nextMeshProgram, 'uColor'),
        tintA: gl.getUniformLocation(nextMeshProgram, 'uTintA'),
        tintB: gl.getUniformLocation(nextMeshProgram, 'uTintB'),
        eye: gl.getUniformLocation(nextMeshProgram, 'uEye'),
        rim: gl.getUniformLocation(nextMeshProgram, 'uRim'),
        glow: gl.getUniformLocation(nextMeshProgram, 'uGlow'),
      };
      if (gl.isContextLost()) throw new Error('WebGL context هنگام ساخت منابع از دست رفت.');

      releaseResources();
      meshProgram = nextMeshProgram;
      meshUploads = next.uploads;
      meshLoc = nextMeshLoc;
      geometries = nextGeometries;
      meshes = nextMeshes;
      resourcesReady = true;
      diagnostics.contextGeneration += 1;
      generationDraws = 0;
      glError = 0;
      glErrorChecked = false;
      next = null;
      return true;
    } catch (error) {
      deleteResourceSet(next || {
        uploads: {},
        meshProgram: null,
      });
      resourcesReady = false;
      throw error;
    }
  }

  let pixelRatio = 1;
  let rafId = null;
  let running = false;
  let loopToken = 0;
  let inView = true;
  let startTime = performance.now();
  let pointer = { x: 0, y: 0 };
  let smoothPointer = { x: 0, y: 0 };
  let drawCount = 0;
  let glError = 0;
  let glErrorChecked = false;
  let resizeCalls = 0;
  // مقیاس افقی چیدمان برای نمایشگرهای باریک‌تر (تا اجسام از لبهٔ چپ بیرون نزنند)
  // و لنگر عمودی صحنه: مرکز عمودی صحنه روی مرکز «برگهٔ نوبت» می‌نشیند.
  let xFactor = 1;
  let targetY = 0;
  const FOV = (52 * Math.PI) / 180;
  const CAMERA_RADIUS = 7.2;

  function readFocus() {
    const aspect = (container.clientWidth || 1) / (container.clientHeight || 1);
    xFactor = isMobile ? 1 : Math.min(1, Math.max(0.72, aspect / 1.5));

    let centerFraction = 0.5;
    const stage = document.querySelector('.hero-stage');
    if (stage) {
      const host = container.getBoundingClientRect();
      const box = stage.getBoundingClientRect();
      if (host.height > 0 && box.height > 0) {
        centerFraction = (box.top + box.height / 2 - host.top) / host.height;
      }
    }
    const ndcY = 1 - 2 * centerFraction;
    targetY = -ndcY * Math.tan(FOV / 2) * CAMERA_RADIUS;
  }

  function resize() {
    if (destroyed || contextLost || awaitingRestore || !resourcesReady || gl.isContextLost()) return false;
    resizeCalls += 1;
    const width = container.clientWidth || 1;
    const height = container.clientHeight || 1;
    const cap = isMobile ? 1.5 : 2;
    pixelRatio = Math.min(window.devicePixelRatio || 1, cap);

    // سقف پیکسل‌های واقعی بوم: روی موبایل رزولوشن CSS ضرب‌در DPR به‌راحتی از توان GPU
    // و باتری بیشتر می‌شود. حداکثر ۱٫۲ مگاپیکسل روی موبایل و ۴ مگاپیکسل روی دسکتاپ.
    const maxPixels = isMobile ? 1_200_000 : 4_000_000;
    const wanted = width * height * pixelRatio * pixelRatio;
    if (wanted > maxPixels) {
      // اندازهٔ نهایی با Math.round محاسبه می‌شود؛ کف‌گیریِ نسبت تضمین می‌کند که
      // حاصل‌ضرب بعد از گرد کردن هم از سقف رد نشود.
      pixelRatio = Math.floor(Math.sqrt(maxPixels / wanted) * pixelRatio * 1000) / 1000;
    }

    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);

    gl.viewport(0, 0, canvas.width, canvas.height);
    M4.perspective(proj, FOV, width / height, 0.1, 60);
    readFocus();
    return true;
  }

  function drawFrame(elapsed) {
    if (destroyed || contextLost || awaitingRestore || !resourcesReady || gl.isContextLost()) return false;
    lastElapsed = reduceMotion ? REDUCED_TIME : elapsed;
    paintMeshes();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // پارالاکس بسیار محدود؛ در حالت ایستا نشانگر بی‌اثر است.
    const response = reduceMotion ? 0 : 0.08;
    smoothPointer.x += ((reduceMotion ? 0 : pointer.x) - smoothPointer.x) * response;
    smoothPointer.y += ((reduceMotion ? 0 : pointer.y) - smoothPointer.y) * response;

    eye[0] = smoothPointer.x * 0.35;
    eye[1] = targetY - smoothPointer.y * 0.25;
    eye[2] = CAMERA_RADIUS;
    M4.lookAt(view, eye, [0, targetY, 0], [0, 1, 0]);

    /* ── اجسام ── */
    gl.useProgram(meshProgram);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    // حذف وجه‌های پشتی خاموش است: هندسه‌ها بسته‌اند و آزمون عمق خودش پشت‌ها را
    // می‌پوشاند؛ این‌گونه خطر «ناپدید شدن مدل از وارونگی دورگردی» منتفی می‌شود.
    gl.disable(gl.CULL_FACE);

    gl.uniformMatrix4fv(meshLoc.proj, false, proj);
    gl.uniformMatrix4fv(meshLoc.view, false, view);
    gl.uniform3fv(meshLoc.eye, eye);
    gl.uniform1f(meshLoc.rim, theme.isDark ? 0.55 : 0.3);
    gl.uniform1f(meshLoc.glow, theme.isDark ? 0.62 : 0.42);
    const rimTint = theme.brand.map((value) => Math.min(1, value * 0.55 + 0.22));
    const fillTint = theme.brand.map((value) => value * 0.45);
    gl.uniform3fv(meshLoc.tintA, rimTint);
    gl.uniform3fv(meshLoc.tintB, fillTint);
    const still = reduceMotion ? 0 : 1;

    for (const mesh of meshes) {
      const upload = meshUploads[mesh.kind];
      // همهٔ اجزا یک ماتریس مشترک دارند؛ بنابراین لنگرهای اتصال هرگز از هم جدا نمی‌شوند.
      const rx = -0.04 + still * Math.sin(elapsed * 0.16) * 0.012 + smoothPointer.y * 0.04;
      const ry = -0.20 + still * Math.sin(elapsed * 0.13) * 0.025 + smoothPointer.x * 0.08;
      const rz = 0.025;
      const px = mesh.base[0] * xFactor;
      const py = mesh.base[1] + still * Math.sin(elapsed * 0.24) * 0.012;
      const pz = mesh.base[2];
      const scale = mesh.scale;

      M4.compose(model, rx, ry, rz, px, py, pz, scale);
      M4.normalMat3(normalMat, model);

      gl.bindBuffer(gl.ARRAY_BUFFER, upload.vbo);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, upload.ibo);
      gl.enableVertexAttribArray(upload.aPos);
      gl.vertexAttribPointer(upload.aPos, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(upload.aNormal);
      gl.vertexAttribPointer(upload.aNormal, 3, gl.FLOAT, false, 24, 12);

      gl.uniformMatrix4fv(meshLoc.model, false, model);
      gl.uniformMatrix3fv(meshLoc.norm, false, normalMat);
      gl.uniform3fv(meshLoc.color, mesh.color);
      gl.uniform1f(meshLoc.glow, 0.15 + mesh.highlight * (theme.isDark ? 0.7 : 0.42));

      gl.drawElements(gl.TRIANGLES, upload.indexCount, gl.UNSIGNED_SHORT, 0);
    }

    drawCount += 1;
    generationDraws += 1;

    // یک‌بار پس از چند فریم، خطای GL را می‌خوانیم (خواندن هر فریم باعث توقف همگام می‌شود)
    if (!glErrorChecked && drawCount >= 3) {
      glErrorChecked = true;
      glError = gl.getError();
    }
    return true;
  }

  const motionQuery = window.matchMedia(REDUCE_MOTION);
  const fineHoverQuery = window.matchMedia(FINE_HOVER);
  // بوم پشت کل هیرو رندر می‌شود (#hero3d با inset:0) ولی «صحنهٔ» تعامل، ستونِ
  // کارت نوبت‌هاست که فرزند #hero3d نیست. جست‌وجو فقط داخل container باعث می‌شد
  // شنونده روی خود container (pointer-events:none) نصب شود و نشانگر هیچ‌وقت
  // به صحنه نرسد؛ پس در سراسر سند می‌گردیم و fallback هم لایهٔ هیرو است.
  const STAGE_FALLBACK_SELECTOR = '.hero';
  const stage =
    document.querySelector('.hero-stage') ||
    container.querySelector('.hero-stage') ||
    container.closest('.hero') ||
    container;
  let reduceMotion = motionQuery.matches;
  let fineHover = fineHoverQuery.matches;
  let pointerListening = false;

  function canSchedule() {
    return running &&
      !destroyed &&
      !contextLost &&
      !awaitingRestore &&
      !restoring &&
      !reduceMotion &&
      !document.hidden &&
      inView &&
      resourcesReady &&
      !gl.isContextLost();
  }

  function loop(frameToken) {
    if (frameToken !== loopToken || destroyed || !running) return;
    rafId = null;
    if (!canSchedule()) {
      // یک callback قدیمی نباید running متعلق به loop جدید را تغییر دهد.
      if (frameToken === loopToken) {
        if ((contextLost || awaitingRestore || gl.isContextLost()) && !reduceMotion) {
          resumeAfterRestore = true;
        }
        running = false;
      }
      return;
    }
    const elapsed = (performance.now() - startTime) / 1000;
    lastElapsed = elapsed;
    const drew = drawFrame(elapsed);
    // loss/destroy ممکن است همگام هنگام draw رخ دهد؛ callback قدیمی هرگز دوباره صف نمی‌شود.
    if (!drew || frameToken !== loopToken || !canSchedule()) {
      if (frameToken === loopToken) {
        if ((contextLost || awaitingRestore || gl.isContextLost()) && !reduceMotion) {
          resumeAfterRestore = true;
        }
        running = false;
      }
      return;
    }
    rafId = requestAnimationFrame(() => loop(frameToken));
  }

  function start() {
    if (destroyed || reduceMotion || document.hidden || !inView) return false;
    // درخواست resume در مدت loss به‌عنوان intent باقی می‌ماند؛ restore بعداً
    // آن را فقط در صورت visible بودن و نبود reduced motion اجرا می‌کند.
    if (contextLost || awaitingRestore || gl.isContextLost()) {
      resumeAfterRestore = true;
      return false;
    }
    if (restoring || !resourcesReady) return false;
    if (running && rafId !== null) return true;
    // در حالت ایستا یا پس از pause، درخواست ادامه در فریم بعد انجام می‌شود؛ این
    // گارانتی می‌کند resume→loss→restore→resume تا قبل از آن فریم، idempotent است.
    resumeAfterRestore = false;
    running = true;
    startTime = performance.now() - lastElapsed * 1000;
    const token = ++loopToken;
    rafId = requestAnimationFrame(() => loop(token));
    return true;
  }

  function stop(preserveResumeAfterRestore = false) {
    // destroy هم باید token و RAF را باطل کند؛ guard مربوط به destroyed
    // در اینجا باعث باقی‌ماندن callback بعد از teardown می‌شد.
    if (!preserveResumeAfterRestore) resumeAfterRestore = false;
    running = false;
    loopToken += 1;
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = null;
  }

  let lastElapsed = 0;
  function renderOnce() {
    if (destroyed || contextLost || awaitingRestore || document.hidden || !inView || !resourcesReady || gl.isContextLost()) return false;
    const drew = drawFrame(REDUCED_TIME);
    if (drew) updateNarrativeCaption();
    return drew;
  }

  /* ── رویدادها ── */
  function updateNarrativeCaption() {
    if (reduceMotion) updateCaption(REDUCED_CAPTION);
    else updateCaption(STAGES[getNarrativeStage(lastElapsed, false)].text);
  }

  function onPointerMove(event) {
    if (destroyed || reduceMotion || !fineHover) return;
    // currentTarget همان عنصری است که شنونده روی آن نصب است؛ اگر جایی stage را
    // جایگزین کند، مختصات نسبت به عنصر قدیمی (احتمالاً جلوه‌نشده) محاسبه نمی‌شود.
    const target = event.currentTarget || stage;
    const bounds = target.getBoundingClientRect();
    if (!(bounds.width > 0 && bounds.height > 0)) return;
    const x = (event.clientX - bounds.left) / bounds.width * 2 - 1;
    const y = (event.clientY - bounds.top) / bounds.height * 2 - 1;
    pointer.x = Math.max(-1, Math.min(1, x));
    pointer.y = Math.max(-1, Math.min(1, y));
  }

  function onPointerLeave() {
    pointer = { x: 0, y: 0 };
    smoothPointer = { x: 0, y: 0 };
  }

  function onFineHoverChange(event) {
    fineHover = event.matches;
    syncPointerListeners();
  }

  function syncPointerListeners() {
    const shouldListen = !destroyed && !reduceMotion && fineHover;
    if (shouldListen === pointerListening) return;
    if (shouldListen) {
      stage.addEventListener('mousemove', onPointerMove, { passive: true });
      stage.addEventListener('mouseleave', onPointerLeave, { passive: true });
    } else {
      stage.removeEventListener('mousemove', onPointerMove);
      stage.removeEventListener('mouseleave', onPointerLeave);
      onPointerLeave();
    }
    pointerListening = shouldListen;
  }

  function onResize() {
    if (destroyed || contextLost || awaitingRestore || !resourcesReady) return;
    const wasMobile = isMobile;
    isMobile = window.innerWidth <= 768;
    if (wasMobile !== isMobile) {
      // generation تازه همهٔ buffer/program/locationها را یکجا تعویض می‌کند؛
      // هیچ منبع قدیمی‌ای پیش از ساخت موفق نسل جدید منتشر نمی‌شود.
      buildContextResources();
    }
    resize();

    // در حالت کاهش حرکت حلقه‌ای وجود ندارد، پس یک فریم تازه لازم است
    if ((reduceMotion || !running) && !document.hidden && inView) renderOnce();
  }

  function onVisibility() {
    if (destroyed) return;
    if (document.hidden || !inView) {
      stop();
    } else if (reduceMotion) {
      renderOnce();
    } else {
      // در صورت loss، start فقط intent را ثبت می‌کند و بعد از restore اجرا می‌شود.
      start();
    }
  }

  function onMotionChange(event) {
    if (destroyed) return;
    reduceMotion = event.matches;
    syncPointerListeners();
    if (reduceMotion) {
      stop();
      if (!document.hidden && inView) renderOnce();
      if (!contextLost && !awaitingRestore) showHeroScene(true);
    } else {
      if (!contextLost && !awaitingRestore) showHeroScene(false);
      start();
    }
  }

  function onThemeChange() {
    if (destroyed || contextLost || awaitingRestore || !resourcesReady) return;
    theme = readTheme();
    paintMeshes();
    if (reduceMotion || !running || document.hidden || !inView) renderOnce();
  }

  let observer = null;
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(
        (entries) => {
        if (destroyed) return;
        inView = entries[0]?.isIntersecting ?? true;
        onVisibility();
      },
      { threshold: 0 }
    );
    observer.observe(container);
  }

  // ارتفاع هیرو می‌تواند بدون تغییر اندازهٔ پنجره عوض شود (بارگذاری فونت، پر شدن
  // کارت نوبت‌ها، چرخش دستگاه). بدون این ناظر، بافر بوم از اندازهٔ نمایش عقب
  // می‌ماند و تصویر کشیده می‌شود.
  let resizeQueued = false;
  let resizeObserverFires = 0;
  let resizeRafId = null;
  let resizeToken = 0;
  const resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          resizeObserverFires += 1;
          if (destroyed || contextLost || awaitingRestore || restoring) return;
          if (resizeQueued) return;
          resizeQueued = true;
          const token = ++resizeToken;
          resizeRafId = requestAnimationFrame(() => {
            // cancelAnimationFrame تضمین نمی‌کند callback از قبل برداشته‌شده
            // هرگز صدا زده نشود؛ token از خراب‌کردن صف جدید جلوگیری می‌کند.
            if (token !== resizeToken) return;
            resizeRafId = null;
            resizeQueued = false;
            if (destroyed || contextLost || awaitingRestore || restoring) return;
            onResize();
          });
        })
      : null;
  resizeObserver?.observe(container);

  const themeObserver = new MutationObserver(onThemeChange);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisibility);
  motionQuery.addEventListener?.('change', onMotionChange);
  fineHoverQuery.addEventListener?.('change', onFineHoverChange);
  syncPointerListeners();

  function onContextLost(event) {
    event.preventDefault();
    if (destroyed || contextLost) return;
    const shouldResume = !reduceMotion && (running || resumeAfterRestore);
    contextLost = true;
    awaitingRestore = true;
    resumeAfterRestore = shouldResume;
    diagnostics.contextLosses += 1;
    diagnostics.fallbackReason = 'context-lost';
    stop(true);
    if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
    resizeRafId = null;
    resizeQueued = false;
    resizeToken += 1;
    resourcesReady = false;
    showHeroFallback('context-lost');
  }
  function onContextRestored() {
    if (destroyed || !awaitingRestore || restoring) return;
    restoring = true;
    diagnostics.restores += 1;
    diagnostics.contextGeneration += 0; // generation فقط با ساخت موفق منابع جلو می‌رود
    // رویدادهای race می‌توانند lost را همگام دوباره فعال کنند؛ فقط یک listener
    // ثابت و یک generation جدید پذیرفته می‌شود.
    if (gl.isContextLost()) {
      restoring = false;
      return;
    }
    contextLost = false;
    awaitingRestore = false;
    try {
      // تغییرات تم/اندازه در مدت lost عمداً صف نمی‌شوند؛ generation جدید
      // باید آخرین وضعیت واقعی صفحه را بخواند، نه snapshot پیش از loss.
      theme = readTheme();
      isMobile = window.innerWidth <= 768;
      releaseResources();
      const built = buildContextResources();
      if (!built || destroyed || contextLost || awaitingRestore || gl.isContextLost()) return;
      resize();
      if (destroyed || contextLost || awaitingRestore || gl.isContextLost()) return;
      showHeroScene(reduceMotion);
      // start/canSchedule در ساخت منابع دخالت ندارند؛ فقط پس از انتشار
      // کامل generation جدید، حلقه یا فریم ایستا فعال می‌شود.
      restoring = false;
      if (reduceMotion) {
        stop();
        if (!document.hidden && inView) renderOnce();
      } else if (resumeAfterRestore && !document.hidden && inView) {
        start();
      }
    } catch (error) {
      diagnostics.restoreFailures += 1;
      // loss تازه حین restore، intent را برای restore بعدی نگه می‌دارد؛
      // خطای واقعی در context سالم اما حلقه را متوقف و fallback می‌کند.
      stop(contextLost || awaitingRestore);
      if (!contextLost && !awaitingRestore) showHeroFallback('restore-failed');
      console.warn('بازیابی بخش سه‌بعدی هیرو ممکن نشد:', error);
    } finally {
      restoring = false;
    }
  }
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  // callbackهای observer حتی در صورت شکست boot نباید نصب شوند.
  buildContextResources();
  if (destroyed || gl.isContextLost()) {
    showHeroFallback('context-lost');
  } else {
    resize();
    showHeroScene(reduceMotion);
    if (reduceMotion) renderOnce();
    else start();
  }

  /**
   * اثبات مستقیم رسم: یک فریم را همگام می‌کشد و سپس پیکسل‌های بافر WebGL را
   * می‌خواند. مقایسهٔ اسکرین‌شات در حالت headless قابل اعتماد نیست (محتوای
   * WebGL ممکن است ثبت نشود)، پس این تنها سنجهٔ قطعی است.
   */
  function sampleFrame(atTime = 2.5) {
    if (destroyed) return unavailableFrame('destroyed', canvas);
    if (contextLost || awaitingRestore || gl.isContextLost()) return unavailableFrame('context-lost', canvas);
    if (!resourcesReady) return unavailableFrame('unavailable', canvas);
    if (!drawFrame(atTime)) return unavailableFrame('unavailable', canvas);

    const width = canvas.width;
    const height = canvas.height;
    const pixels = new Uint8Array(width * height * 4);
    if (destroyed || contextLost || gl.isContextLost()) return unavailableFrame('context-lost', canvas);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (destroyed || contextLost || gl.isContextLost()) return unavailableFrame('context-lost', canvas);

    let opaque = 0;
    let bright = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;

    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] > 12) {
        opaque += 1;
        sumR += pixels[i];
        sumG += pixels[i + 1];
        sumB += pixels[i + 2];
        if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 100) bright += 1;
      }
    }

    const total = width * height;
    return {
      available: true,
      unavailable: false,
      reason: null,
      width,
      height,
      totalPixels: total,
      opaquePixels: opaque,
      brightPixels: bright,
      coverage: opaque / total,
      meanRGB: opaque
        ? [Math.round(sumR / opaque), Math.round(sumG / opaque), Math.round(sumB / opaque)]
        : [0, 0, 0],
      glError: gl.getError(),
      contextGeneration: diagnostics.contextGeneration,
    };
  }

  return {
    /** توقف و ادامهٔ رندر — برای تست و صرفه‌جویی در مصرف */
    pause: stop,
    resume: start,
    sampleFrame,
    /** تشخیص برای تست و عیب‌یابی */
    stats: () => ({
      running,
      draws: drawCount,
      generationDraws,
      glError,
      meshes: meshes.length,
      particles: 0,
      pointer: { x: pointer.x, y: pointer.y },
      pointerEvents: pointerListening,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      contextLost: contextLost || awaitingRestore || gl.isContextLost(),
      destroyed,
      restores: diagnostics.restores,
      restoreFailures: diagnostics.restoreFailures,
      contextLosses: diagnostics.contextLosses,
      contextGeneration: diagnostics.contextGeneration,
      fallback: diagnostics.fallback,
      fallbackReason: diagnostics.fallbackReason,
      resumeAfterRestore,
      reduceMotion,
      inView,
      documentHidden: document.hidden,
      isMobile,
      hasResizeObserver: Boolean(resizeObserver),
      resizeObserverFires,
      resizeCalls,
      resizeQueued,
      rafPending: rafId !== null,
      resizeRafPending: resizeRafId !== null,
      resourcesReady,
    }),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      diagnostics.destroyed = true;
      diagnostics.fallback = false;
      diagnostics.fallbackReason = null;
      awaitingRestore = false;
      contextLost = false;
      stop();
      if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
      resizeRafId = null;
      resizeQueued = false;
      resizeToken += 1;
      observer?.disconnect();
      resizeObserver?.disconnect();
      themeObserver.disconnect();
      window.removeEventListener('resize', onResize);
      syncPointerListeners();
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery.removeEventListener?.('change', onMotionChange);
      fineHoverQuery.removeEventListener?.('change', onFineHoverChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      releaseResources();
      meshes = [];
      container.querySelector('[data-hero3d-fallback]')?.remove();
      container.setAttribute('aria-hidden', 'true');
      updateCaption(HERO_CAPTION_ACTIVE);
      canvas.remove();
    },
  };
}

/* ── آغاز به‌کار (فقط در مرورگر؛ این ماژول در Node هم قابل import است) ── */
let instance = null;

function boot() {
  try {
    instance = createHero3D();
  } catch (error) {
    // شکست 3D هرگز نباید صفحهٔ بیماران را خراب کند
    console.warn('اجرای بخش سه‌بعدی هیرو ممکن نشد:', error);
  }
}

const inBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';

if (inBrowser) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  window.__hero3d = {
    destroy: () => {
      instance?.destroy();
      instance = null;
    },
    pause: () => instance?.pause(),
    resume: () => instance?.resume(),
    sampleFrame: (atTime) => instance?.sampleFrame(atTime),
    /** تشخیص برای تست و عیب‌یابی */
    stats: () => ({
      mounted: Boolean(instance),
      canvases: document.querySelectorAll(`${CONTAINER_SELECTOR} canvas`).length,
      ...(instance ? instance.stats() : {}),
    }),
  };
}
