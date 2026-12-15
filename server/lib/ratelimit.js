/**
 * محدودکنندهٔ نرخ درخواست در حافظه (به ازای هر IP و هر نوع عملیات).
 * برای یک مطب تک‌سروره کافی است؛ در حالت چندپروسه‌ای باید به Redis منتقل شود.
 */
import { config } from '../config.js';

const buckets = new Map(); // key -> { hits: number[], windowMs: number }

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
  const bucket = buckets.get(key);
  const hits = prune(bucket?.hits || [], windowMs, now);
  if (hits.length >= max) {
    buckets.set(key, { hits, windowMs });
    return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((windowMs - (now - hits[0])) / 1000) };
  }
  hits.push(now);
  buckets.set(key, { hits, windowMs });
  return { allowed: true, remaining: max - hits.length, retryAfterSec: 0 };
}

/** فقط برای تست‌ها */
export function resetRateLimits() {
  buckets.clear();
}

/** پاک‌سازی دوره‌ای حافظه — هر سبد با پنجرهٔ زمانی خودش هرس می‌شود */
export function sweepRateLimits() {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    const kept = prune(bucket.hits, bucket.windowMs, now);
    if (!kept.length) buckets.delete(key);
    else buckets.set(key, { hits: kept, windowMs: bucket.windowMs });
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