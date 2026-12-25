/**
 * کلاینت سادهٔ Chrome DevTools Protocol روی WebSocket داخلی Node.
 * برای تست واقعی رابط کاربری در حالت headless استفاده می‌شود.
 */
import fs from 'node:fs';

export async function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    const listeners = new Map();
    let nextId = 0;

    ws.addEventListener('open', () => resolve(api));
    ws.addEventListener('error', () => reject(new Error('اتصال به مرورگر برقرار نشد.')));
    ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
        return;
      }
      for (const fn of listeners.get(msg.method) || []) fn(msg.params, msg.sessionId);
    });

    const api = {
      send(method, params = {}, sessionId) {
        nextId += 1;
        const id = nextId;
        return new Promise((res, rej) => {
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
          setTimeout(() => {
            if (pending.has(id)) {
              pending.delete(id);
              rej(new Error(`Timeout: ${method}`));
            }
          }, 30000);
        });
      },
      on(method, fn) {
        if (!listeners.has(method)) listeners.set(method, []);
        listeners.get(method).push(fn);
      },
      close() {
        try {
          ws.close();
        } catch {
          /* noop */
        }
      },
    };
  });
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function browserWs(port = 9222) {
  const res = await fetch(`http://127.0.0.1:${port}/json/version`);
  const info = await res.json();
  return info.webSocketDebuggerUrl;
}

