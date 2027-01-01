/**
 * Model Registry
 *
 * Central registry of the latest available models from each LLM provider.
 * This is the source of truth for which models SYNTHEX uses system-wide.
 *
 * Updated: 2026-09-06
 * Critical: This file must be updated whenever new models become available
 */

export type AIProvider = 'openai' | 'anthropic' | 'google' | 'openrouter';
export type ModelTier = 'latest' | 'production' | 'legacy';

export interface ModelConfig {
  // Identifier
  id: string;
  provider: AIProvider;
  name: string;

  // Version info
  releaseDate: Date;
  tier: ModelTier;
  capabilities: string[];

  // Performance metrics
  contextWindow: number;
  costPer1kTokens: { input: number; output: number };

  // Compatibility
  supportsVision: boolean;
  supportsTools: boolean;
  supportsStreaming: boolean;

  /**
   * Explicit tie-break for getLatestModel, higher wins. Optional: models that omit
   * it sort as 0.
   *
   * Exists because releaseDate alone is not a total order. Two models of the same
   * generation can share a release date, and when they do, picking "the latest" by
   * date alone leaves the winner decided by array position under a stable sort —
   * i.e. by accident. Reordering the array, or a JS engine whose sort is not
   * stable, would silently change which model every caller of getLatestModel gets.
   * Set this whenever two entries for one provider share a releaseDate.
   */
  precedence?: number;

  // Status
  isDeprecated: boolean;
  deprecatedDate?: Date;
  replacementModel?: string;
}

/**
 * OFFICIAL MODEL REGISTRY
 * Last updated: 2026-09-06
 *
 * ⚠️ CRITICAL: This registry is the system's source of truth
 * Any model NOT in this registry will be rejected by the system
 */
