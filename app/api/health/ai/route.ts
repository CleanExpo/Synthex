/**
 * AI Health Check Endpoint
 * Tests the configured AI provider's connectivity with a minimal, read-only
 * request (lists models — no tokens consumed).
 *
 * GET /api/health/ai — Returns connectivity status and latency
 *
 * Probes the provider the platform would actually call (Claude unless
 * AI_PROVIDER names another one that has a key; see lib/ai/platform-keys.ts).
 */

import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { hasPlatformAIKey } from '@/lib/ai/platform-keys';
import { resolvePlatformProviderName } from '@/lib/ai/providers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 10;

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

/** The model-list request for the provider the platform would call. */
function resolveProbe(): {
  provider: string;
  url: string;
  headers: Record<string, string>;
} | null {
  if (!hasPlatformAIKey()) return null;
  const provider = resolvePlatformProviderName();
  const bearer = (key?: string) => ({ Authorization: `Bearer ${key?.trim()}` });
  switch (provider) {
    case 'anthropic':
      return {
        provider,
        url: 'https://api.anthropic.com/v1/models',
        headers: {
          'x-api-key': process.env.ANTHROPIC_API_KEY?.trim() ?? '',
          'anthropic-version': '2023-06-01',
        },
      };
    case 'openai': {
      const base =
        process.env.OPENAI_BASE_URL?.replace(/\/$/, '') ||
        'https://api.openai.com/v1';
      return {
        provider,
        url: `${base}/models`,
        headers: bearer(process.env.OPENAI_API_KEY),
      };
    }
    case 'openrouter':
      return {
        provider,
        url: 'https://openrouter.ai/api/v1/models',
        headers: bearer(process.env.OPENROUTER_API_KEY),
      };
    case 'google':
      return {
        provider,
        url: 'https://generativelanguage.googleapis.com/v1beta/models',
        headers: {
          'x-goog-api-key': process.env.GOOGLE_AI_API_KEY?.trim() ?? '',
        },
      };
  }
}

export async function GET() {
  const startTime = Date.now();
  const resolved = resolveProbe();

  if (!resolved) {
    return NextResponse.json(
      {
        status: 'unhealthy' as const,
        latencyMs: Date.now() - startTime,
        error: 'No platform AI key configured',
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: NO_STORE }
    );
  }

  const { provider, url, headers } = resolved;

  try {
    // Minimal API call: list models (lightweight, read-only, no tokens consumed)
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    const latencyMs = Date.now() - startTime;

    if (!response.ok) {
      return NextResponse.json(
        {
          status: 'unhealthy' as const,
          provider,
          latencyMs,
          error: `${provider} returned ${response.status}: ${response.statusText}`,
          timestamp: new Date().toISOString(),
        },
        { status: 503, headers: NO_STORE }
      );
    }

    return NextResponse.json(
      {
        status: 'healthy' as const,
        provider,
        latencyMs,
        timestamp: new Date().toISOString(),
      },
      { status: 200, headers: NO_STORE }
    );
  } catch (error) {
    const latencyMs = Date.now() - startTime;
    logger.error('AI health check failed:', {
      provider,
      error: error instanceof Error ? error.message : String(error),
      latencyMs,
    });

    return NextResponse.json(
      {
        status: 'unhealthy' as const,
        provider,
        latencyMs,
        error: 'AI service check failed',
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: NO_STORE }
    );
  }
}
