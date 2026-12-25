import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
}

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function createAdminAuthMiddleware(adminApiKey?: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!adminApiKey) {
      next();
      return;
    }

    const authHeader = req.header('authorization') ?? '';
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const headerKey = (req.header('x-api-key') ?? '').trim();
    const candidate = bearerToken || headerKey;

    if (!candidate || !timingSafeMatch(candidate, adminApiKey)) {
      res.status(401).json({ error: 'Unauthorized: valid admin API key required' });
      return;
    }

    next();
  };
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  nowFn?: () => number;
}

export function createRateLimiter(options: RateLimitOptions) {
  const hits = new Map<string, number[]>();
  const nowFn = options.nowFn ?? Date.now;

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = nowFn();
    const windowStart = now - options.windowMs;
    const key = req.ip || req.socket.remoteAddress || 'unknown';

    const existing = (hits.get(key) ?? []).filter((ts) => ts > windowStart);
    if (existing.length >= options.maxRequests) {
      const oldest = existing[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.status(429).json({ error: 'Too many requests' });
      return;
    }

    existing.push(now);
    hits.set(key, existing);

    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - existing.length)));
    next();
  };
}
