/**
 * Client-Branded Content Service
 *
 * CORE PRINCIPLE: Every piece of content Synthex generates for a client
 * uses the CLIENT'S own API keys (from Vault) and brand identity
 * (from ClientBrandProfile). No generic templates. No Synthex fallback keys.
 *
 * This is what makes Synthex worth the monthly subscription — every output
 * is uniquely branded, using the client's own tokens and voice.
 */

import { VaultService } from '@/lib/vault/vault-service';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { getAIProvider, type AIProvider } from '@/lib/ai/providers';
import { UsageMeter, totalUsage, type ModelUsage } from '@/lib/ai/usage-meter';
import type { GovernorProvider } from '@/lib/ai/governor';
import type { UserProviderCredentials } from '@/lib/ai/content-generator';
import { generationProvider } from '@/lib/ai/governed-generation';
import { withAntiSlop } from '@/lib/ai/prompts/anti-slop-directive';
import { withSocialPostVoice } from '@/lib/ai/prompts/social-post-voice';
import { sanitizeSocialPost } from '@/lib/ai/sanitize-social-post';
import type { VaultActor } from '@/lib/vault/types';
import { hasPlatformAIKey } from '@/lib/ai/platform-keys';
import { getUserAICredentials } from '@/lib/ai/api-credential-injector';
// =============================================================================
// Types
// =============================================================================

/** Brand profile loaded from DB for content generation */
export interface ClientBrand {
  orgId: string;
  businessName: string;
  vertical: string;
  industry: string;
  primaryColour: string | null;
  secondaryColour: string | null;
  neutralColour: string | null;
  logoUrl: string | null;
  brandVoice: {
    formality: number; // 1-5 scale
    boldness: number; // 1-5 scale
    tone: string; // e.g. "friendly", "authoritative"
    samplePhrases: string[];
  };
  persona: {
    ageRange: string;
    values: string[];
    painPoints: string[];
    description: string;
  };
}
type CredentialSource = 'client_vault' | 'user_key' | 'synthex_fallback';

/** Whose key a generation uses. No `key` means the platform's own account. */
interface ResolvedPayer {
  source: CredentialSource;
  provider: GovernorProvider;
  key?: UserProviderCredentials;
  /** Set only where the vendor's own preset is not the one we want. */
  model?: string;
}

/** Content generation request */
export interface BrandedContentRequest {
  orgId: string;
  userId: string;
  platform: string;
  prompt: string;
  contentType?: 'post' | 'caption' | 'thread' | 'article' | 'story';
  tone?: string;
  targetLength?: 'short' | 'medium' | 'long';
  includeHashtags?: boolean;
  includeEmojis?: boolean;
  customInstructions?: string;
  /**
   * The key the caller already resolved. Used when the Vault has none; looked
   * up for this user and business when left out.
   */
  credential?: UserProviderCredentials;
  /** The caller's meter, when it writes the receipt. */
  meter?: UsageMeter;
}

/** Branded content output */
export interface BrandedContentResult {
  content: string;
  variations: string[];
  brandApplied: boolean;
  credentialSource: CredentialSource;
  model: string;
  metadata: {
    platform: string;
    brandVoiceApplied: boolean;
    personaApplied: boolean;
    colourPaletteAvailable: boolean;
    tokensUsed?: number;
    /** Every paid answer this post needed, by model. */
    usageByModel: ModelUsage[];
  };
}
// =============================================================================
// Brand Profile Loader
// =============================================================================

/**
 * Load a client's brand profile from the database.
 * Returns null if no profile exists — the UI should prompt them to set one up.
 */
