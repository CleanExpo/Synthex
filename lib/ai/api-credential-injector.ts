/**
 * API Credential Injector
 *
 * Bridges user-stored API credentials (from onboarding/settings) into AI provider calls.
 * Decrypts the stored key and returns it for use with getAIProvider().
 *
 * Usage:
 *   const userKey = await getUserProviderApiKey(userId, 'openrouter');
 *   const ai = getAIProvider({ apiKey: userKey || undefined });
 *   const response = await ai.complete({ ... });
 */

import { prisma } from '@/lib/prisma';
import { decryptApiKey } from '@/lib/encryption/api-key-encryption';
import { logger } from '@/lib/logger';
import { getAIProvider } from '@/lib/ai/providers';
import type { AIProvider } from '@/lib/ai/providers';
import { hasPlatformAIKey } from '@/lib/ai/platform-keys';
import { getEffectiveOrganizationId } from '@/lib/multi-business/business-scope';

/**
 * Maps our credential provider names to the provider factory names.
 *
 * Each provider MUST map to its own factory. A user's OpenAI key
 * (`sk-...`/`sk-proj-...`) must go to the OpenAI provider — mapping it to
 * 'openrouter' sent the user's secret as a Bearer token to openrouter.ai,
 * which both failed the call AND leaked the key to an unrelated third party.
 */
const PROVIDER_MAP: Record<string, string> = {
  openrouter: 'openrouter',
  openai: 'openai',
  anthropic: 'anthropic',
  google: 'google',
};

/**
 * Get the decrypted API key for a user's preferred AI provider.
 *
 * @param userId - Authenticated user ID
 * @param provider - Provider name ('openrouter', 'anthropic', 'google', 'openai')
 * @param organizationId - The business the work is for. Left out, it is the one
 *   the user is working in now. A key saved for another business is never used:
 *   that business would pay, and would see, work that is not its own. A key
 *   saved with no business is the user's own and always allowed.
 * @returns Decrypted API key string, or null if no valid key is stored
 */
export async function getUserProviderApiKey(
  userId: string,
  provider: string,
  organizationId?: string | null
): Promise<string | null> {
  try {
    const business =
      organizationId === undefined
        ? await getEffectiveOrganizationId(userId)
        : organizationId;
    const rows = await prisma.aPICredential.findMany({
      where: {
        userId,
        provider,
        isActive: true,
        revokedAt: null,
        OR: [
          { organizationId: null },
          ...(business ? [{ organizationId: business }] : []),
        ],
      },
      orderBy: { createdAt: 'desc' }, // Most recently added key wins
    });
    // The business's keys before the person's own.
    const candidates = [
      ...rows.filter(r => r.organizationId !== null),
      ...rows.filter(r => r.organizationId === null),
    ];
    for (const credential of candidates) {
      // A key explicitly validated and found invalid must NOT be used: sending
      // it wastes a call and (for mis-provider'd keys) risks transmitting the
      // secret to the wrong endpoint. The next key may still be good.
      if (credential.isValid === false && credential.lastValidatedAt) {
        logger.warn('Skipping user API key previously marked invalid', {
          userId,
          provider,
          credentialId: credential.id,
        });
        continue;
      }
      try {
        return decryptApiKey(credential.encryptedKey);
      } catch (error) {
        logger.error('User API key cannot be decrypted; trying the next', {
          userId,
          provider,
          credentialId: credential.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return null;
  } catch (error) {
    logger.error('Failed to retrieve user API credential', {
      userId,
      provider,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * Get the appropriate provider name for factory use.
 * Maps user-facing provider names to internal provider names.
 */
export function resolveProviderName(userProvider: string): string {
  return PROVIDER_MAP[userProvider.toLowerCase()] || userProvider.toLowerCase();
}

/**
 * Convenience: get user key and resolved provider in one call.
 * Falls through providers in preference order if the primary has no key.
 */
export async function getUserAICredentials(
  userId: string,
  organizationId?: string | null
): Promise<{ provider: string; apiKey: string } | null> {
  const business =
    organizationId === undefined
      ? await getEffectiveOrganizationId(userId)
      : organizationId;
  // Try providers in order of preference
  const providerOrder = ['openrouter', 'anthropic', 'google', 'openai'];

  for (const provider of providerOrder) {
    const key = await getUserProviderApiKey(userId, provider, business);
    if (key) {
      return {
        provider: resolveProviderName(provider),
        apiKey: key,
      };
    }
  }

  return null;
}

/**
 * Resolve the AI provider for a user.
 *
 * If the user has stored API credentials, returns a provider instance using
 * their key. Otherwise falls back to the platform's shared key.
 *
 * Usage:
 *   const ai = await resolveAIProvider(userId);
 *   const response = await ai.complete({ model: ai.models.balanced, messages: [...] });
 */
export async function resolveAIProvider(userId: string): Promise<AIProvider> {
  const userCreds = await getUserAICredentials(userId);
  if (userCreds) {
    return getAIProvider({
      apiKey: userCreds.apiKey,
      provider: userCreds.provider as
        | 'openai'
        | 'openrouter'
        | 'anthropic'
        | 'google',
    });
  }
  return getAIProvider();
}

/**
 * Check if the user (or the platform) has any AI provider available.
 * Returns true if the user has stored credentials OR the platform has
 * an OPENROUTER_API_KEY configured.
 */
export async function hasAIAccess(userId: string): Promise<boolean> {
  const userCreds = await getUserAICredentials(userId);
  if (userCreds) return true;
  return hasPlatformAIKey();
}
