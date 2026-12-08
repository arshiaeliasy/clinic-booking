/**
 * تعمیر فایل‌هایی که متن فارسی‌شان دوبار انکود شده (UTF-8 → cp1252 → UTF-8).
 *   node tools/fix-encoding.js [--check]
 */
import fs from 'node:fs';
import path from 'node:path';

// جدول معکوس cp1252 برای بازهٔ ۰x80–۰x9F
const CP1252_REVERSE = new Map(
  Object.entries({
    '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87,
    'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91,
    '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98,
    '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
  }).map(([ch, byte]) => [ch, byte])
);

function toBytes(text) {
  const bytes = Buffer.alloc(text.length);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x100) bytes[i] = code;
    else if (CP1252_REVERSE.has(text[i])) bytes[i] = CP1252_REVERSE.get(text[i]);
    else return null; // کاراکتری خارج از cp1252 → این فایل سالم است
  }
  return bytes;
}

function looksDoubleEncoded(text) {
  // نشانه‌های کلاسیک دوبار‌انکود‌شدن متن فارسی
  const markers = (text.match(/[ØÙÚÛâ•ÃÂ]/g) || []).length;
  const persian = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const arabicPresentation = (text.match(/[ØÙ]/g) || []).length;
  return { markers, persian, arabicPresentation };
}

const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.git')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(html|css|js|mjs|json|md|sql|txt|bat)$/i.test(entry.name)) files.push(full);
  }
};
walk('.');

const checkOnly = process.argv.includes('--check');
let broken = 0;
let fixed = 0;

for (const file of files) {
  let text = fs.readFileSync(file, 'utf8');
  const { markers, persian } = looksDoubleEncoded(text);
  const suspicious = markers > 3 && persian === 0;
  if (!suspicious) continue;

  // BOM اضافه‌شده توسط PowerShell در ابتدای فایل را حذف می‌کنیم
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const bytes = toBytes(text);
  if (!bytes) {
    console.log(`SKIP  ${file} (کاراکتر خارج از cp1252)`);
    continue;
  }

  const repaired = bytes.toString('utf8');
  const after = looksDoubleEncoded(repaired);
  const improved = after.persian > persian && after.markers < markers;

  if (!improved) {
    console.log(`SKIP  ${file} (تعمیر نتیجه نداد)`);
    continue;
  }

  broken += 1;
  if (checkOnly) {
    console.log(`BROKEN  ${file}  (نشانه‌ها=${markers}، فارسی=${after.persian})`);
  } else {
    fs.writeFileSync(file, repaired, 'utf8');
    fixed += 1;
    console.log(`FIXED   ${file}  → ${after.persian} کاراکتر فارسی`);
  }
}

console.log(`\n${checkOnly ? `فایل معیوب: ${broken}` : `تعمیر شد: ${fixed}`}`);