/** باز کردن یک صفحه و برگرداندن ابزارهای کار با آن */
export async function openPage(port, { width = 1440, height = 900 } = {}) {
  const wsUrl = await browserWs(port);
  const browser = await connect(wsUrl);
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });

  const send = (method, params) => browser.send(method, params, sessionId);
  const errors = [];
  const logs = [];

  browser.on('Runtime.exceptionThrown', (p) => {
    const d = p?.exceptionDetails;
    errors.push(d?.exception?.description || d?.text || 'exception');
  });
  browser.on('Runtime.consoleAPICalled', (p) => {
    if (p?.type === 'error') logs.push(p.args?.map((a) => a.value || a.description).join(' '));
  });
  browser.on('Log.entryAdded', (p) => {
    if (p?.entry?.level === 'error') logs.push(`[${p.entry.source}] ${p.entry.text}`);
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  // سایت یک Service Worker دارد (public/sw.js) که صفحه‌ها را کش می‌کند.
  // در تست، پاسخِ کش‌شده می‌تواند وضعیت قدیمی (مثلاً فهرست نظرات خالی) را برگرداند
  // و نتیجه را تصادفی کند. با این تنظیم، SW کاملاً دور زده می‌شود.
  try {
    await send('Network.setBypassServiceWorker', { bypass: true });
  } catch {
    /* نسخه‌های قدیمی CDP این فرمان را ندارند */
  }
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 600,
  });

  const api = {
    browser,
    send,
    errors,
    logs,
    async goto(url, { settle = 1500 } = {}) {
      await send('Page.navigate', { url });
      await sleep(600);
      await this.waitFor('document.readyState === "complete"', 8000);
      await sleep(settle);
    },
    async waitFor(expression, timeout = 6000, interval = 120) {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        try {
          const value = await this.eval(expression);
          if (value) return value;
        } catch {
          /* ignore */
        }
        await sleep(interval);
      }
      throw new Error(`Timeout waiting for: ${expression}`);
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      }
      return r.result?.value;
    },
    async click(selector) {
      const ok = await this.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.scrollIntoView({block:'center'});
        el.click();
        return true;
      })()`);
      if (!ok) throw new Error(`عنصر پیدا نشد: ${selector}`);
      await sleep(350);
    },
    async type(selector, value) {
      const ok = await this.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      if (!ok) throw new Error(`ورودی پیدا نشد: ${selector}`);
      await sleep(120);
    },
    async screenshot(path, { fullPage = false } = {}) {
      if (!fullPage) {
        const { data } = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path, Buffer.from(data, 'base64'));
        return;
      }

      // برای اسکرین‌شات تمام‌صفحه، ارتفاع viewport را تا انتهای محتوا بزرگ می‌کنیم
      // (به‌جای clip، چون پس‌زمینه‌های ثابت در حالت clip کامل کشیده نمی‌شوند)
      const { cssContentSize } = await send('Page.getLayoutMetrics');
      const fullWidth = Math.ceil(cssContentSize.width);
      const fullHeight = Math.ceil(cssContentSize.height);

      await send('Emulation.setDeviceMetricsOverride', {
        width: fullWidth,
        height: fullHeight,
        deviceScaleFactor: width < 600 ? 2 : 1,
        mobile: width < 600,
      });
      await sleep(500);

      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path, Buffer.from(data, 'base64'));

      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: width < 600,
      });
      await sleep(200);
    },
    async close() {
      try {
        await browser.send('Target.closeTarget', { targetId });
      } catch {
        /* noop */
      }
      browser.close();
    },
  };

  return api;
}

/**
 * اولین روزی از تقویم را انتخاب می‌کند که **واقعاً ساعت آزاد دارد**.
 *
 * «اولین روز فعال» همیشه ساعت آزاد ندارد: ممکن است ساعت کاری امروز گذشته باشد
 * یا روزها با نوبت‌های موجود (و دادهٔ انباشتهٔ تست‌های قبلی) پر شده باشند.
 * این تابع روزها را به ترتیب امتحان می‌کند تا یکی با ساعت آزاد پیدا شود.
 *
 * @returns {{date: string|null, slots: number}}
 */
export async function pickDayWithSlots(page, { maxDays = 60, candidates = 8 } = {}) {
  // ۱) فهرست روزهایی که از نظر API ساعت آزاد دارند، از نزدیک به دور.
  //    (ماه جاری ممکن است کامل پر باشد؛ روز آزاد می‌تواند در ماه بعد باشد.)
  const freeDays = await page.eval(`(async () => {
    const pad = (n) => String(n).padStart(2, '0');
    const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const out = [];
    const start = new Date();
    for (let i = 0; i < ${Number(maxDays)}; i += 1) {
      const d = new Date(start.getTime() + i * 86400000);
      try {
        const res = await fetch('/api/availability?date=' + iso(d));
        if (!res.ok) continue;
        const j = await res.json();
        const slots = (j.day && j.day.slots) || [];
        const free = slots.filter((s) => s.status === 'free').length;
        if (free > 0) out.push({ date: iso(d), free });
      } catch {
        /* روز بعد */
      }
    }
    return out;
  })()`);
  if (!freeDays.length) return { date: null, slots: 0, tried: 0 };

  // ۲) کاندیدها را یکی‌یکی امتحان می‌کنیم. «ساعت آزاد» با «ساعت قابل انتخاب»
  //    یکی نیست: در ویزیت چنداسلاتی روزی که فقط یک ساعت آزاد دارد هیچ دکمهٔ فعالی
  //    ندارد. پس تا پیدا شدن روزی با دکمهٔ فعال ادامه می‌دهیم.
  const list = freeDays.slice(0, candidates);
  for (let idx = 0; idx < list.length; idx += 1) {
    const target = list[idx].date;

    // تا رسیدن به ماهِ آن روز جلو می‌رویم
    let reachable = false;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      reachable = await page.eval(`!!document.querySelector('.calendar-day[data-date="${target}"]')`);
      if (reachable) break;
      const advanced = await page.eval(`(() => {
        const btn = document.querySelector('[aria-label="ماه بعد"]');
        if (!btn || btn.disabled) return false;
        btn.click();
        return true;
      })()`);
      if (!advanced) break;
      await sleep(500);
    }
    if (!reachable) continue;

    const clicked = await page.eval(`(() => {
      const day = document.querySelector('.calendar-day[data-date="${target}"]:not(.is-disabled):not(.is-closed)');
      if (!day) return false;
      day.scrollIntoView({ block: 'center' });
      day.click();
      return true;
    })()`);
    if (!clicked) continue;

    const started = Date.now();
    while (Date.now() - started < 6000) {
      const slots = await page.eval(`document.querySelectorAll('#slotsHost .slot:not(:disabled)').length`);
      if (slots > 0) return { date: target, slots, tried: idx + 1 };
      await sleep(120);
    }
  }
  return { date: null, slots: 0, tried: list.length };
}