const LATEST_MODELS: Record<AIProvider, ModelConfig[]> = {
  openai: [
    {
      // SYN-1504: the replacement OpenAI names for gpt-4o and gpt-4o-mini, which
      // shut down 14/01/2027. Newest 'latest' entry, so getLatestModel('openai')
      // returns it. Price, context window and features per
      // https://developers.openai.com/api/docs/models/gpt-6-luna; released
      // "Sep 22" per https://developers.openai.com/api/docs/changelog (both read
      // 26/12/2026). Prompts over 272K input tokens cost more than this rate.
      id: 'gpt-6-luna',
      provider: 'openai',
      name: 'GPT-6 Luna',
      releaseDate: new Date('2026-09-22'),
      tier: 'latest',
      capabilities: ['text', 'vision', 'tools', 'streaming'],
      contextWindow: 1050000,
      costPer1kTokens: { input: 0.0001, output: 0.0005 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'gpt-4-turbo',
      provider: 'openai',
      name: 'GPT-4 Turbo',
      releaseDate: new Date('2024-04-09'),
      tier: 'production',
      capabilities: ['text', 'vision', 'tools', 'streaming'],
      contextWindow: 128000,
      costPer1kTokens: { input: 0.01, output: 0.03 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      // Shutdown "October 23, 2026" per https://developers.openai.com/api/docs/deprecations
      // (read 22/10/2026; vendor substitute gpt-5.6-sol, not in this registry).
      isDeprecated: true,
      deprecatedDate: new Date('2026-10-23'),
      replacementModel: 'gpt-6-luna',
    },
    {
      id: 'gpt-4-o',
      provider: 'openai',
      name: 'GPT-4o',
      releaseDate: new Date('2024-05-13'),
      tier: 'latest',
      capabilities: ['text', 'vision', 'tools', 'streaming', 'multimodal'],
      contextWindow: 128000,
      costPer1kTokens: { input: 0.005, output: 0.015 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'gpt-4-o-mini',
      provider: 'openai',
      name: 'GPT-4o Mini',
      releaseDate: new Date('2024-07-18'),
      tier: 'latest',
      capabilities: ['text', 'vision', 'tools', 'streaming'],
      contextWindow: 128000,
      costPer1kTokens: { input: 0.00015, output: 0.0006 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
  ],

  anthropic: [
    // Current generation. `releaseDate` here is a DOCUMENTED LOWER BOUND, not an
    // announced launch date: 2026-06-24 is the cache date of the Anthropic model
    // table bundled with Claude Code's `claude-api` skill, which already lists both
    // `claude-opus-5` and `claude-sonnet-5`. The field only drives recency ordering
    // in getLatestModel(), so a lower bound is correct and honest; do not present
    // it as a release announcement.
    {
      id: 'claude-opus-5',
      provider: 'anthropic',
      name: 'Claude Opus 5',
      releaseDate: new Date('2026-06-24'),
      tier: 'latest',
      precedence: 20,
      capabilities: [
        'text',
        'vision',
        'tools',
        'streaming',
        'adaptive-thinking',
      ],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.005, output: 0.025 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'claude-sonnet-5',
      provider: 'anthropic',
      name: 'Claude Sonnet 5',
      releaseDate: new Date('2026-06-24'),
      tier: 'latest',
      precedence: 10,
      capabilities: [
        'text',
        'vision',
        'tools',
        'streaming',
        'adaptive-thinking',
      ],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.002, output: 0.01 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      // Same model and price as the 'anthropic/claude-opus-4.8' OpenRouter row.
      id: 'claude-opus-4-8',
      provider: 'anthropic',
      name: 'Claude Opus 4.8',
      releaseDate: new Date('2026-05-27'),
      tier: 'production',
      capabilities: ['text', 'vision', 'tools', 'streaming', 'thinking'],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.005, output: 0.025 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'claude-opus-4-6',
      provider: 'anthropic',
      name: 'Claude Opus 4.6',
      releaseDate: new Date('2026-03-01'),
      tier: 'production',
      capabilities: [
        'text',
        'vision',
        'tools',
        'streaming',
        'adaptive-thinking',
      ],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.005, output: 0.025 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'claude-sonnet-4-6',
      provider: 'anthropic',
      name: 'Claude Sonnet 4.6',
      releaseDate: new Date('2026-03-01'),
      tier: 'production',
      capabilities: [
        'text',
        'vision',
        'tools',
        'streaming',
        'adaptive-thinking',
      ],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.003, output: 0.015 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'claude-haiku-4-5-20251001',
      provider: 'anthropic',
      name: 'Claude Haiku 4.5',
      releaseDate: new Date('2025-10-01'),
      tier: 'production',
      capabilities: ['text', 'vision', 'tools', 'streaming'],
      contextWindow: 200000,
      costPer1kTokens: { input: 0.001, output: 0.005 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'claude-3-5-sonnet',
      provider: 'anthropic',
      name: 'Claude 3.5 Sonnet',
      releaseDate: new Date('2024-06-20'),
      tier: 'legacy',
      capabilities: [
        'text',
        'vision',
        'tools',
        'streaming',
        'extended-thinking',
      ],
      contextWindow: 200000,
      costPer1kTokens: { input: 0.003, output: 0.015 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: true,
      deprecatedDate: new Date('2026-03-01'),
      replacementModel: 'claude-sonnet-4-6',
    },
    {
      id: 'claude-3-opus',
      provider: 'anthropic',
      name: 'Claude 3 Opus',
      releaseDate: new Date('2024-03-04'),
      tier: 'legacy',
      capabilities: ['text', 'vision', 'tools', 'streaming'],
      contextWindow: 200000,
      costPer1kTokens: { input: 0.015, output: 0.075 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: true,
      deprecatedDate: new Date('2026-03-01'),
      replacementModel: 'claude-opus-4-6',
    },
  ],

  google: [
    // SYN-786 — Google Cloud Next 2026 (Apr 22-24): Gemini 3.1 Flash / Pro preview.
    // 70% time-to-first-token reduction over 2.5; Native Function Calling Combination.
    {
      id: 'gemini-3-1-flash',
      provider: 'google',
      name: 'Gemini 3.1 Flash',
      releaseDate: new Date('2026-04-22'),
      tier: 'latest',
      capabilities: [
        'text',
        'vision',
        'audio',
        'tools',
        'streaming',
        'multimodal',
        'thinking',
      ],
      contextWindow: 1048576,
      costPer1kTokens: { input: 0.000075, output: 0.0003 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'gemini-3-1-pro',
      provider: 'google',
      name: 'Gemini 3.1 Pro',
      releaseDate: new Date('2026-04-22'),
      tier: 'latest',
      capabilities: [
        'text',
        'vision',
        'audio',
        'tools',
        'streaming',
        'multimodal',
        'thinking',
      ],
      contextWindow: 2097152,
      costPer1kTokens: { input: 0.00125, output: 0.005 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'gemini-2-5-flash',
      provider: 'google',
      name: 'Gemini 2.5 Flash',
      releaseDate: new Date('2025-05-01'),
      tier: 'production',
      capabilities: [
        'text',
        'vision',
        'audio',
        'tools',
        'streaming',
        'multimodal',
        'thinking',
      ],
      contextWindow: 1048576,
      costPer1kTokens: { input: 0.000075, output: 0.0003 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'gemini-2-0-flash',
      provider: 'google',
      name: 'Gemini 2.0 Flash',
      releaseDate: new Date('2024-12-19'),
      tier: 'production',
      capabilities: [
        'text',
        'vision',
        'audio',
        'tools',
        'streaming',
        'multimodal',
      ],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.000075, output: 0.0003 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      // Shutdown "June 1, 2026" per https://ai.google.dev/gemini-api/docs/deprecations
      // (read 22/10/2026; vendor replacement gemini-3.6-flash, not in this registry).
      isDeprecated: true,
      deprecatedDate: new Date('2026-06-01'),
      replacementModel: 'gemini-3-1-flash',
    },
    {
      id: 'gemini-1-5-pro',
      provider: 'google',
      name: 'Gemini 1.5 Pro',
      releaseDate: new Date('2024-05-14'),
      tier: 'production',
      capabilities: ['text', 'vision', 'tools', 'streaming'],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.00125, output: 0.005 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'gemini-1-5-flash',
      provider: 'google',
      name: 'Gemini 1.5 Flash',
      releaseDate: new Date('2024-06-12'),
      tier: 'production',
      capabilities: ['text', 'vision', 'tools', 'streaming'],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.000075, output: 0.0003 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
  ],

  openrouter: [
    {
      id: 'anthropic/claude-opus-4-6',
      provider: 'openrouter',
      name: 'Claude Opus 4.6 (via OpenRouter)',
      releaseDate: new Date('2026-03-01'),
      tier: 'latest',
      capabilities: [
        'text',
        'vision',
        'tools',
        'streaming',
        'adaptive-thinking',
      ],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.015, output: 0.075 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'anthropic/claude-sonnet-4-6',
      provider: 'openrouter',
      name: 'Claude Sonnet 4.6 (via OpenRouter)',
      releaseDate: new Date('2026-03-01'),
      tier: 'latest',
      capabilities: [
        'text',
        'vision',
        'tools',
        'streaming',
        'adaptive-thinking',
      ],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.003, output: 0.015 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'anthropic/claude-haiku-4-5',
      provider: 'openrouter',
      name: 'Claude Haiku 4.5 (via OpenRouter)',
      releaseDate: new Date('2025-10-01'),
      tier: 'production',
      capabilities: ['text', 'vision', 'tools', 'streaming'],
      contextWindow: 200000,
      costPer1kTokens: { input: 0.0008, output: 0.004 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    // Model-router standard/complex tiers (lib/ai/routing-config.ts). Ids and prices read from
    // https://openrouter.ai/api/v1/models on 2026-10-19 (USD per token x 1000). Tier 'production'
    // so getLatestModel('openrouter') is unchanged.
    {
      id: 'anthropic/claude-sonnet-5',
      provider: 'openrouter',
      name: 'Claude Sonnet 5 (via OpenRouter)',
      releaseDate: new Date('2026-07-01'),
      tier: 'production',
      capabilities: ['text', 'vision', 'tools', 'streaming', 'thinking'],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.002, output: 0.01 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'anthropic/claude-opus-4.8',
      provider: 'openrouter',
      name: 'Claude Opus 4.8 (via OpenRouter)',
      releaseDate: new Date('2026-05-27'),
      tier: 'production',
      capabilities: ['text', 'vision', 'tools', 'streaming', 'thinking'],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.005, output: 0.025 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    // SYN-786 — Google Cloud Next 2026: Gemini 3.1 preview via OpenRouter.
    // 19/12/2026: OpenRouter lists no google/gemini-3.1-flash; Flash moves to 3.8.
    // Price and context from https://openrouter.ai/api/v1/models (read 19/12/2026).
    {
      id: 'google/gemini-3.8-flash',
      provider: 'openrouter',
      name: 'Google Gemini 3.8 Flash (via OpenRouter)',
      releaseDate: new Date('2026-09-02'),
      tier: 'latest',
      capabilities: ['text', 'vision', 'tools', 'streaming', 'thinking'],
      contextWindow: 1048576,
      costPer1kTokens: { input: 0.000825, output: 0.004125 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'google/gemini-3.1-pro-preview',
      provider: 'openrouter',
      name: 'Google Gemini 3.1 Pro preview (via OpenRouter)',
      releaseDate: new Date('2026-02-19'),
      tier: 'latest',
      capabilities: ['text', 'vision', 'tools', 'streaming', 'thinking'],
      contextWindow: 1048576,
      costPer1kTokens: { input: 0.002, output: 0.012 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'google/gemini-2.5-flash',
      provider: 'openrouter',
      name: 'Google Gemini 2.5 Flash (via OpenRouter)',
      releaseDate: new Date('2025-05-01'),
      tier: 'production',
      capabilities: ['text', 'vision', 'tools', 'streaming', 'thinking'],
      contextWindow: 1048576,
      costPer1kTokens: { input: 0.000075, output: 0.0003 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      // Deprecated on the Gemini API and retired on Vertex 20/10/2026
      // (https://ai.google.dev/gemini-api/docs/models, read 19/12/2026); not on
      // OpenRouter's model list on 19/12/2026.
      isDeprecated: true,
      deprecatedDate: new Date('2026-10-20'),
      replacementModel: 'google/gemini-3.8-flash',
    },
    {
      id: 'google/gemini-2.0-flash',
      provider: 'openrouter',
      name: 'Google Gemini 2.0 Flash (via OpenRouter)',
      releaseDate: new Date('2024-12-19'),
      tier: 'production',
      capabilities: ['text', 'vision', 'tools', 'streaming'],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.000075, output: 0.0003 },
      supportsVision: true,
      supportsTools: true,
      supportsStreaming: true,
      // Upstream shutdown "June 1, 2026" per https://ai.google.dev/gemini-api/docs/deprecations
      // (read 22/10/2026). OpenRouter's own listing was not checked.
      isDeprecated: true,
      deprecatedDate: new Date('2026-06-01'),
      replacementModel: 'google/gemini-3.8-flash',
    },
    // SYN-807 — DeepSeek V4 (released 2026-04-24): cheap-cloud tier for
    // research-heavy + mid-quality drafting tasks. ~10-20× cheaper than
    // Claude Sonnet at competitive benchmarks. 1M context window.
    {
      id: 'deepseek/deepseek-v4-flash',
      provider: 'openrouter',
      name: 'DeepSeek V4 Flash (via OpenRouter)',
      releaseDate: new Date('2026-04-24'),
      tier: 'latest',
      capabilities: ['text', 'tools', 'streaming'],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.00014, output: 0.00028 },
      supportsVision: false,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
    {
      id: 'deepseek/deepseek-v4-pro',
      provider: 'openrouter',
      name: 'DeepSeek V4 Pro (via OpenRouter)',
      releaseDate: new Date('2026-04-24'),
      tier: 'latest',
      capabilities: ['text', 'tools', 'streaming'],
      contextWindow: 1000000,
      costPer1kTokens: { input: 0.000435, output: 0.00087 },
      supportsVision: false,
      supportsTools: true,
      supportsStreaming: true,
      isDeprecated: false,
    },
  ],
};

/**
 * Get the latest model for a provider
 * Returns the most recent non-deprecated model in 'latest' tier
 */
/**
 * Total order over candidate models: newest releaseDate first, then explicit
 * precedence, then id. Never returns 0 for two distinct models, so the winner is
 * fully determined by the data and not by array position or sort stability.
 */
export function byPreference(a: ModelConfig, b: ModelConfig): number {
  const byDate = b.releaseDate.getTime() - a.releaseDate.getTime();
  if (byDate !== 0) return byDate;

  const byPrecedence = (b.precedence ?? 0) - (a.precedence ?? 0);
  if (byPrecedence !== 0) return byPrecedence;

  return a.id.localeCompare(b.id);
}

export function getLatestModel(provider: AIProvider): ModelConfig {
  const models = LATEST_MODELS[provider];
  const latest = models
    .filter(m => !m.isDeprecated && m.tier === 'latest')
    .sort(byPreference)[0];

  if (!latest) {
    // Fallback to production tier if no latest available
    const production = models
      .filter(m => !m.isDeprecated && m.tier === 'production')
      .sort(byPreference)[0];

    if (!production) {
      throw new Error(`No available models for provider: ${provider}`);
    }

    return production;
  }

  return latest;
}

/**
 * Get all models for a provider
 */
export function getModels(provider: AIProvider): ModelConfig[] {
  return LATEST_MODELS[provider];
}

/**
 * Get a specific model by ID
 */
export function getModel(
  provider: AIProvider,
  modelId: string
): ModelConfig | null {
  const models = LATEST_MODELS[provider];
  return models.find(m => m.id === modelId) || null;
}

/**
 * Check if a model is still available and not deprecated
 */
export function isModelAvailable(
  provider: AIProvider,
  modelId: string
): boolean {
  const model = getModel(provider, modelId);
  return model ? !model.isDeprecated : false;
}

/**
 * Get production-ready models (for stable operations)
 */
export function getProductionModels(provider: AIProvider): ModelConfig[] {
  return LATEST_MODELS[provider]
    .filter(
      m => (m.tier === 'production' || m.tier === 'latest') && !m.isDeprecated
    )
    .sort((a, b) => b.releaseDate.getTime() - a.releaseDate.getTime());
}

/**
 * Validate model configuration
 * Ensures the model meets system requirements
 */
export function validateModel(
  model: ModelConfig,
  requirements?: {
    minContextWindow?: number;
    requireVision?: boolean;
    requireTools?: boolean;
    requireStreaming?: boolean;
  }
): boolean {
  if (model.isDeprecated) return false;

  if (requirements) {
    if (
      requirements.minContextWindow &&
      model.contextWindow < requirements.minContextWindow
    ) {
      return false;
    }
    if (requirements.requireVision && !model.supportsVision) return false;
    if (requirements.requireTools && !model.supportsTools) return false;
    if (requirements.requireStreaming && !model.supportsStreaming) return false;
  }

  return true;
}

/**
 * List all active providers with their latest models
 */
export function getAllLatestModels(): Record<AIProvider, ModelConfig> {
  return {
    openai: getLatestModel('openai'),
    anthropic: getLatestModel('anthropic'),
    google: getLatestModel('google'),
    openrouter: getLatestModel('openrouter'),
  };
}
