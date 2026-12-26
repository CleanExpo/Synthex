/**
 * Advanced AI Content Generation System
 * Integrates with OpenRouter for multi-model content creation
 * Supports persona-based content generation for brand consistency
 */

import { getAIProvider } from '@/lib/ai/providers';
import {
  UsageMeter,
  totalUsage,
  usageCostUsd,
  type ModelUsage,
} from '@/lib/ai/usage-meter';
import type { AIProvider } from '@/lib/ai/providers';
import { withAntiSlop } from '@/lib/ai/prompts/anti-slop-directive';
import { withSocialPostVoice } from '@/lib/ai/prompts/social-post-voice';
import { sanitizeSocialPost } from '@/lib/ai/sanitize-social-post';
import { buildLayeredPrompt } from '@/lib/ai/prompt-layer-builder';
import { assertPromptCleanForOrg } from '@/lib/marketing-calendar/prompt-guard';
import {
  requireGenerationContext,
  recordGenerationCost,
  isSystemOrganization,
  type GenerationContext,
} from '@/lib/ai/generation-context';
import { logger } from '@/lib/logger';
import prisma from '@/lib/prisma';
import { buildContextForGeneration } from '@/lib/obsidian/client-knowledge-base';
import { THINKING_EFFORTS } from '@/lib/ai/constants';
import {
  injectLayoutSignals,
  type AuthorBlockProps,
} from '@/lib/content/layout-renderer';

/** Optional user-supplied API credentials that override the platform key. */
export interface UserProviderCredentials {
  apiKey: string;
  provider: string;
}

/**
 * Per-call options for generateContent (P5 / M10).
 *
 * costLedger 'caller': the caller receipts the generation itself (the AI
 * Governor's receipt), so the generator must not write its own
 * pipeline_cost_ledger row for the same provider calls — one row per call.
 */
export interface GenerateContentOptions {
  /** The caller's meter, when this is one part of a larger governed call. */
  meter?: UsageMeter;
  costLedger?: 'self' | 'caller';
}

/** Provider-reported token usage, summed over every call one generation made. */

// Business context used to personalise the AI system prompt
interface OrgContext {
  businessName: string;
  industry: string | null;
  location: string | null;
  brandVoice: string | null;
}

// Persona type from database
interface PersonaData {
  id: string;
  name: string;
  description: string | null;
  tone: string;
  style: string;
  vocabulary: string;
  emotion: string;
  trainingSourcesCount: number;
  accuracy: number;
}

export interface ContentRequest {
  type: 'post' | 'caption' | 'thread' | 'story' | 'reel' | 'article';
  platform:
    | 'twitter'
    | 'instagram'
    | 'linkedin'
    | 'tiktok'
    | 'facebook'
    | 'youtube';
  topic?: string;
  tone?:
    | 'professional'
    | 'casual'
    | 'humorous'
    | 'inspirational'
    | 'educational'
    | 'friendly'
    | 'authoritative';
  keywords?: string[];
  targetAudience?: string;
  length?: 'short' | 'medium' | 'long';
  includeEmojis?: boolean;
  includeHashtags?: boolean;
  includeCTA?: boolean;
  // Persona integration
  personaId?: string; // Use trained persona for voice/style
  /** Organisation ID — enables Obsidian context injection when set. */
  orgId?: string;
  /** Enable extended thinking (Anthropic direct only). Defaults to false. */
  thinkingEnabled?: boolean;
  /** SEO content type — drives structure-aware article prompts (SYN-472). */
  seoContentType?:
    | 'blog_local_authority'
    | 'how_to'
    | 'listicle'
    | 'news_item'
    | 'comparison'
    | 'case_study';
  /** AEO/GEO mode — drives answer-engine and local-search optimisations (SYN-483). */
  contentMode?: 'standard' | 'aeo' | 'geo';
}

export interface GeneratedContent {
  id: string;
  content: string;
  platform: string;
  variations: ContentVariation[];
  hashtags: string[];
  emojis: string[];
  hooks: string[];
  cta?: string;
  /**
   * @deprecated Legacy alias of {@link heuristicEngagement} — this is a
   * rule-based heuristic (punctuation/emoji rules × platform base rate),
   * NOT a prediction. Kept populated for backward compatibility (SYN-MCP-003).
   */
  estimatedEngagement: number;
  /**
   * @deprecated Legacy alias of {@link heuristicViralScore} — this is a
   * rule-based heuristic, NOT a prediction. Kept populated for backward
   * compatibility (SYN-MCP-003).
   */
  viralScore: number;
  /** Honest name: rule-based heuristic score (0–100), not a prediction. */
  heuristicViralScore: number;
  /** Honest name: rule-based heuristic engagement rate, not a prediction. */
  heuristicEngagement: number;
  /** Structured layout data injected for SEO article types (SYN-478). */
  layoutData?: Record<string, unknown>;
  metadata: {
    generatedAt: Date;
    model: string;
    tokens: number;
    processingTime: number;
    /** Provider-reported usage summed over the generation's calls. */
    usage?: { inputTokens: number; outputTokens: number };
    /** The same usage split by the model that spent it. */
    usageByModel?: ModelUsage[];
  };
}

