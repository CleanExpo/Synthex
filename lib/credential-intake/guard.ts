/**
 * Abuse guard for the public credential-intake routes: shared (Upstash Redis)
 * rate limiting and single-use link consumption.
 *
 * FAIL CLOSED: unlike lib/rate-limit (in-memory fallback), a public route that
 * accepts raw secrets must not silently lose its limits. If Redis is not
 * configured or errors, every call reports `unavailable` and the route returns
 * 503. Only keys derived from hashes are stored; no secret values.
 */

import { createHash } from 'crypto';
import type { NextRequest } from 'next/server';
import { Redis } from '@upstash/redis';
import { logger } from '@/lib/logger';

export const SUBMIT_LIMIT = { limit: 5, windowSeconds: 15 * 60 };
export const RESOLVE_LIMIT = { limit: 30, windowSeconds: 15 * 60 };

export type GuardResult =
  | { status: 'allowed' }
  | { status: 'limited'; retryAfterSeconds: number }
  | { status: 'unavailable' };

let client: Redis | null = null;

function getRedis(): Redis | null {
  if (client) return client;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.REDIS_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.REDIS_TOKEN;
  if (!url || !token) return null;
  try {
    client = new Redis({ url, token });
    return client;
  } catch {
    return null;
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function getClientIp(request: NextRequest): string {
  return (
    request.headers.get('x-vercel-forwarded-for') ||
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-real-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

async function bump(
  redis: Redis,
  key: string,
  windowSeconds: number
): Promise<{ count: number; ttl: number }> {
  const [count, ttl] = (await redis.pipeline().incr(key).ttl(key).exec()) as [
    number,
    number,
  ];
  if (ttl < 0) await redis.expire(key, windowSeconds);
  return { count, ttl: ttl < 0 ? windowSeconds : ttl };
}

/** Per-IP and per-link-token fixed window. `token` may be omitted (IP only). */
export async function checkRateLimit(
  request: NextRequest,
  scope: 'submit' | 'resolve',
  token?: string
): Promise<GuardResult> {
  const redis = getRedis();
  if (!redis) return { status: 'unavailable' };
  const cfg = scope === 'submit' ? SUBMIT_LIMIT : RESOLVE_LIMIT;
  const keys = [`ci:rl:${scope}:ip:${getClientIp(request)}`];
  if (token) keys.push(`ci:rl:${scope}:tok:${hashToken(token)}`);
  try {
    let worstTtl = 0;
    let limited = false;
    for (const key of keys) {
      const { count, ttl } = await bump(redis, key, cfg.windowSeconds);
      if (count > cfg.limit) {
        limited = true;
        worstTtl = Math.max(worstTtl, ttl);
      }
    }
    return limited
      ? { status: 'limited', retryAfterSeconds: worstTtl || cfg.windowSeconds }
      : { status: 'allowed' };
  } catch (error) {
    logger.error('credential-intake rate limit unavailable', {
      error: error instanceof Error ? error.message : 'unknown',
    });
    return { status: 'unavailable' };
  }
}

const usedKey = (token: string) => `ci:used:${hashToken(token)}`;

/** True when the link has already been consumed. Throws are mapped to 'unavailable'. */
export async function isLinkConsumed(
  token: string
): Promise<'consumed' | 'fresh' | 'unavailable'> {
  const redis = getRedis();
  if (!redis) return 'unavailable';
  try {
    return (await redis.get(usedKey(token))) ? 'consumed' : 'fresh';
  } catch {
    return 'unavailable';
  }
}

/**
 * Atomically claim the link (SET NX) before storing anything, so concurrent
 * submissions cannot both succeed. Release on failure so the client can retry.
 */
export async function claimLink(
  token: string,
  expiresAtSeconds?: number
): Promise<'claimed' | 'consumed' | 'unavailable'> {
  const redis = getRedis();
  if (!redis) return 'unavailable';
  const remaining = expiresAtSeconds
    ? Math.max(60, expiresAtSeconds - Math.floor(Date.now() / 1000) + 60)
    : 7 * 24 * 3600;
  try {
    const res = await redis.set(usedKey(token), '1', {
      nx: true,
      ex: remaining,
    });
    return res ? 'claimed' : 'consumed';
  } catch {
    return 'unavailable';
  }
}

export async function releaseLink(token: string): Promise<void> {
  try {
    await getRedis()?.del(usedKey(token));
  } catch {
    /* best effort */
  }
}
