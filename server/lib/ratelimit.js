/**
 * محدودکنندهٔ نرخ درخواست در حافظه (به ازای هر IP و هر نوع عملیات).
 * برای یک مطب تک‌سروره کافی است؛ در حالت چندپروسه‌ای باید به Redis منتقل شود.
 */
import { config } from '../config.js';

const buckets = new Map(); // key -> number[] (timestamp ms)

function prune(list, windowMs, now) {
  let i = 0;
  while (i < list.length && now - list[i] > windowMs) i += 1;
  return i ? list.slice(i) : list;
}

/**
 * @returns {{allowed: boolean, remaining: number, retryAfterSec: number}}
 */
export function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const list = prune(buckets.get(key) || [], windowMs, now);
  if (list.length >= max) {
    buckets.set(key, list);
    return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((windowMs - (now - list[0])) / 1000) };
  }
  list.push(now);
  buckets.set(key, list);
  return { allowed: true, remaining: max - list.length, retryAfterSec: 0 };
}

/** فقط برای تست‌ها */
export function resetRateLimits() {
  buckets.clear();
}

/** پاک‌سازی دوره‌ای حافظه */
export function sweepRateLimits() {
  const now = Date.now();
  for (const [key, list] of buckets) {
    const maxWindow = Math.max(
      config.limits.login.windowMs,
      config.limits.booking.windowMs,
      config.limits.track.windowMs,
      config.limits.review.windowMs
    );
    const kept = prune(list, maxWindow, now);
    if (!kept.length) buckets.delete(key);
    else buckets.set(key, kept);
  }
}

export function checkBookingLimit(ip) {
  const { max, windowMs } = config.limits.booking;
  return rateLimit(`book:${ip}`, max, windowMs);
}

export function checkTrackLimit(ip) {
  const { max, windowMs } = config.limits.track;
  return rateLimit(`track:${ip}`, max, windowMs);
}

export function checkReviewLimit(ip) {
  const { max, windowMs } = config.limits.review;
  return rateLimit(`review:${ip}`, max, windowMs);
}