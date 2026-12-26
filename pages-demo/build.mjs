/**
 * ساخت صفحهٔ نمایش استاتیک برای GitHub Pages از روی public/
 *
 *   node pages-demo/build.mjs
 *
 * خروجی در پوشهٔ `_site/` ساخته می‌شود و شامل خودِ `public/` به‌اضافهٔ:
 *   - بازنویسی مسیرهای مطلق دارایی‌ها به نسبی (چون Pages زیر /clinic-booking/ سرو می‌شود)
 *   - نگاشت پیوندهای مسیرهای سرور به لنگرهای همان صفحه
 *   - غیرفعال‌کردن Service Worker در نسخهٔ نمایشی
 *   - تزریق `demo.js` و `demo-clinic.json` (پاسخ‌های نمایشی API تا پوسته بدون بک‌اند رندر شود)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const src = path.join(root, 'public');
const out = path.join(root, '_site');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });

function readOut(rel) {
  return fs.readFileSync(path.join(out, rel), 'utf8');
}

function writeOut(rel, text) {
  fs.writeFileSync(path.join(out, rel), text, 'utf8');
}

function editOut(rel, fn) {
  const before = readOut(rel);
  const after = fn(before);
  if (after !== before) writeOut(rel, after);
}

function walk(dir, filter, list = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, filter, list);
    else if (filter(full)) list.push(path.relative(out, full).replace(/\\/g, '/'));
  }
  return list;
}

/* ۱) فایل‌های HTML: مسیر دارایی‌ها نسبی شود؛ پیوندهای مسیر سرور به لنگر صفحه نگاشت شوند */
const htmlFiles = walk(out, (f) => f.endsWith('.html'));
for (const rel of htmlFiles) {
  editOut(rel, (html) => {
    let next = html
      .replace(/href="\/khadamat"/g, 'href="#services"')
      .replace(/href="\/tamas"/g, 'href="#location"');
    next = next.replace(
      /(href|src)="\/((?:css|js|fonts|assets|vendor|favicon[^"/]*|apple-touch-icon\.png|icon-\d+\.png|manifest\.webmanifest|offline\.html|sw\.js|og-image\.png|robots\.txt)[^"]*)"/g,
      '$1="$2"'
    );
    return next;
  });
}

/* ۲) index.html: تزریق شبیه‌ساز API نمایشی قبل از اسکریپت‌های صفحه */
editOut('index.html', (html) => {
  const before = '<script src="js/theme-boot.js"></script>';
  if (!html.includes(before)) throw new Error('index.html: script tag for theme-boot.js not found');
  return html.replace(before, '<script src="demo.js"></script>\n    ' + before);
});

/* ۳) CSS: مسیر فونت‌ها نسبت به پوشهٔ css/ */
const cssFiles = walk(out, (f) => f.endsWith('.css'));
for (const rel of cssFiles) {
  editOut(rel, (css) => css.replace(/url\((['"]?)\/(?!\/)/g, 'url($1../'));
}

/* ۴) JS: مسیر ماژول مشترک شمسی، مدل سه‌بعدی و کدگشا؛ غیرفعال‌کردن Service Worker */
const jsFiles = walk(out, (f) => f.endsWith('.js') || f.endsWith('.mjs'));
for (const rel of jsFiles) {
  editOut(rel, (code) => {
    let next = code.replace(/(['"])\/js\/lib\/jalali\.js\1/g, '$1../lib/jalali.js$1');
    next = next.replace(
      /navigator\.serviceWorker\.register\('\/sw\.js'\)\.catch\(\(\) => \{\}\);/g,
      '/* service worker disabled in the static demo */'
    );
    return next;
  });
}
editOut('js/hero-3d.js', (code) =>
  code
    .replace("'/assets/ear-atlas.glb'", "'assets/ear-atlas.glb'")
    .replace("'/vendor/three/draco/'", "'vendor/three/draco/'")
);

/* ۵) manifest: مسیرهای نسبی برای زیرمسیر Pages */
editOut('manifest.webmanifest', (text) => {
  const manifest = JSON.parse(text);
  manifest.start_url = './';
  manifest.scope = './';
  manifest.icons = (manifest.icons || []).map((icon) => ({
    ...icon,
    src: String(icon.src || '').replace(/^\//, ''),
  }));
  return JSON.stringify(manifest, null, 2) + '\n';
});

/* ۶) فایل‌های نمایشی Pages */
fs.rmSync(path.join(out, 'sw.js'), { force: true }); // در نسخهٔ استاتیک ثبت نمی‌شود
fs.copyFileSync(path.join(here, 'demo.js'), path.join(out, 'demo.js'));
fs.copyFileSync(path.join(here, 'fixtures', 'clinic.json'), path.join(out, 'demo-clinic.json'));
fs.writeFileSync(path.join(out, '.nojekyll'), '');

/* ۷) بررسی نهایی: چیزی نباید به مسیرهای مطلق شکننده باقی مانده باشد */
const leftovers = [];
for (const rel of [...htmlFiles, ...cssFiles, ...jsFiles]) {
  if (rel.startsWith('vendor/') || rel === 'js/lib/jalali.js' || rel === 'demo.js' || rel === 'sw.js') continue;
  const text = readOut(rel);
  if (rel.endsWith('.html') && /(?:href|src)="\/(?:css|js|fonts|assets|vendor|favicon|manifest)/.test(text)) {
    leftovers.push(rel);
  }
  if (rel.endsWith('.css') && /url\((['"]?)\/(?:fonts|assets|vendor)/.test(text)) leftovers.push(rel);
  if (rel.endsWith('.js') && /['"]\/(?:js\/lib|assets|vendor|sw\.js)/.test(text)) leftovers.push(rel);
}
if (leftovers.length) {
  console.error('Unrewritten absolute paths in:', [...new Set(leftovers)].join(', '));
  process.exit(1);
}

const count = walk(out, () => true).length;
console.log(`Pages demo built in _site/ (${count} files).`);
