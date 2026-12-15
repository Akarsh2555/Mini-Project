import { ApiError } from './errors';

const windowMs = 60_000;
const maxWindows = 50_000;

/** A bounded, process-local fixed-window limiter. */
export function createRateLimiter(now = Date.now) {
  const windows = new Map<string, { count: number; expires: number }>();
  let sweepAfter = 0;
  return (key: string, limit: number, reply: { header(name: string, value: string): unknown }): void => {
    const time = now();
    if (time >= sweepAfter) {
      for (const [key, bucket] of windows) {
        if (bucket.expires <= time) windows.delete(key);
      }
      sweepAfter = time + windowMs;
    }
    const existing = windows.get(key);
    const active = existing && existing.expires > time ? existing : undefined;
    const retryMs = active && active.count >= limit ? active.expires - time : 0;
    const full = !existing && windows.size >= maxWindows;
    if (retryMs > 0 || full) {
      reply.header('Retry-After', String(Math.max(1, Math.ceil((retryMs || windowMs) / 1000))));
      throw new ApiError(429, 'rate_limited', 'Too many requests. Try again later.');
    }
    const bucket = active ?? { count: 0, expires: time + windowMs };
    bucket.count += 1;
    windows.set(key, bucket);
  };
}
