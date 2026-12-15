/**
 * hero-3d.js — موتور سه‌بعدی خودبسندهٔ بخش هیرو
 *
 * چرا کتابخانهٔ آماده استفاده نشده؟
 *   این پروژه عمداً هیچ وابستگی بیرونی ندارد و هدر CSP آن `script-src 'self'` است؛
 *   بنابراین نه CDN بارگذاری می‌شود و نه بستهٔ npm مجاز است. این فایل یک رندرر
 *   کوچک و کامل WebGL است که همه‌چیز را خودش می‌سازد.
 *
 * چه چیزی می‌سازد؟
 *   • سه هندسهٔ رویه‌تولید: کرهٔ چندوجهی، حلقه، و مارپیچ حلزونی (اشاره به حلزون گوش)
 *   • نورپردازی Blinn–Phong دوطرفه + لبهٔ فرنل برای حس شیشه‌ای/پزشکی
 *   • میدان ذرات معلق با آمیزش افزایشی (فقط در تم تاریک)
 *   • پس‌زمینهٔ کاملاً شفاف تا تم روشن/تاریک سایت خودکار دنبال شود
 *
 * رفتار:
 *   • با prefers-reduced-motion فقط یک فریم ایستا رسم می‌شود
 *   • با پنهان‌شدن تب یا خروج هیرو از دید، رندر متوقف می‌شود
 *   • روی موبایل: تراکم کمتر ذرات و سقف پایین‌تر pixel ratio
 */

const CONTAINER_SELECTOR = '#hero3d';
const REDUCE_MOTION = '(prefers-reduced-motion: reduce)';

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

/** کرهٔ چندوجهی: بیست‌وجهی که هر وجه به چهار مثلث شکسته و روی کره نرمال می‌شود */
export function buildIcosphere(subdivisions = 2) {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((v) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
  });

  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  for (let s = 0; s < subdivisions; s++) {
    const cache = new Map();
    const next = [];
    const mid = (a, b) => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const va = verts[a];
      const vb = verts[b];
      const mx = va[0] + vb[0];
      const my = va[1] + vb[1];
      const mz = va[2] + vb[2];
      const l = Math.hypot(mx, my, mz) || 1;
      verts.push([mx / l, my / l, mz / l]);
      const idx = verts.length - 1;
      cache.set(key, idx);
      return idx;
    };
    for (const [a, b, c] of faces) {
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }

  const count = verts.length;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = verts[i][0];
    positions[i * 3 + 1] = verts[i][1];
    positions[i * 3 + 2] = verts[i][2];
    normals[i * 3] = verts[i][0];
    normals[i * 3 + 1] = verts[i][1];
    normals[i * 3 + 2] = verts[i][2];
  }

  const indices = new Uint16Array(faces.length * 3);
  for (let i = 0; i < faces.length; i++) {
    indices[i * 3] = faces[i][0];
    indices[i * 3 + 1] = faces[i][1];
    indices[i * 3 + 2] = faces[i][2];
  }
  return { positions, normals, indices };
}