async function loadClientBrand(orgId: string): Promise<ClientBrand | null> {
  try {
    const profile = await prisma.brandDNA.findUnique({
      where: { organizationId: orgId },
    });

    if (!profile) return null;

    // Parse JSON fields with safe defaults
    const brandVoice = (profile.brandVoice as Record<string, unknown>) ?? {};
    const persona = (profile.persona as Record<string, unknown>) ?? {};

    return {
      orgId,
      businessName: profile.businessName,
      vertical: profile.vertical,
      industry: profile.industry,
      primaryColour: profile.primaryColour,
      secondaryColour: profile.secondaryColour,
      neutralColour: profile.neutralColour,
      logoUrl: profile.logoUrl ?? null,
      brandVoice: {
        formality: (brandVoice.formality as number) ?? 3,
        boldness: (brandVoice.boldness as number) ?? 3,
        tone: (brandVoice.tone as string) ?? 'professional',
        samplePhrases: (brandVoice.samplePhrases as string[]) ?? [],
      },
      persona: {
        ageRange: (persona.ageRange as string) ?? '',
        values: (persona.values as string[]) ?? [],
        painPoints: (persona.painPoints as string[]) ?? [],
        description: (persona.description as string) ?? '',
      },
    };
  } catch (err) {
    logger.error('[BrandedContent] Failed to load brand profile', {
      orgId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
// =============================================================================
// Credential Resolution — Client's Vault keys FIRST, Synthex fallback LAST
// =============================================================================

export const PROVIDER_PRIORITY: Array<{
  slug: string;
  provider: GovernorProvider;
  /** OpenRouter only: every other key uses its own vendor's preset. */
  defaultModel?: string;
}> = [
  {
    slug: 'openrouter-api-key',
    provider: 'openrouter',
    defaultModel: 'anthropic/claude-sonnet-4-6',
  },
  {
    slug: 'anthropic-api-key',
    provider: 'anthropic',
  },
  {
    slug: 'openai-api-key',
    provider: 'openai',
  },
  {
    slug: 'google-api-key',
    provider: 'google',
  },
];

/**
 * Decide who pays, once: the client's Vault key, else the key the caller
 * already holds, else the platform's own account.
 */
async function resolvePayer(
  request: BrandedContentRequest,
  actor: VaultActor
): Promise<ResolvedPayer> {
  for (const { slug, provider, defaultModel } of PROVIDER_PRIORITY) {
    const apiKey = await VaultService.getSecret(request.orgId, slug, actor);
    if (apiKey) {
      return {
        source: 'client_vault',
        provider,
        key: { apiKey, provider },
        model: defaultModel,
      };
    }
  }
  const own =
    request.credential ??
    (await getUserAICredentials(request.userId, request.orgId));
  if (own?.apiKey) {
    return {
      source: 'user_key',
      provider: generationProvider(own),
      key: own,
    };
  }
  if (hasPlatformAIKey()) {
    logger.warn('[BrandedContent] Using Synthex platform provider for org', {
      orgId: request.orgId,
    });
    return { source: 'synthex_fallback', provider: generationProvider() };
  }

  throw new Error(
    'No AI credentials available. Connect your API key in Settings > Vault to generate content.'
  );
}
// =============================================================================
// Brand-Aware Prompt Builder
// =============================================================================

/**
 * Build a system prompt that encodes the client's brand identity.
 * This is the secret sauce — no generic "you are a social media expert".
 * Every instruction is derived from the client's actual brand profile.
 */
function buildBrandSystemPrompt(brand: ClientBrand, platform: string): string {
  const formalityLabel = [
    'very casual',
    'casual',
    'balanced',
    'professional',
    'very formal',
  ][Math.min(brand.brandVoice.formality - 1, 4)];
  const boldnessLabel = [
    'subtle',
    'measured',
    'confident',
    'bold',
    'provocative',
  ][Math.min(brand.brandVoice.boldness - 1, 4)];

  let prompt = `You are the voice of ${brand.businessName}`;
  prompt += brand.industry ? `, a ${brand.industry} business` : '';
  prompt +=
    brand.vertical !== 'other' ? ` in the ${brand.vertical} vertical` : '';
  prompt += '.\n\n';

  prompt += `BRAND VOICE RULES:\n`;
  prompt += `- Formality: ${formalityLabel} (${brand.brandVoice.formality}/5)\n`;
  prompt += `- Boldness: ${boldnessLabel} (${brand.brandVoice.boldness}/5)\n`;
  prompt += `- Tone: ${brand.brandVoice.tone}\n`;
  if (brand.brandVoice.samplePhrases.length > 0) {
    prompt += `- Example phrases this brand would use:\n`;
    for (const phrase of brand.brandVoice.samplePhrases.slice(0, 5)) {
      prompt += `  "${phrase}"\n`;
    }
  }

  if (brand.persona.description) {
    prompt += `\nTARGET AUDIENCE:\n`;
    prompt += `- Description: ${brand.persona.description}\n`;
    if (brand.persona.ageRange)
      prompt += `- Age range: ${brand.persona.ageRange}\n`;
    if (brand.persona.values.length > 0) {
      prompt += `- Values: ${brand.persona.values.join(', ')}\n`;
    }
    if (brand.persona.painPoints.length > 0) {
      prompt += `- Pain points to address: ${brand.persona.painPoints.join(', ')}\n`;
    }
  }

  prompt += `\nPLATFORM: ${platform}\n`;
  prompt += `CRITICAL: Write as ${brand.businessName}. Never use generic marketing language. `;
  prompt += `Every word should sound like it came from this specific brand, not a template.\n`;
  prompt += `Write a social caption people would actually post. No Markdown, no **headings**, no article sections.\n`;

  return withSocialPostVoice(withAntiSlop(prompt));
}
// =============================================================================
// AI Call
//
// Every key goes to the vendor that issued it, on a model that vendor offers.
// A key is never sent to another company.
// =============================================================================

async function callAI(
  client: AIProvider,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number = 600
): Promise<string> {
  const response = await client.complete({
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    max_tokens: maxTokens,
    temperature: 0.75,
    top_p: 0.9,
  });
  const content = response.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error(
      'AI returned empty content. Try a different prompt or model.'
    );
  }
  return content;
}
// =============================================================================
// Main Service — The public API
// =============================================================================

export const ClientBrandedContentService = {
  /**
   * Generate branded content using the client's own API keys and brand profile.
   * This is the ONLY content generation path that should be used for paying clients.
   */
  async generate(
    request: BrandedContentRequest
  ): Promise<BrandedContentResult> {
    const actor: VaultActor = {
      id: request.userId,
      type: 'user',
    };

    // 1. Load client's brand profile
    const brand = await loadClientBrand(request.orgId);

    // 2. Decide who pays (client Vault, caller's key, platform)
    const payer = await resolvePayer(request, actor);

    // 3. Build brand-aware system prompt
    const systemPrompt = brand
      ? buildBrandSystemPrompt(brand, request.platform)
      : `You are a professional social media content creator for the ${request.platform} platform. Write engaging, original content.`;

    // 4. Build the user prompt
    let userPrompt = request.prompt;
    if (request.contentType) {
      userPrompt = `Create a ${request.contentType} for ${request.platform}: ${request.prompt}`;
    }
    if (request.tone) {
      userPrompt += `\nTone: ${request.tone}`;
    }
    if (request.targetLength) {
      const lengthGuide = {
        short: '1-2 sentences',
        medium: '3-5 sentences',
        long: '6-10 sentences',
      };
      userPrompt += `\nLength: ${lengthGuide[request.targetLength]}`;
    }
    if (request.includeHashtags) {
      userPrompt += `\nInclude relevant hashtags (platform-appropriate count).`;
    }
    if (request.includeEmojis) {
      userPrompt += `\nUse emojis sparingly where they add personality.`;
    }
    if (request.customInstructions) {
      userPrompt += `\nAdditional instructions: ${request.customInstructions}`;
    }

    // 5. Generate primary content.
    const meter = request.meter ?? new UsageMeter();
    const client = meter.watch(
      payer.key
        ? getAIProvider({
            apiKey: payer.key.apiKey,
            provider: payer.provider,
          })
        : getAIProvider()
    );
    const model = payer.model ?? client.models.balanced;
    const primary = await callAI(client, model, systemPrompt, userPrompt);

    // 6. Generate variations (only if client has their own key — don't burn Synthex quota)
    const variations: string[] = [];
    if (payer.key) {
      const varPrompt = `Create 2 alternative versions of this content with different angles. Keep the same brand voice. Return each separated by ---\n\nOriginal: ${primary}`;
      try {
        const varResult = await callAI(
          client,
          model,
          systemPrompt,
          varPrompt,
          800
        );
        const parts = varResult
          .split('---')
          .map(s => s.trim())
          .filter(Boolean);
        variations.push(...parts.slice(0, 3));
      } catch {
        // Variations are optional — don't fail the whole request
        logger.warn('[BrandedContent] Variation generation failed', {
          orgId: request.orgId,
        });
      }
    }
    const usageByModel = meter.byModel();
    const usage = totalUsage(usageByModel);
    return {
      content: sanitizeSocialPost(primary),
      variations: variations.map(sanitizeSocialPost),
      brandApplied: !!brand,
      credentialSource: payer.source,
      model,
      metadata: {
        platform: request.platform,
        brandVoiceApplied: !!brand?.brandVoice.tone,
        personaApplied: !!brand?.persona.description,
        colourPaletteAvailable: !!brand?.primaryColour,
        tokensUsed: usage.inputTokens + usage.outputTokens,
        usageByModel,
      },
    };
  },

  /**
   * Check if a client has their own API credentials configured.
   * Used by the UI to show "upgrade" prompts or free-tier badges.
   */
  async hasClientCredentials(orgId: string): Promise<boolean> {
    for (const { slug } of PROVIDER_PRIORITY) {
      const meta = await VaultService.getSecretMetadata(orgId, slug);
      if (meta?.isActive) return true;
    }
    return false;
  },

  /**
   * Load a client's brand profile for UI theming.
   * Exported so the DynamicDesignTokenProvider can use it.
   */
  loadBrand: loadClientBrand,
};
