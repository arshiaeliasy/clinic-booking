/**
 * بررسی سریع خروجی سئوی صفحهٔ اصلی و صفحات محتوایی (ابزار توسعه).
 *   node tools/seo-probe.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-probe-'));
process.env.CLINIC_DB = path.join(tmp, 'probe.db');
process.env.ADMIN_PASSWORD = 'SecretPass123';

const { createServer } = await import('../server/index.js');
const server = createServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const titles = new Set();
for (const p of ['/', '/darbare', '/tamas', '/khadamat', '/soalat-motadavval', '/maghalat']) {
  const html = await (await fetch(base + p)).text();
  const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  let alt = '-';
  let job = '-';
  if (ld) {
    const g = JSON.parse(ld[1].replace(/\\u003c/g, '<'));
    const graph = g['@graph'] || [];
    const ph = graph.find((n) => n['@type'] === 'Physician');
    const cl = graph.find((n) => String(n['@type'] || '').includes('MedicalClinic'));
    if (ph) {
      alt = ph['@type'] + ' alt=' + JSON.stringify(ph.alternateName) + ' job=' + ph.jobTitle;
      job = String(ph.jobTitle || '');
    }
    if (cl) alt += ' || clinic.alt=' + JSON.stringify(cl.alternateName);
  }
  titles.add(title);
  console.log(`\n=== ${p}`);
  console.log(`  title (${title.length}): ${title}`);
  console.log(`  ${alt}`);
  console.log(`  jobTitle: ${job}`);
}

server.close();
console.log(`\nUnique titles: ${titles.size}`);
process.exit(0);
