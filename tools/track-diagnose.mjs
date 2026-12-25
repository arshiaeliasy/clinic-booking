/**
 * Read-only diagnosis of #trackResult.has-data through Chrome CDP.
 * Usage: node tools/track-diagnose.mjs [baseUrl] [cdpPort]
 * Creates no appointments, reads no patient records, and sends no SMS.
 */
import { openPage, sleep } from './cdp.mjs';

const base = process.argv[2] || 'http://127.0.0.1:4323';
const port = Number(process.argv[3] || 9222);
const page = await openPage(port, { width: 1280, height: 900 });
const requests = [];
const errors = [];
let intercepted = false;

page.browser.on('Network.responseReceived', (event) => {
  const url = event.response?.url || '';
  try {
    const parsed = new URL(url);
    if (parsed.origin === new URL(base).origin && /^\/api\/appointments\/[^/]+$/.test(parsed.pathname)) {
      requests.push({ kind: 'response', status: event.response.status });
    }
  } catch { /* Ignore unrelated or malformed URLs. */ }
});

page.browser.on('Fetch.requestPaused', async (event) => {
  try {
    const parsed = new URL(event.request.url);
    if (parsed.origin === new URL(base).origin && parsed.pathname === '/api/appointments/DIAG0000') {
      intercepted = true;
      await page.send('Fetch.fulfillRequest', {
        requestId: event.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
        body: Buffer.from(JSON.stringify({
          ok: true,
          appointment: {
            trackingCode: 'DIAG0000',
            date: '2027-01-01',
            jalaliLabel: 'تاريخ آزمايشي',
            weekdayLabel: 'آزمايشي',
            time: '10:00',
            endTime: '10:20',
            durationMin: 20,
            visitTypeLabel: 'ويزيت آزمايشي',
            status: 'cancelled',
            statusLabel: 'لغو شده',
            patientName: 'بيمار آزمايشي',
            note: '',
          },
          clinic: {},
        })).toString('base64'),
      });
      return;
    }
    await page.send('Fetch.continueRequest', { requestId: event.requestId });
  } catch (err) {
    errors.push(`interception: ${err.message}`);
  }
});

async function state() {
  return page.eval(`(() => ({
    resultClasses: [...document.querySelector('#trackResult').classList],
    hasData: document.querySelector('#trackResult').classList.contains('has-data'),
    mobileError: document.querySelector('[data-error="trackMobile"]').textContent.trim(),
    formError: document.querySelector('#trackError').textContent.trim(),
    formErrorHidden: document.querySelector('#trackError').classList.contains('hidden'),
    renderedSyntheticFixture: document.querySelector('#trackResult').textContent.includes('بيمار آزمايشي'),
  }))()`);
}

async function fillAndSubmit(mobile) {
  await page.type('#trackCode', 'DIAG0000');
  await page.type('#trackMobile', mobile);
  await page.click('#trackForm button[type="submit"]');
  await sleep(600);
}

try {
  await page.goto(`${base}/`, { settle: 1500 });
  await fillAndSubmit('1234');
  const shortMobile = await state();
  const shortMobileRequestCount = requests.length;
  console.log(JSON.stringify({ case: 'four-digit mobile', ...shortMobile, trackingRequestCount: shortMobileRequestCount }));

  await fillAndSubmit('09000000000');
  await sleep(400);
  const fullMobile = await state();
  console.log(JSON.stringify({ case: 'unknown synthetic code, full dummy mobile', ...fullMobile, trackingResponses: requests }));

  await page.send('Fetch.enable', { patterns: [{ urlPattern: `${base}/api/appointments/*`, requestStage: 'Request' }] });
  await fillAndSubmit('09000000000');
  await sleep(300);
  await page.waitFor(`document.querySelector('#trackResult').classList.contains('has-data')`, 3000);
  console.log(JSON.stringify({ case: 'intercepted synthetic success', ...(await state()), intercepted }));

  const safeErrors = [...page.errors, ...page.logs, ...errors].filter((text) => text && !/Failed to load resource:.*404/.test(text));
  console.log(JSON.stringify({ case: 'diagnostic script', errors: safeErrors }));
} catch (err) {
  console.log(JSON.stringify({ case: 'diagnostic failure', error: err.message, ...(await state()), trackingResponses: requests }));
  process.exitCode = 1;
} finally {
  await page.close();
}
