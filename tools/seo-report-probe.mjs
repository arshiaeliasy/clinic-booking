// نمایش نمرهٔ آمادگی سئو و چک‌لیست دقیق، بدون اجرای سرور
// اجرا:  node tools/seo-report-probe.mjs
import { getSetting, closeDB } from '../server/db.js';
import { seoReport } from '../server/lib/seo.js';

const report = seoReport({ headers: {} });

console.log(`\nنمرهٔ آمادگی: ${report.score}٪`);
console.log(`canonical: ${report.canonical}\n`);

for (const c of report.checks) {
  console.log(`  ${c.ok ? '✓' : '!'}  ${c.label}`);
}

const missing = report.checks.filter((c) => !c.ok);
console.log(
  missing.length
    ? `\n${missing.length} مورد باقی مانده: ${missing.map((c) => c.key).join(', ')}`
    : '\nهمهٔ موارد کامل است.'
);
console.log();

closeDB();
