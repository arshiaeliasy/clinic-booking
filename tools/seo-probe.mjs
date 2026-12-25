/**
 * بررسی سریع خروجی سئوی صفحهٔ اصلی و صفحات محتوایی (ابزار توسعه).
 *   node tools/seo-probe.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-probe-'));
process.env.CLINIC_DB = path.join(tmp, 'probe.db');
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.BACKUP_DIR = path.join(tmp, 'backups');
process.env.SMS_OUTBOX_PATH = path.join(tmp, 'sms-outbox.log');
process.env.ADMIN_PASSWORD = `Seo-${crypto.randomBytes(18).toString('base64url')}-9`;
process.env.CLINIC_TEST_MODE = '1';
process.env.SMS_PROVIDER = 'console';

const { createServer } = await import('../server/index.js');
const { closeDB } = await import('../server/db.js');
const server = createServer();
const titles = new Set();
try {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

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

  console.log(`\nUnique titles: ${titles.size}`);
} finally {
  try {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
        else resolve();
      });
    });
  } finally {
    closeDB();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
