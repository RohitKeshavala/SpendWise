import { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError } from '../errors/AppError.js';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
  code?: string;
  keyGenerator?: (req: Request) => string;
  skip?: (req: Request) => boolean;
  enabled?: boolean;
  now?: () => number;
  maxEntries?: number;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export const DEFAULT_API_RATE_LIMIT = {
  windowMs: 15 * 60 * 1000,
  max: 100,
} as const;

export const DEFAULT_AUTH_RATE_LIMIT = {
  windowMs: 15 * 60 * 1000,
  max: 10,
} as const;

const DEFAULT_MAX_ENTRIES = 10_000;

export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const {
    windowMs,
    max,
    message = 'Too many requests, please try again later',
    code = 'RATE_LIMITED',
    keyGenerator = (req: Request) => req.ip || req.socket?.remoteAddress || 'unknown',
    skip,
    enabled,
    now = () => Date.now(),
    maxEntries = DEFAULT_MAX_ENTRIES,
  } = options;

  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new Error('Rate limiter windowMs must be a positive number');
  }
  if (!Number.isInteger(max) || max < 0) {
    throw new Error('Rate limiter max must be a non-negative integer');
  }
  if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
    throw new Error('Rate limiter maxEntries must be a positive integer');
  }

  const buckets = new Map<string, RateLimitEntry>();
  let lastCleanup = now();

  return (req: Request, res: Response, next: NextFunction): void => {
    const isEnabled = enabled ?? process.env.NODE_ENV !== 'test';
    if (!isEnabled || skip?.(req)) {
      next();
      return;
    }

    const currentTime = now();
    if (currentTime - lastCleanup >= windowMs) {
      for (const [bucketKey, bucket] of buckets.entries()) {
        if (bucket.resetAt <= currentTime) {
          buckets.delete(bucketKey);
        }
      }
      lastCleanup = currentTime;
    }

    const key = keyGenerator(req);
    let entry = buckets.get(key);

    if (!entry || entry.resetAt <= currentTime) {
      if (!entry && buckets.size >= maxEntries) {
        // First evict any expired buckets
        for (const [bucketKey, bucket] of buckets.entries()) {
          if (bucket.resetAt <= currentTime) {
            buckets.delete(bucketKey);
          }
        }
        // If still at capacity, evict the oldest inserted entry
        if (buckets.size >= maxEntries) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) {
            buckets.delete(oldestKey);
          }
        }
      }
      entry = {
        count: 0,
        resetAt: currentTime + windowMs,
      };
      buckets.set(key, entry);
    }

    entry.count += 1;

    const remaining = Math.max(0, max - entry.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - currentTime) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      next(new AppError(429, code, message));
      return;
    }

    next();
  };
}

export const apiRateLimiter = createRateLimiter(DEFAULT_API_RATE_LIMIT);

export const authRateLimiter = createRateLimiter({
  ...DEFAULT_AUTH_RATE_LIMIT,
  message: 'Too many authentication attempts, please try again later',
});
