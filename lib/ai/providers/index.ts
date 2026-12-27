/**
 * AI Provider Factory
 *
 * Returns the configured AI provider based on the AI_PROVIDER env var.
 * Defaults to Anthropic: Synthex calls Claude on the API credits included with
 * the Max plan (founder ruling 04/12/2026, SYN-1448).
 *
 * Supports user API key injection: pass { apiKey, provider } to create
 * a per-request provider instance using the user's own credentials.
 *
 * ENVIRONMENT VARIABLES:
 * - AI_PROVIDER: Provider selection (PUBLIC, optional)
 *   Values: "anthropic" (default) | "openai" | "openrouter" | "google"
 *   Honoured only while that provider has a key (see platform-keys.ts).
 *
 * Usage:
 *   // Platform key (singleton, cached)
 *   const ai = getAIProvider();
 *
 *   // User key (per-request, not cached)
 *   const ai = getAIProvider({ apiKey: userKey, provider: 'openai' });
 *
 *   const response = await ai.complete({ model: ai.models.balanced, messages: [...] });
 */

import { logger } from '@/lib/logger';
import {
  firstPlatformProviderWithKey,
  hasPlatformKeyFor,
} from '@/lib/ai/platform-keys';
import type { AIProvider } from './base-provider';
import { OpenAIProvider } from './openai-provider';
import { OpenRouterProvider } from './openrouter-provider';
import { AnthropicProvider } from './anthropic-provider';
import { GoogleProvider } from './google-provider';

export type {
  AIProvider,
  AIMessage,
  AICompletionRequest,
  AICompletionResponse,
  ModelPresets,
} from './base-provider';

type ProviderName = 'openai' | 'openrouter' | 'anthropic' | 'google';

/** Reported when no platform provider has a key; its call then fails honestly. */
const DEFAULT_PROVIDER: ProviderName = 'anthropic';

/** The platform provider getAIProvider() would build, without building it. */
export function resolvePlatformProviderName(): ProviderName {
  const raw = process.env.AI_PROVIDER?.trim();
  if (isSupportedProvider(raw)) {
    if (hasPlatformKeyFor(raw)) return raw;
    // A setting left behind after its key was removed must not switch AI off
    // while another provider is ready.
    const withKey = firstPlatformProviderWithKey();
    if (!withKey) return raw;
    logger.warn('AI_PROVIDER names a provider with no key; using another', {
      configured: raw,
      using: withKey,
    });
    return withKey;
  }
  if (raw) {
    // An explicit but unsupported value (e.g. the removed "ollama") must not be
    // substituted silently. Warn loudly, then fall back to a configured cloud key.
    logger.warn('Unsupported AI_PROVIDER value ignored; falling back', {
      configured: raw,
      supported: Object.keys(providerFactories),
    });
  }
  return firstPlatformProviderWithKey() ?? DEFAULT_PROVIDER;
}

interface UserKeyOptions {
  /** User's own API key (decrypted). Creates a fresh provider instance. */
  apiKey: string;
  /** Which provider this key is for. Defaults to AI_PROVIDER env var. */
  provider?: ProviderName;
}

const providerFactories: Record<ProviderName, (apiKey?: string) => AIProvider> =
  {
    openai: (key?) => new OpenAIProvider(key),
    openrouter: (key?) => new OpenRouterProvider(key),
    anthropic: (key?) => new AnthropicProvider(key),
    google: (key?) => new GoogleProvider(key),
  };

/** Own-property check: inherited names such as "toString" are not providers. */
function isSupportedProvider(name: string | undefined): name is ProviderName {
  return (
    !!name && Object.prototype.hasOwnProperty.call(providerFactories, name)
  );
}

let cachedProvider: AIProvider | null = null;
let cachedProviderName: string | null = null;

/**
 * Get the active AI provider.
 *
 * Without options: returns singleton using platform env vars (cached per process).
 * With options.apiKey: returns a fresh instance using the user's key (NOT cached).
 */
export function getAIProvider(options?: UserKeyOptions): AIProvider {
  // --- User key path: create fresh instance, never cached ---
  if (options?.apiKey) {
    const name = (options.provider ||
      resolvePlatformProviderName()) as ProviderName;
    const factory = isSupportedProvider(name)
      ? providerFactories[name]
      : undefined;
    if (!factory) {
      logger.warn('Unknown provider for user key, falling back to openai', {
        provider: name,
      });
      return new OpenAIProvider(options.apiKey);
    }
    return factory(options.apiKey);
  }

  // --- Platform key path: singleton, cached ---
  const name = resolvePlatformProviderName();

  // Return cached if same provider
  if (cachedProvider && cachedProviderName === name) {
    return cachedProvider;
  }

  const factory = providerFactories[name];
  if (!factory) {
    logger.warn('Unknown AI_PROVIDER value, falling back to openai', {
      configured: name,
    });
    cachedProvider = new OpenAIProvider();
    cachedProviderName = 'openai';
    return cachedProvider;
  }

  cachedProvider = factory();
  cachedProviderName = name;
  logger.info('AI provider initialized', { provider: cachedProvider.name });
  return cachedProvider;
}
