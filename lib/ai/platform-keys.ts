/**
 * Platform-level AI provider key detection.
 *
 * The one owner of "which platform AI provider can we call, and in what
 * order". Claude is first: Synthex runs on the API credits included with the
 * Max plan (founder ruling 04/12/2026, SYN-1448). The others are used only
 * when no Anthropic key is present.
 *
 * Edge-safe (no DB/Node-only imports): safe for middleware and route handlers.
 */
export const PLATFORM_AI_PROVIDERS = [
  'anthropic',
  'openai',
  'openrouter',
  'google',
] as const;

export type PlatformAIProvider = (typeof PLATFORM_AI_PROVIDERS)[number];

/** The settings those keys live in, in the same order. */
export const PLATFORM_AI_KEY_NAMES = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'GOOGLE_AI_API_KEY',
] as const;

/** True when the platform holds a non-blank key for this provider. */
export function hasPlatformKeyFor(provider: PlatformAIProvider): boolean {
  // Written out, not looked up by a computed name, so bundlers can see each one.
  const keys: Record<PlatformAIProvider, string | undefined> = {
    anthropic: process.env.ANTHROPIC_API_KEY,
    openai: process.env.OPENAI_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
    google: process.env.GOOGLE_AI_API_KEY,
  };
  return !!keys[provider]?.trim();
}

/** The first provider, in platform order, that has a key. */
export function firstPlatformProviderWithKey(): PlatformAIProvider | null {
  return PLATFORM_AI_PROVIDERS.find(hasPlatformKeyFor) ?? null;
}

export function hasPlatformAIKey(): boolean {
  return firstPlatformProviderWithKey() !== null;
}

/** Shown when neither the platform nor the user has a key. Names no vendor to buy from. */
export const NO_AI_KEY_MESSAGE =
  'AI is not connected. An administrator needs to connect the platform AI account, or you can add your own API key in Settings.';