/** حلقهٔ چنبره */
export function buildTorus(radius = 1, tube = 0.32, radialSegments = 44, tubularSegments = 18) {
  const positions = [];
  const normals = [];
  const indices = [];

  for (let i = 0; i <= radialSegments; i++) {
    const u = (i / radialSegments) * Math.PI * 2;
    const cu = Math.cos(u);
    const su = Math.sin(u);
    for (let j = 0; j <= tubularSegments; j++) {
      const v = (j / tubularSegments) * Math.PI * 2;
      const cv = Math.cos(v);
      const sv = Math.sin(v);
      positions.push((radius + tube * cv) * cu, (radius + tube * cv) * su, tube * sv);
      normals.push(cv * cu, cv * su, sv);
    }
  }

  const rowLength = tubularSegments + 1;
  for (let i = 0; i < radialSegments; i++) {
    for (let j = 0; j < tubularSegments; j++) {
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

  vec3 L1 = normalize(vec3(0.55, 0.78, 0.62));
  vec3 L2 = normalize(vec3(-0.62, -0.30, 0.52));

  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);

  vec3 H1 = normalize(L1 + V);
  float spec = pow(max(dot(N, H1), 0.0), 46.0);

  // لبهٔ فرنل: لبه‌ها روشن‌تر می‌شوند تا حس شیشه‌ای بدهد
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.7);

  vec3 color = uColor * (0.26 + 0.62 * diff1)
             + uTintA * diff1 * uGlow
             + uTintB * diff2 * uGlow * 0.55
             + vec3(spec) * 0.5
             + uTintA * fres * uRim;

  gl_FragColor = vec4(color, 1.0);
}
`;

const POINT_VERT = `
attribute vec3 aPos;
attribute float aSize;
attribute vec3 aColor;
uniform mat4 uProj;
uniform mat4 uView;
uniform float uPixelRatio;
varying vec3 vColor;
void main() {
  vec4 view = uView * vec4(aPos, 1.0);
  gl_Position = uProj * view;
  gl_PointSize = aSize * uPixelRatio * (16.0 / max(-view.z, 0.2));
  vColor = aColor;
}
`;

const POINT_FRAG = `
precision mediump float;
varying vec3 vColor;
uniform float uAlpha;
void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float falloff = smoothstep(0.5, 0.0, length(d));
  gl_FragColor = vec4(vColor, falloff * uAlpha);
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
  const pick = (name, fallback) => hexToRgb(style.getPropertyValue(name), fallback);
  return {
    isDark,
    brand: pick('--brand', [0.435, 0.549, 1]),
    brand2: pick('--brand-2', [0.204, 0.82, 0.769]),
    brand3: pick('--brand-3', [0.655, 0.545, 0.98]),
    gold: pick('--gold', [0.961, 0.769, 0.318]),
  };
}

/* ═══════════════════════════════════════════════════════════════════════
   چیدمان صحنه — چند شیء در عمق‌های مختلف، مرکز برای متن آزاد می‌ماند
   ═══════════════════════════════════════════════════════════════════════ */

export function buildLayout(theme, isMobile) {
  // روی نمایشگر باریک موبایل، کادر افقی تنگ است؛ پس اجسام هم افقی جمع‌تر
  // می‌شوند و هم کمی عقب‌تر می‌نشینند تا از لبهٔ کادر بیرون نزنند.
  const scaleX = isMobile ? 0.45 : 1;
  const scaleY = isMobile ? 0.9 : 1;
  const scaleZ = isMobile ? 1.25 : 1;
  const sizeScale = isMobile ? 0.9 : 1;

  // [هندسه، رنگ، موقعیت، مقیاس، سرعت چرخش، دامنهٔ شناوری]
  const raw = [
    ['spiral', theme.brand2, [-4.6, 1.5, -3.2], 1.35, [0.16, 0.30, 0.05], 0.55],
    ['ico', theme.brand, [4.9, -1.1, -4.4], 1.05, [0.10, 0.22, 0.08], 0.7],
    ['torus', theme.brand3, [-4.1, -2.0, -6.0], 1.25, [0.24, 0.14, 0.10], 0.5],
    ['ico', theme.brand2, [3.6, 2.4, -6.8], 0.85, [-0.14, 0.18, 0.06], 0.62],
    ['torus', theme.brand, [5.4, 1.0, -8.4], 1.0, [0.18, -0.2, 0.04], 0.45],
    ['ico', theme.brand3, [-2.2, 3.0, -8.0], 0.7, [0.12, 0.26, -0.07], 0.8],
  ];

  return raw.map(([kind, color, position, scale, spin, floatAmp]) => ({
    kind,
    color,
    base: [position[0] * scaleX, position[1] * scaleY, position[2] * scaleZ],
    scale: scale * sizeScale,
    spin,
    floatAmp,
    phase: Math.random() * Math.PI * 2,
  }));
}

function buildParticles(theme, count) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);

  const palette = [theme.brand, theme.brand2, theme.brand3];
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 26;
    positions[i * 3 + 1] = (Math.random() - 0.5) * 16;
    positions[i * 3 + 2] = -1 - Math.random() * 14;

    const c = palette[(Math.random() * palette.length) | 0];
    colors[i * 3] = c[0];
    colors[i * 3 + 1] = c[1];
    colors[i * 3 + 2] = c[2];

    sizes[i] = 1.4 + Math.random() * 3.2;
  }
  return { positions, colors, sizes, base: positions.slice() };
}

/* ═══════════════════════════════════════════════════════════════════════
   راه‌اندازی
   ═══════════════════════════════════════════════════════════════════════ */