export interface ContentVariation {
  id: string;
  content: string;
  style: string;
  score: number;
}

/** Max simultaneous LLM calls for batch generation (SYN-MCP-002). */
const BATCH_CONCURRENCY_LIMIT = 3;

/**
 * Map over `items` with at most `limit` promises in flight at once.
 * Inline pool (p-limit is not a dependency of this repo). Results are
 * returned in input order regardless of completion order.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (nextIndex < items.length) {
        const i = nextIndex++;
        results[i] = await fn(items[i], i);
      }
    }
  );
  await Promise.all(workers);
  return results;
}

export class AIContentGenerator {
  private get client(): AIProvider {
    return getAIProvider();
  }

  constructor() {
    // Provider availability is checked lazily when first used
  }

  /**
   * Generate AI content based on request parameters.
   *
   * @param request - Content generation parameters
   * @param ctx - Mandatory GenerationContext (SYN-MCP-003) — server-built
   *   actor/tenant context. Internal callers use systemGenerationContext().
   * @param userCredentials - Optional user-supplied API key; when provided it
   *   overrides the platform-level key for this request only.
   * @param options - See GenerateContentOptions (Governor-wrapped callers).
   */
  async generateContent(
    request: ContentRequest,
    ctx: GenerationContext,
    userCredentials?: UserProviderCredentials,
    options: GenerateContentOptions = {}
  ): Promise<GeneratedContent> {
    requireGenerationContext(ctx, 'AIContentGenerator.generateContent');
    // Context is authoritative for the tenant: when the request carries no
    // orgId, adopt the context's real organisation so brand context engages
    // (system sentinel excluded — it is not a tenant).
    if (!request.orgId && !isSystemOrganization(ctx.organizationId)) {
      request.orgId = ctx.organizationId;
    }
    const startTime = Date.now();

    // Fetch persona data if personaId provided
    let persona: PersonaData | null = null;
    if (request.personaId) {
      try {
        persona = await prisma.persona.findUnique({
          where: { id: request.personaId },
          select: {
            id: true,
            name: true,
            description: true,
            tone: true,
            style: true,
            vocabulary: true,
            emotion: true,
            trainingSourcesCount: true,
            accuracy: true,
          },
        });
        if (persona) {
          logger.info('Generating content with persona', {
            personaId: persona.id,
            personaName: persona.name,
          });
        }
      } catch (error) {
        logger.warn('Failed to fetch persona, proceeding without', {
          personaId: request.personaId,
          error,
        });
      }
    }

    // Auto-classify seoContentType for articles when not explicitly provided (SYN-479)
    if (
      request.type === 'article' &&
      !request.seoContentType &&
      request.topic
    ) {
      request.seoContentType = inferSeoContentType(request.topic);
    }

    // Auto-select contentMode for articles when not explicitly provided (SYN-483)
    if (request.type === 'article' && !request.contentMode) {
      request.contentMode = 'aeo'; // default: optimise for AI Overviews
    }

    // Auto-pick topic from GSC suggestions when no topic supplied (SYN-472)
    if (!request.topic && request.orgId) {
      try {
        const suggestion = await prisma.contentTopicSuggestion.findFirst({
          where: { organizationId: request.orgId, usedAt: null },
          orderBy: { opportunityScore: 'desc' },
        });
        if (suggestion) {
          request.topic = suggestion.keyword;
          await prisma.contentTopicSuggestion.update({
            where: { id: suggestion.id },
            data: { usedAt: new Date() },
          });
        }
      } catch {
        // Non-fatal — proceed without suggestion
      }
    }

    // Build org context for business-aware system prompt (SYN-472)
    const orgContext = request.orgId
      ? await this.buildOrgContext(request.orgId)
      : null;

    // Build Obsidian context for this client (no-op when disabled or orgId absent)
    const obsidianContext = request.orgId
      ? await buildContextForGeneration(request.orgId)
      : '';

    // Build the prompt based on request and persona, enriched with research insights
    const researchContext = await this.fetchResearchContext(
      request.platform,
      request.orgId ?? undefined
    );
    const prompt =
      (obsidianContext ? `${obsidianContext}\n\n---\n\n` : '') +
      this.buildPrompt(request, persona) +
      researchContext;

    // Resolve which AI provider to use for this request.
    // User credentials take priority over the platform singleton.
    const chosenClient: AIProvider = userCredentials
      ? getAIProvider({
          apiKey: userCredentials.apiKey,
          provider: userCredentials.provider as
            | 'openai'
            | 'openrouter'
            | 'anthropic'
            | 'google',
        })
      : this.client;

    // Counts every paid answer, including any the caller's meter already holds.
    const meter = options.meter ?? new UsageMeter();
    const aiClient = meter.watch(chosenClient);

    // The model name comes from the client that is called. One vendor's model
    // name means nothing to another vendor.
    const model = this.selectModel(request, aiClient.models);

    // Determine thinking effort (Anthropic direct only; ignored on other providers)
    const thinkingEffort = request.thinkingEnabled
      ? model.includes('opus')
        ? THINKING_EFFORTS.max
        : THINKING_EFFORTS.medium
      : undefined;

    try {
      // Generate main content
      let mainContent = await this.callAI(
        prompt,
        model,
        aiClient,
        thinkingEffort,
        orgContext,
        request.orgId ?? null,
        request.type
      );

      // Inject E-E-A-T layout signals for SEO articles (SYN-478)
      let layoutData: Record<string, unknown> | undefined;
      if (
        request.type === 'article' &&
        request.seoContentType &&
        request.orgId
      ) {
        const authorData = await this.buildAuthorData(request.orgId);
        if (authorData) {
          mainContent = injectLayoutSignals(
            mainContent,
            authorData.orgData,
            authorData.author,
            request.seoContentType,
            request.contentMode
          );
          layoutData = {
            seoContentType: request.seoContentType,
            contentMode: request.contentMode ?? 'standard',
            authorName: authorData.author.name,
            suburb: authorData.orgData.suburb,
          };
        }
      }

      // Generate variations for A/B testing. orgContext is threaded so the
      // variations path builds the SAME layered brand prompt as the main
      // call (defect D: variations previously called callAI with org and
      // taskType undefined, silently degrading to the generic prompt).
      const variations = await this.generateVariations(
        mainContent,
        request,
        aiClient,
        orgContext
      );

      // Extract hashtags and emojis
      const hashtags = this.extractHashtags(mainContent);
      const emojis = this.extractEmojis(mainContent);

      // Generate hooks for better engagement
      const hooks = await this.generateHooks(request);

      // Calculate heuristic viral potential (rule-based, NOT a prediction)
      const heuristicViralScore = this.calculateHeuristicViralScore(
        mainContent,
        request
      );

      // Heuristic engagement rate (rule-based, NOT a prediction)
      const heuristicEngagement = this.estimateHeuristicEngagement(
        mainContent,
        request
      );

      const processingTime = Date.now() - startTime;
      const estimatedTokens = Math.round(mainContent.split(' ').length * 1.3);

      // Measured when the provider reported it; a word count only when not.
      const reported = meter.byModel();
      const reportedTotal = totalUsage(reported);
      const measured =
        reportedTotal.inputTokens + reportedTotal.outputTokens > 0;
      const usageByModel: ModelUsage[] = measured
        ? reported
        : [
            {
              provider: reported[0]?.provider,
              modelId: model,
              inputTokens: Math.round(estimatedTokens * 0.4),
              outputTokens: Math.round(estimatedTokens * 0.6),
            },
          ];
      const usage = totalUsage(usageByModel);

      // Instrument model metrics (SYN-486) — fire-and-forget
      for (const part of usageByModel) {
        recordModelMetric({
          ...part,
          contentType: request.type,
          latencyMs: processingTime,
        }).catch(() => {});
      }

      // Org-attributed cost ledger row (SYN-MCP-003) — fire-and-forget,
      // never blocks or fails the generation. Skipped when the caller's
      // Governor receipt is this generation's ledger row.
      if (options.costLedger !== 'caller') {
        recordGenerationCost(ctx, {
          pipelineName: 'content-generation',
          model,
          ...usage,
          costUsd: usageCostUsd(usageByModel),
          provider: usageByModel[0]?.provider,
        }).catch(() => {});
      }

      const posted =
        request.type === 'post' ? sanitizeSocialPost(mainContent) : mainContent;

      return {
        id: `content-${Date.now()}`,
        content: posted,
        platform: request.platform,
        variations,
        hashtags,
        emojis,
        hooks,
        cta: request.includeCTA ? this.generateCTA(request) : undefined,
        // Deprecation shims: legacy fields stay populated with the same
        // heuristic values so existing consumers are untouched (SYN-MCP-003).
        estimatedEngagement: heuristicEngagement,
        viralScore: heuristicViralScore,
        heuristicViralScore,
        heuristicEngagement,
        ...(layoutData ? { layoutData } : {}),
        metadata: {
          generatedAt: new Date(),
          model,
          tokens: usage.inputTokens + usage.outputTokens,
          processingTime,
          usage: reportedTotal,
          usageByModel: reported,
        },
      };
    } catch (error) {
      logger.error('Content generation pipeline failed', { error });
      throw new Error('Failed to generate content');
    }
  }

  /**
   * Fetch recent high-confidence trend insights for a platform.
   * Returns a formatted string to append to the generation prompt,
   * or an empty string if no insights are available.
   */
  private async fetchResearchContext(
    platform: string,
    orgId?: string | null
  ): Promise<string> {
    try {
      const now = new Date();
      const insights = await prisma.trendInsight.findMany({
        where: {
          platform,
          confidence: { gte: 0.7 },
          OR: [{ validUntil: null }, { validUntil: { gte: now } }],
          AND: [
            {
              OR: [
                { organizationId: null },
                ...(orgId ? [{ organizationId: orgId }] : []),
              ],
            },
          ],
        },
        orderBy: { confidence: 'desc' },
        take: 5,
      });

      if (insights.length === 0) return '';

      const bullets = insights
        .map(i => `• [${i.category}] ${i.insight}`)
        .join('\n');

      return `\n\nCurrent trending patterns for ${platform}:\n${bullets}`;
    } catch {
      // Non-fatal — proceed without research context
      return '';
    }
  }

  /**
   * Build prompt for AI based on request and optional persona
   */
  private buildPrompt(
    request: ContentRequest,
    persona?: PersonaData | null
  ): string {
    const platformGuides = {
      twitter: 'concise, engaging, max 280 characters, thread-friendly',
      instagram: 'visual storytelling, engaging captions, lifestyle-focused',
      linkedin: 'professional, insightful, value-driven, thought leadership',
      tiktok: 'trendy, youth-oriented, entertaining, short-form',
      facebook: 'community-focused, shareable, conversational',
      youtube: 'detailed, SEO-optimized, engaging hooks',
    };

    const toneGuides = {
      professional: 'formal, authoritative, data-driven',
      casual: 'friendly, conversational, relatable',
      humorous: 'witty, entertaining, light-hearted',
      inspirational: 'motivating, uplifting, empowering',
      educational: 'informative, clear, structured',
    };

    // Build persona instructions if available
    let personaInstructions = '';
    if (persona) {
      const vocabularyGuides: Record<string, string> = {
        simple:
          'Use simple, everyday language. Short sentences. Easy to understand.',
        standard:
          'Use standard vocabulary. Mix of simple and moderate complexity.',
        technical:
          'Use industry-specific terminology. Technical but accessible.',
        sophisticated:
          'Use sophisticated vocabulary. Eloquent and refined language.',
      };

      const emotionGuides: Record<string, string> = {
        neutral: 'Maintain a balanced, objective emotional tone.',
        friendly: 'Be warm, approachable, and personable.',
        confident: 'Project authority and self-assurance.',
        inspiring: 'Be uplifting and motivational.',
      };

      personaInstructions = `
## PERSONA VOICE PROFILE: "${persona.name}"
${persona.description ? `Brand Description: ${persona.description}` : ''}

Voice Characteristics (MUST FOLLOW):
- Primary Tone: ${persona.tone}
- Writing Style: ${persona.style}
- Vocabulary Level: ${vocabularyGuides[persona.vocabulary] || persona.vocabulary}
- Emotional Register: ${emotionGuides[persona.emotion] || persona.emotion}

IMPORTANT: Match this persona's unique voice exactly. The content should sound like it came from this specific brand/person, not generic AI.
`;
    }

    // Determine effective tone (persona overrides request if available)
    const effectiveTone = persona?.tone || request.tone;

    // Build SEO content type structure directive (SYN-475)
    const seoStructure = buildSeoContentTypeDirective(request.seoContentType);
    // Build AEO/GEO content mode directive (SYN-483)
    const modeDirective = buildContentModeDirective(request.contentMode);

    return `
${personaInstructions}
Generate a ${request.type} for ${request.platform}.

Platform Style: ${platformGuides[request.platform]}
Tone: ${effectiveTone ? toneGuides[effectiveTone as keyof typeof toneGuides] || effectiveTone : 'balanced'}
Topic: ${request.topic || 'trending content'}
Target Audience: ${request.targetAudience || 'general audience'}
Length: ${request.length || 'medium'}

Requirements:
- ${request.includeEmojis ? 'Include relevant emojis' : 'Minimal or no emojis'}
- ${request.includeHashtags ? 'Include 5-10 relevant hashtags' : 'No hashtags'}
- ${request.includeCTA ? 'Include a clear call-to-action' : 'No explicit CTA'}
- Write a real social caption, not an article or heading outline
- No Markdown, no **bold titles**, no # headings
- Optimize for viral potential
- Make it highly engaging
${request.keywords?.length ? `- Include keywords: ${request.keywords.join(', ')}` : ''}
${persona ? '- CRITICAL: Match the persona voice profile exactly' : ''}
${seoStructure}
${modeDirective}

Generate content that will maximize engagement and shares.
    `.trim();
  }

  /**
   * Fetch business context for system prompt personalisation (SYN-472).
   */
  private async buildOrgContext(orgId: string): Promise<OrgContext | null> {
    try {
      const org = await prisma.organization.findUnique({
        where: { id: orgId },
        select: { name: true, industry: true, aiGeneratedData: true },
      });
      if (!org) return null;

      const aiData = org.aiGeneratedData as Record<string, unknown> | null;
      const location =
        (aiData?.suburb as string) ??
        (aiData?.city as string) ??
        (aiData?.location as string) ??
        null;
      const brandVoice =
        (aiData?.brandVoice as string) ?? (aiData?.tone as string) ?? null;

      return {
        businessName: org.name,
        industry: org.industry,
        location,
        brandVoice,
      };
    } catch {
      return null;
    }
  }

  /**
   * Fetch author and org data for E-E-A-T layout injection (SYN-478).
   * Returns null when the org has insufficient data (no GBP, no users).
   */
  private async buildAuthorData(orgId: string): Promise<{
    orgData: {
      name: string;
      suburb: string;
      phone?: string;
      primaryColor?: string | null;
    };
    author: AuthorBlockProps;
  } | null> {
    try {
      const [org, gbpLocation, owner] = await Promise.all([
        prisma.organization.findUnique({
          where: { id: orgId },
          select: { name: true, aiGeneratedData: true, primaryColor: true },
        }),
        prisma.gBPLocation.findFirst({
          where: { organizationId: orgId, isPrimary: true },
          select: { phone: true, newReviewUri: true },
        }),
        prisma.user.findFirst({
          where: { organizationId: orgId },
          select: { name: true },
          orderBy: { createdAt: 'asc' },
        }),
      ]);

      if (!org) return null;

      const aiData = org.aiGeneratedData as Record<string, unknown> | null;
      const suburb =
        (aiData?.suburb as string) ??
        (aiData?.city as string) ??
        (aiData?.location as string) ??
        '';

      const phone =
        gbpLocation?.phone ??
        (aiData?.phone as string | undefined) ??
        undefined;

      return {
        orgData: {
          name: org.name,
          suburb,
          phone,
          primaryColor: org.primaryColor,
        },
        author: {
          name: owner?.name ?? org.name,
          credential: (aiData?.industry as string) ?? 'Business Owner',
          experienceYears: 0,
          gbpLink: gbpLocation?.newReviewUri ?? undefined,
        },
      };
    } catch {
      return null;
    }
  }

  /**
   * Call the AI provider with the given prompt.
   *
   * @param prompt - Fully-built prompt string
   * @param model - Model identifier to use
   * @param client - Resolved AIProvider instance (platform or user key)
   * @param thinking - Adaptive thinking effort level (undefined = disabled; Anthropic only)
   * @param orgContext - Optional org context for business-aware system prompt
   * @param orgId - Optional org id; when set, the 3-layer prompt system (SYN-515)
   *   is consulted first (Core + Client). Absent/opted-out orgs keep the legacy
   *   orgContext prompt below unchanged.
   * @param taskType - Task-layer passthrough for the 3-layer builder.
   */
  private async callAI(
    prompt: string,
    model: string,
    client: AIProvider,
    thinking?: 'low' | 'medium' | 'high' | 'max',
    orgContext?: OrgContext | null,
    orgId?: string | null,
    taskType?: string
  ): Promise<string> {
    // 3-layer prompt system (SYN-515): prefer the layered Core+Client prompt when
    // the org has opted in (BrandOperatingSystem / ClientProfile). When it yields
    // nothing, fall back to the exact legacy strings below.
    let rawSystemPrompt: string | null = null;
    if (orgId) {
      const layered = await buildLayeredPrompt(orgId, taskType ?? 'content');
      rawSystemPrompt = layered.systemPrompt;
    }
    if (!rawSystemPrompt) {
      rawSystemPrompt = orgContext
        ? `You are a content expert for ${orgContext.businessName}${orgContext.industry ? `, a ${orgContext.industry} business` : ''}${orgContext.location ? ` in ${orgContext.location}` : ''}. ${orgContext.brandVoice ?? 'Generate unique, creative content optimized for maximum engagement.'}`
        : 'You are a viral content expert specializing in creating highly engaging social media content. Generate unique, creative content optimized for maximum engagement.';
    }
    const systemPrompt = withAntiSlop(
      taskType === 'post'
        ? withSocialPostVoice(rawSystemPrompt)
        : rawSystemPrompt
    );

    // A portfolio brand's prompt never names words that brand never uses,
    // whichever stored field fed it. Outside the try so the refusal is not
    // rewrapped as a provider outage.
    if (orgId)
      await assertPromptCleanForOrg(prisma, orgId, [rawSystemPrompt, prompt]);

    try {
      const response = await client.complete({
        model,
        messages: [
          {
            role: 'system',
            content: systemPrompt,
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        temperature: 0.8,
        max_tokens: prompt.includes('article') ? 3000 : 1000,
        ...(thinking
          ? { thinking, thinkingDisplay: 'omitted' as const, cache: true }
          : {}),
      });

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('No content generated');
      }

      return content;
    } catch (error) {
      logger.error('AI content generation failed', { error });
      throw new Error(
        'Content generation failed. AI service is temporarily unavailable. Please try again.'
      );
    }
  }

  /**
   * Generate content variations for A/B testing.
   *
   * SYN-MCP-003 (defect D): orgContext, orgId and taskType are threaded into
   * callAI so the variations path builds the SAME layered brand prompt
   * (buildLayeredPrompt) as the main generation — previously they were
   * undefined here, silently degrading every variation to the generic
   * "viral content expert" prompt.
   */
  private async generateVariations(
    originalContent: string,
    request: ContentRequest,
    aiClient: AIProvider,
    orgContext?: OrgContext | null
  ): Promise<ContentVariation[]> {
    const variations: ContentVariation[] = [];

    // Style variations
    const styles = [
      'more casual',
      'more formal',
      'with urgency',
      'question-based',
    ];

    for (const style of styles.slice(0, 2)) {
      // Generate 2 variations
      const variationPrompt = `
Rewrite this content to be ${style}:
"${originalContent}"

Keep the same message but change the style and tone.
      `;

      try {
        const variation = await this.callAI(
          variationPrompt,
          aiClient.models.fast,
          aiClient,
          undefined,
          orgContext ?? null,
          request.orgId ?? null,
          request.type
        );
        variations.push({
          id: `var-${crypto.randomUUID()}`,
          content:
            request.type === 'post' ? sanitizeSocialPost(variation) : variation,
          style,
          score: 0, // Score should be calculated from actual engagement data, not randomized
        });
      } catch (error) {
        // Use simple transformation as fallback
        variations.push({
          id: `var-${crypto.randomUUID()}`,
          content: this.transformStyle(originalContent, style),
          style,
          score: 0,
        });
      }
    }

    return variations;
  }

  /**
   * Transform content style (fallback)
   */
  private transformStyle(content: string, style: string): string {
    switch (style) {
      case 'more casual':
        return content
          .replace(/\./g, '!')
          .replace(/We are/g, "We're")
          .replace(/It is/g, "It's");
      case 'more formal':
        return content
          .replace(/!/g, '.')
          .replace(/We're/g, 'We are')
          .replace(/It's/g, 'It is');
      case 'with urgency':
        return `⚡ LIMITED TIME: ${content} Act NOW! ⏰`;
      case 'question-based':
        return `Did you know? ${content} What do you think?`;
      default:
        return content;
    }
  }

  /**
   * Generate engaging hooks
   */
  private async generateHooks(request: ContentRequest): Promise<string[]> {
    const hooks = {
      twitter: [
        "Here's what nobody tells you about...",
        'Unpopular opinion:',
        'BREAKING:',
        'Thread 🧵:',
        'Hot take:',
      ],
      instagram: [
        'Stop scrolling!',
        "You won't believe...",
        'POV:',
        'This changed everything:',
        "Save this before it's gone!",
      ],
      linkedin: [
        'After 10 years, I learned...',
        'The truth about...',
        'Why successful people...',
        '3 lessons from...',
        'The future of...',
      ],
      tiktok: [
        'Wait for it...',
        'Part 1:',
        "You've been doing it wrong!",
        'Life hack alert!',
        'This is insane!',
      ],
      facebook: [
        'This is important:',
        'Please share:',
        'Everyone should know:',
        "I can't believe...",
        'Amazing story:',
      ],
      youtube: [
        "You Won't Believe...",
        'The Truth About...',
        'How to Actually...',
        "Why Everyone's Wrong About...",
        'The Secret to...',
      ],
    };

    return hooks[request.platform] || hooks.twitter;
  }

  /**
   * Extract hashtags from content
   */
  private extractHashtags(content: string): string[] {
    const hashtags = content.match(/#\w+/g) || [];
    return hashtags.map(tag => tag.toLowerCase());
  }

  /**
   * Extract emojis from content
   */
  private extractEmojis(content: string): string[] {
    const emojiRegex =
      /[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]/gu;
    return content.match(emojiRegex) || [];
  }

  /**
   * Generate call-to-action
   */
  private generateCTA(request: ContentRequest): string {
    const ctas = {
      twitter: '💬 Reply with your thoughts!',
      instagram: '👆 Link in bio for more!',
      linkedin: 'Connect with me for insights',
      tiktok: 'Follow for Part 2!',
      facebook: 'Share if you agree!',
      youtube: 'Subscribe for more content!',
    };

    return ctas[request.platform] || 'Learn more →';
  }

  /**
   * Calculate heuristic viral potential score.
   * Rule-based (punctuation/emoji/hashtag checks × platform bonus) — an
   * honest heuristic, NOT an engagement prediction (SYN-MCP-003 rename).
   */
  private calculateHeuristicViralScore(
    content: string,
    request: ContentRequest
  ): number {
    let score = 50; // Base score

    // Check for viral elements
    if (content.includes('?')) score += 10; // Questions engage
    if (content.includes('!')) score += 5; // Excitement
    if (content.match(/\d+/)) score += 10; // Numbers/lists
    if (content.length < 280) score += 10; // Concise
    if (this.extractEmojis(content).length > 0) score += 5; // Visual appeal
    if (this.extractHashtags(content).length > 3) score += 10; // Discoverability

    // Platform-specific bonuses
    const platformBonus = {
      twitter: content.includes('Thread') ? 15 : 0,
      instagram: content.includes('Save') ? 15 : 0,
      linkedin: content.includes('insight') ? 15 : 0,
      tiktok: content.includes('Part') ? 15 : 0,
      facebook: content.includes('Share') ? 15 : 0,
      youtube: content.includes('Subscribe') ? 15 : 0,
    };

    score += platformBonus[request.platform] || 0;

    return Math.min(100, score);
  }

  /**
   * Heuristic engagement rate.
   * Platform base rate × heuristic viral factor — an honest heuristic,
   * NOT a prediction from real engagement data (SYN-MCP-003 rename).
   */
  private estimateHeuristicEngagement(
    content: string,
    request: ContentRequest
  ): number {
    const baseEngagement = {
      twitter: 2.5,
      instagram: 3.8,
      linkedin: 2.0,
      tiktok: 5.5,
      facebook: 1.8,
      youtube: 4.2,
    };

    let rate = baseEngagement[request.platform] || 2.0;

    // Adjust based on content quality
    const heuristicViralScore = this.calculateHeuristicViralScore(
      content,
      request
    );
    rate *= heuristicViralScore / 50; // Multiply by viral factor

    return Math.round(rate * 100) / 100;
  }

  /**
   * Select appropriate AI model
   */
  private selectModel(
    request: ContentRequest,
    models: AIProvider['models']
  ): string {
    if (request.type === 'article' || request.length === 'long') {
      return models.creative;
    }
    if (request.platform === 'twitter' || request.length === 'short') {
      return models.fast;
    }
    return models.balanced;
  }

  /**
   * Batch generate content.
   *
   * SYN-MCP-002: bounded concurrency (max 3 in flight) — this was previously
   * an unbounded Promise.all over LLM calls, a direct cost / provider
   * rate-limit exposure. Result ordering matches the input ordering.
   * SYN-MCP-003: every child inherits the caller's GenerationContext.
   */
  async batchGenerate(
    requests: ContentRequest[],
    ctx: GenerationContext,
    generate: (request: ContentRequest) => Promise<GeneratedContent> = r =>
      this.generateContent(r, ctx)
  ): Promise<GeneratedContent[]> {
    requireGenerationContext(ctx, 'AIContentGenerator.batchGenerate');
    return mapWithConcurrency(requests, BATCH_CONCURRENCY_LIMIT, generate);
  }

  /**
   * Generate content calendar.
   *
   * @param ctx Mandatory GenerationContext (SYN-MCP-003 — supersedes the
   *   SYN-MCP-002 organizationId param). Its organisation is threaded into
   *   each generateContent call (ContentRequest.orgId) so brand/org context
   *   engages exactly as on the single-generation path. Callers without an
   *   organisation use systemGenerationContext(), which preserves the
   *   previous no-org behaviour.
   */
  async generateContentCalendar(
    days: number,
    platforms: string[],
    postsPerDay: number,
    ctx: GenerationContext,
    generate: (request: ContentRequest) => Promise<GeneratedContent> = r =>
      this.generateContent(r, ctx)
  ): Promise<Map<string, GeneratedContent[]>> {
    requireGenerationContext(ctx, 'AIContentGenerator.generateContentCalendar');
    const organizationId = isSystemOrganization(ctx.organizationId)
      ? undefined
      : ctx.organizationId;
    const calendar = new Map<string, GeneratedContent[]>();

    for (let day = 0; day < days; day++) {
      const date = new Date();
      date.setDate(date.getDate() + day);
      const dateKey = date.toISOString().split('T')[0];

      const dayContent: GeneratedContent[] = [];

      for (const platform of platforms) {
        for (let post = 0; post < postsPerDay; post++) {
          const content = await generate({
            type: 'post',
            platform: platform as ContentRequest['platform'],
            tone: (
              [
                'professional',
                'casual',
                'inspirational',
              ] as ContentRequest['tone'][]
            )[post % 3],
            includeHashtags: true,
            includeEmojis: true,
            includeCTA: post === postsPerDay - 1, // CTA on last post
            orgId: organizationId,
          });

          dayContent.push(content);
        }
      }

      calendar.set(dateKey, dayContent);
    }

    return calendar;
  }
}

// Export singleton instance
export const aiContentGenerator = new AIContentGenerator();

// ============================================================================
// SEO CONTENT TYPE CLASSIFICATION (SYN-479)
// ============================================================================

/**
 * Infer the best-fit SeoContentType from a plain-language topic string.
 * Used when seoContentType is not explicitly provided by the caller.
 * Falls back to 'blog_local_authority' for local-business content.
 */
export function inferSeoContentType(
  topic: string
): ContentRequest['seoContentType'] {
  const t = topic.toLowerCase();
  if (/\bhow[\s-]to\b/.test(t)) return 'how_to';
  if (/\b(news|update|announcement|launch|release)\b/.test(t))
    return 'news_item';
  if (/\b(vs\.?|versus|compare|comparison)\b/.test(t)) return 'comparison';
  if (/\b(case[\s-]study|success story|results)\b/.test(t)) return 'case_study';
  if (
    /\b(\d+|best|top|worst|most)\b.{0,20}\b(tips?|ways?|things?|reasons?|ideas?)\b/.test(
      t
    )
  )
    return 'listicle';
  return 'blog_local_authority';
}

// ============================================================================
// SEO CONTENT TYPE PROMPTS (SYN-475)
// ============================================================================

/**
 * Returns a content structure directive for the given SEO content type.
 * Appended to the main buildPrompt output when seoContentType is set.
 */
function buildSeoContentTypeDirective(
  seoContentType: ContentRequest['seoContentType']
): string {
  if (!seoContentType) return '';

  switch (seoContentType) {
    case 'blog_local_authority':
      return `
CONTENT STRUCTURE — LOCAL AUTHORITY ARTICLE:
- H1: "[Service] in [Suburb] — [Year] Guide"
- Open with an author credential statement (who you are, how long in the trade)
- Include at least 2 H2s referencing the suburb or location
- Include a quote from the business owner's perspective
- CTA: "Call [Business Name] in [Suburb] on [phone]"`;

    case 'how_to':
      return `
CONTENT STRUCTURE — HOW-TO GUIDE:
- H1: "How to [Action] in [Suburb/State]"
- Numbered steps (minimum 5), each as H2
- Include an "Expert Tip" callout after step 2
- End with FAQ section (5 questions, formatted as Q: / A:)`;

    case 'listicle':
      return `
CONTENT STRUCTURE — LISTICLE:
- H1: "[Number] Best [Thing] in [Suburb/Area] ([Year])"
- Each item as a numbered H2
- Include the business as one of the items (not first)
- End with a comparison summary table (3 columns: Provider | Specialty | Contact)`;

    case 'news_item':
      return `
CONTENT STRUCTURE — NEWS ITEM:
- H1: Newsy headline with location and date
- Lead paragraph: who, what, when, where, why (inverted pyramid)
- Include 1 quote from a named source
- End with "About [Business Name]" boilerplate paragraph`;

    case 'comparison':
      return `
CONTENT STRUCTURE — COMPARISON:
- H1: "[Option A] vs [Option B]: Which is Right for You?"
- Summary table at the top (at least 5 comparison rows)
- H2 for each option with pros and cons
- Conclusion recommending based on use case`;

    case 'case_study':
      return `
CONTENT STRUCTURE — CASE STUDY:
- H1: "How [Business] Helped [Client Type] [Achieve Result]"
- Sections: The Challenge | Our Approach | The Results | Client Testimonial
- Include specific metrics (numbers, percentages, timeframes)
- End with CTA to book a consultation`;

    default:
      return '';
  }
}

// ============================================================================
// AEO / GEO CONTENT MODE DIRECTIVES (SYN-483)
// ============================================================================

/**
 * Returns an additional prompt directive for the given content mode.
 * AEO = Answer Engine Optimisation (Google AI Overviews, Perplexity, ChatGPT).
 * GEO = Generative Engine Optimisation for local search.
 */
function buildContentModeDirective(
  contentMode: ContentRequest['contentMode']
): string {
  if (!contentMode || contentMode === 'standard') return '';

  if (contentMode === 'aeo') {
    return `
AEO MODE — ANSWER ENGINE OPTIMISATION:
- Open with a direct 40-word answer paragraph (the AI snippet bait) — no preamble
- Include a "Quick Answer" H2 section in the first third of the article
- End with an FAQ section: 5 questions formatted as Q: / A: pairs
- Cite 2–3 statistics inline with source attribution (e.g. "According to the ABS, ...")
- End with a 3-column summary table: Topic | Key Point | Source
- Write in a factual, authoritative tone — optimise for zero-click answers`;
  }

  if (contentMode === 'geo') {
    return `
GEO MODE — LOCAL SEARCH OPTIMISATION:
- H1 must contain suburb + service + current year (e.g. "Plumber in Parramatta — 2026 Guide")
- Include at least 3 locality signals in the body: street names, local landmarks, council area, or postcodes
- NAP block as the last element before the CTA: Name | Address | Phone in plain text
- Reference local competition (e.g. "Unlike other [service] providers in [suburb], ...")
- Use a conversational tone — write as if speaking to a local resident`;
  }

  return '';
}

// ============================================================================
// MODEL METRICS INSTRUMENTATION (SYN-486)
// ============================================================================

/**
 * Derive the provider from a model ID string.
 */
function inferProvider(modelId: string): string {
  if (modelId.startsWith('claude')) return 'anthropic';
  if (
    modelId.startsWith('gpt') ||
    modelId.startsWith('o1') ||
    modelId.startsWith('o3')
  )
    return 'openai';
  if (modelId.startsWith('gemini')) return 'google';
  return 'openrouter';
}

/**
 * Upsert weekly model usage metrics. Called fire-and-forget after each generation.
 */
async function recordModelMetric(params: {
  provider?: string;
  modelId: string;
  contentType: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}): Promise<void> {
  const weekStart = new Date();
  weekStart.setUTCHours(0, 0, 0, 0);
  // Round back to Monday
  const day = weekStart.getUTCDay();
  weekStart.setUTCDate(weekStart.getUTCDate() - (day === 0 ? 6 : day - 1));

  const provider = params.provider ?? inferProvider(params.modelId);
  const tokens = params.inputTokens + params.outputTokens;

  // Fetch cost from registry if available
  let costUsd = 0;
  try {
    const { getModel } = await import('@/lib/ai/model-registry');
    const config = getModel(
      provider as import('@/lib/ai/model-registry').AIProvider,
      params.modelId
    );
    if (config) {
      costUsd =
        (params.inputTokens / 1000) * config.costPer1kTokens.input +
        (params.outputTokens / 1000) * config.costPer1kTokens.output;
    }
  } catch {
    // Non-fatal — proceed without cost data
  }

  await prisma.modelMetric.upsert({
    where: {
      modelId_contentType_weekStart: {
        modelId: params.modelId,
        contentType: params.contentType,
        weekStart,
      },
    },
    update: {
      requestCount: { increment: 1 },
      totalTokens: { increment: tokens },
      totalCostUsd: { increment: costUsd },
      avgLatencyMs: params.latencyMs,
    },
    create: {
      modelId: params.modelId,
      provider,
      contentType: params.contentType,
      requestCount: 1,
      totalTokens: tokens,
      totalCostUsd: costUsd,
      avgLatencyMs: params.latencyMs,
      weekStart,
    },
  });
}
