/**
 * گذرگاه رویداد سبک در حافظه — برای اعلان زندهٔ پنل (Server-Sent Events).
 * رویدادها فقط برای همان پروسه‌اند (تک‌سروره بودن مطب کافی است).
 */
const listeners = new Set();
const recent = [];
const MAX_RECENT = 50;

/** ثبت یک رویداد (نوع + دادهٔ سبک) */
export function emitEvent(type, payload = {}) {
  const event = { type, payload, at: new Date().toISOString() };
  recent.push(event);
  if (recent.length > MAX_RECENT) recent.shift();
  for (const fn of listeners) {
    try {
      fn(event);
    } catch {
      /* یک شنوندهٔ خراب نباید بقیه را متوقف کند */
    }
  }
  return event;
}

export function onEvent(handler) {
  listeners.add(handler);
  return () => listeners.delete(handler);
}

export function recentEvents(limit = 20) {
  return recent.slice(-Math.max(1, Number(limit) || 20));
}

export function listenerCount() {
  return listeners.size;
}