function createHero3D() {
  const container = document.querySelector(CONTAINER_SELECTOR);
  if (!container) return null;

  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const gl =
    canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false, powerPreference: 'high-performance' }) ||
    canvas.getContext('experimental-webgl', { alpha: true, antialias: true, premultipliedAlpha: false });

  if (!gl) return null; // مرورگر WebGL ندارد: پس‌زمینهٔ CSS دست‌نخورده می‌ماند

  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
  container.appendChild(canvas);

  let theme = readTheme();
  let isMobile = window.innerWidth <= 768;

  const meshProgram = createProgram(gl, MESH_VERT, MESH_FRAG);
  const pointProgram = createProgram(gl, POINT_VERT, POINT_FRAG);

  const geometries = {
    ico: buildIcosphere(isMobile ? 2 : 3),
    torus: buildTorus(1, 0.3, isMobile ? 32 : 44, isMobile ? 14 : 18),
    spiral: buildSpiral(3.1, isMobile ? 150 : 220, isMobile ? 8 : 10, 0.085),
  };

  const meshUploads = {};
  for (const [key, geometry] of Object.entries(geometries)) {
    meshUploads[key] = uploadGeometry(gl, meshProgram, geometry);
  }

  const meshes = buildLayout(theme, isMobile);
  let particles = buildParticles(theme, isMobile ? 260 : 900);

  /* ── بافر ذرات ── */
  const particleBuffers = {
    position: gl.createBuffer(),
    color: gl.createBuffer(),
    size: gl.createBuffer(),
  };

  function uploadParticles() {
    gl.bindBuffer(gl.ARRAY_BUFFER, particleBuffers.position);
    gl.bufferData(gl.ARRAY_BUFFER, particles.positions, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, particleBuffers.color);
    gl.bufferData(gl.ARRAY_BUFFER, particles.colors, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, particleBuffers.size);
    gl.bufferData(gl.ARRAY_BUFFER, particles.sizes, gl.STATIC_DRAW);
  }
  uploadParticles();

  /* ── ماتریس‌های دوربین ── */
  const proj = M4.create();
  const view = M4.create();
  const model = M4.create();
  const normalMat = new Float32Array(9);
  const eye = [0, 0, 7.2];

  // مکان‌های یونیفرم
  const meshLoc = {
    proj: gl.getUniformLocation(meshProgram, 'uProj'),
    view: gl.getUniformLocation(meshProgram, 'uView'),
    model: gl.getUniformLocation(meshProgram, 'uModel'),
    norm: gl.getUniformLocation(meshProgram, 'uNorm'),
    color: gl.getUniformLocation(meshProgram, 'uColor'),
    tintA: gl.getUniformLocation(meshProgram, 'uTintA'),
    tintB: gl.getUniformLocation(meshProgram, 'uTintB'),
    eye: gl.getUniformLocation(meshProgram, 'uEye'),
    rim: gl.getUniformLocation(meshProgram, 'uRim'),
    glow: gl.getUniformLocation(meshProgram, 'uGlow'),
  };
  const pointLoc = {
    proj: gl.getUniformLocation(pointProgram, 'uProj'),
    view: gl.getUniformLocation(pointProgram, 'uView'),
    pixelRatio: gl.getUniformLocation(pointProgram, 'uPixelRatio'),
    alpha: gl.getUniformLocation(pointProgram, 'uAlpha'),
    pos: gl.getAttribLocation(pointProgram, 'aPos'),
    color: gl.getAttribLocation(pointProgram, 'aColor'),
    size: gl.getAttribLocation(pointProgram, 'aSize'),
  };

  let pixelRatio = 1;
  let rafId = null;
  let running = false;
  let inView = true;
  let startTime = performance.now();
  let pointer = { x: 0, y: 0 };
  let smoothPointer = { x: 0, y: 0 };
  let drawCount = 0;
  let glError = 0;
  let glErrorChecked = false;
  let resizeCalls = 0;

  function resize() {
    resizeCalls += 1;
    const width = container.clientWidth || 1;
    const height = container.clientHeight || 1;
    const cap = isMobile ? 1.5 : 2;
    pixelRatio = Math.min(window.devicePixelRatio || 1, cap);

    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);

    gl.viewport(0, 0, canvas.width, canvas.height);
    M4.perspective(proj, (52 * Math.PI) / 180, width / height, 0.1, 60);
  }

  function drawFrame(elapsed) {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // پارالاکس نرم دوربین با حرکت موس
    smoothPointer.x += (pointer.x - smoothPointer.x) * 0.045;
    smoothPointer.y += (pointer.y - smoothPointer.y) * 0.045;

    const radius = 7.2;
    eye[0] = smoothPointer.x * 1.5;
    eye[1] = -smoothPointer.y * 1.0;
    eye[2] = radius;
    M4.lookAt(view, eye, [0, 0, 0], [0, 1, 0]);

    /* ── اجسام ── */
    gl.useProgram(meshProgram);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    // حذف وجه‌های پشتی خاموش است: هندسه‌ها بسته‌اند و آزمون عمق خودش پشت‌ها را
    // می‌پوشاند؛ این‌گونه خطر «ناپدید شدن مدل از وارونگی دورگردی» منتفی می‌شود.
    gl.disable(gl.CULL_FACE);

    // attributeهای پاس ذرات را آزاد کن تا با این پاس تداخل نکنند
    for (const location of [pointLoc.pos, pointLoc.color, pointLoc.size]) {
      if (location >= 0) gl.disableVertexAttribArray(location);
    }

    gl.uniformMatrix4fv(meshLoc.proj, false, proj);
    gl.uniformMatrix4fv(meshLoc.view, false, view);
    gl.uniform3fv(meshLoc.eye, eye);
    gl.uniform1f(meshLoc.rim, theme.isDark ? 0.85 : 0.5);
    gl.uniform1f(meshLoc.glow, theme.isDark ? 0.5 : 0.34);
    gl.uniform3fv(meshLoc.tintA, theme.brand2);
    gl.uniform3fv(meshLoc.tintB, theme.brand3);

    for (const mesh of meshes) {
      const upload = meshUploads[mesh.kind];
      const float = Math.sin(elapsed * 0.45 + mesh.phase) * mesh.floatAmp;
      const rx = elapsed * mesh.spin[0] + mesh.phase;
      const ry = elapsed * mesh.spin[1] + mesh.phase * 1.7;
      const rz = elapsed * mesh.spin[2];

      M4.compose(model, rx, ry, rz, mesh.base[0], mesh.base[1] + float, mesh.base[2], mesh.scale);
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

      gl.drawElements(gl.TRIANGLES, upload.indexCount, gl.UNSIGNED_SHORT, 0);
    }

    /* ── ذرات ── */
    // attributeهای پاس اجسام را آزاد کن تا برنامهٔ ذرات آن‌ها را به اشتباه نخواند
    for (const upload of Object.values(meshUploads)) {
      if (upload.aPos >= 0) gl.disableVertexAttribArray(upload.aPos);
      if (upload.aNormal >= 0) gl.disableVertexAttribArray(upload.aNormal);
    }

    gl.enable(gl.BLEND);
    // در تم تاریک آمیزش افزایشی (درخشش)، در تم روشن آمیزش معمولی
    if (theme.isDark) gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);

    // رانش آرام ذرات
    if (!reduceMotion) {
      const positions = particles.positions;
      const base = particles.base;
      for (let i = 0; i < positions.length; i += 3) {
        const seed = i * 0.37;
        positions[i + 1] = base[i + 1] + Math.sin(elapsed * 0.22 + seed) * 0.55;
        positions[i] = base[i] + Math.cos(elapsed * 0.17 + seed) * 0.45;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, particleBuffers.position);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions);
    }

    gl.useProgram(pointProgram);
    gl.uniformMatrix4fv(pointLoc.proj, false, proj);
    gl.uniformMatrix4fv(pointLoc.view, false, view);
    gl.uniform1f(pointLoc.pixelRatio, pixelRatio);
    gl.uniform1f(pointLoc.alpha, theme.isDark ? 0.7 : 0.45);

    gl.bindBuffer(gl.ARRAY_BUFFER, particleBuffers.position);
    gl.enableVertexAttribArray(pointLoc.pos);
    gl.vertexAttribPointer(pointLoc.pos, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, particleBuffers.color);
    gl.enableVertexAttribArray(pointLoc.color);
    gl.vertexAttribPointer(pointLoc.color, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, particleBuffers.size);
    gl.enableVertexAttribArray(pointLoc.size);
    gl.vertexAttribPointer(pointLoc.size, 1, gl.FLOAT, false, 0, 0);

    gl.drawArrays(gl.POINTS, 0, particles.sizes.length);
    gl.depthMask(true);

    drawCount += 1;

    // یک‌بار پس از چند فریم، خطای GL را می‌خوانیم (خواندن هر فریم باعث توقف همگام می‌شود)
    if (!glErrorChecked && drawCount >= 3) {
      glErrorChecked = true;
      glError = gl.getError();
    }
  }

  const motionQuery = window.matchMedia(REDUCE_MOTION);
  let reduceMotion = motionQuery.matches;

  function loop() {
    if (!running) return;
    rafId = requestAnimationFrame(loop);
    drawFrame((performance.now() - startTime) / 1000);
  }

  function start() {
    if (running || reduceMotion) return;
    running = true;
    startTime = performance.now() - lastElapsed * 1000;
    rafId = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
  }

  let lastElapsed = 0;
  function renderOnce() {
    lastElapsed = 1.2; // یک لحظهٔ ثابت و خوش‌ترکیب برای حالت کاهش حرکت
    drawFrame(lastElapsed);
  }

  /* ── رویدادها ── */
  function onPointerMove(event) {
    if (isMobile) return;
    pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (event.clientY / window.innerHeight) * 2 - 1;
  }

  function onResize() {
    const wasMobile = isMobile;
    isMobile = window.innerWidth <= 768;
    resize();

    if (wasMobile !== isMobile) {
      // تغییر دستهٔ دستگاه: تراکم ذرات بهینه شود
      const nextCount = isMobile ? 260 : 900;
      if (particles.sizes.length !== nextCount) {
        particles = buildParticles(theme, nextCount);
        uploadParticles();
      }
    }

    // در حالت کاهش حرکت حلقه‌ای وجود ندارد، پس یک فریم تازه لازم است
    if (reduceMotion) renderOnce();
  }

  function onVisibility() {
    if (document.hidden || !inView) stop();
    else start();
  }

  function onMotionChange(event) {
    reduceMotion = event.matches;
    if (reduceMotion) {
      stop();
      renderOnce();
    } else {
      start();
    }
  }

  function onThemeChange() {
    theme = readTheme();
    meshes.forEach((mesh, index) => {
      const palette = [theme.brand2, theme.brand, theme.brand3, theme.brand2, theme.brand, theme.brand3];
      mesh.color = palette[index % palette.length];
    });
    particles = buildParticles(theme, particles.sizes.length);
    uploadParticles();
    if (reduceMotion || !running) renderOnce();
  }

  let observer = null;
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(
      (entries) => {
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
  const resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          resizeObserverFires += 1;
          if (resizeQueued) return;
          resizeQueued = true;
          requestAnimationFrame(() => {
            resizeQueued = false;
            onResize();
          });
        })
      : null;
  resizeObserver?.observe(container);

  const themeObserver = new MutationObserver(onThemeChange);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  window.addEventListener('resize', onResize);
  window.addEventListener('mousemove', onPointerMove, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  motionQuery.addEventListener?.('change', onMotionChange);

  function onContextLost(event) {
    event.preventDefault();
    stop();
  }
  function onContextRestored() {
    resize();
    if (reduceMotion) renderOnce();
    else start();
  }
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  resize();
  if (reduceMotion) renderOnce();
  else start();

  /**
   * اثبات مستقیم رسم: یک فریم را همگام می‌کشد و سپس پیکسل‌های بافر WebGL را
   * می‌خواند. مقایسهٔ اسکرین‌شات در حالت headless قابل اعتماد نیست (محتوای
   * WebGL ممکن است ثبت نشود)، پس این تنها سنجهٔ قطعی است.
   */
  function sampleFrame(atTime = 2.5) {
    drawFrame(atTime);

    const width = canvas.width;
    const height = canvas.height;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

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
      glError,
      meshes: meshes.length,
      particles: particles.sizes.length,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      contextLost: gl.isContextLost(),
      reduceMotion,
      isMobile,
      hasResizeObserver: Boolean(resizeObserver),
      resizeObserverFires,
      resizeCalls,
    }),
    destroy() {
      stop();
      observer?.disconnect();
      resizeObserver?.disconnect();
      themeObserver.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('mousemove', onPointerMove);
      document.removeEventListener('visibilitychange', onVisibility);
      motionQuery.removeEventListener?.('change', onMotionChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      for (const upload of Object.values(meshUploads)) {
        gl.deleteBuffer(upload.vbo);
        gl.deleteBuffer(upload.ibo);
      }
      Object.values(particleBuffers).forEach((buffer) => gl.deleteBuffer(buffer));
      gl.deleteProgram(meshProgram);
      gl.deleteProgram(pointProgram);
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
