/**
 * Anthropic AI Provider (Direct)
 *
 * Uses the Anthropic SDK directly, bypassing OpenRouter.
 * Useful when you want a direct connection to Claude models.
 *
 * Supports adaptive thinking (Claude 4.6+) and prompt caching.
 *
 * ENVIRONMENT VARIABLES:
 * - ANTHROPIC_API_KEY: Anthropic API key (SECRET)
 */

import Anthropic from '@anthropic-ai/sdk';
import { logger } from '@/lib/logger';
import type {
  AIProvider,
  AICompletionRequest,
  AICompletionResponse,
  ModelPresets,
} from './base-provider';

/**
 * Newer Claude aliases reject `temperature` / `top_p`
 * (`invalid_request_error`: temperature is deprecated for this model).
 * Dated 3.x / 4.5 snapshots still accept them.
 */
export function anthropicOmitsSampling(model: string): boolean {
  const id = model.toLowerCase();
  if (/claude-(sonnet|opus|haiku)-[5-9]/.test(id)) return true;
  if (/claude-opus-4-[6-9]/.test(id)) return true;
  return false;
}

function anthropicSamplingParams(
  model: string,
  request: Pick<AICompletionRequest, 'temperature' | 'top_p' | 'thinking'>
): { temperature?: number; top_p?: number } {
  if (request.thinking || anthropicOmitsSampling(model)) return {};
  // Claude 4.5 models refuse a request that sets both; temperature wins.
  if (request.temperature !== undefined) {
    return { temperature: request.temperature };
  }
  return request.top_p !== undefined ? { top_p: request.top_p } : {};
}

/**
 * Models that think when the `thinking` field is left out, and that accept
 * "disabled". Thinking counts toward max_tokens, so a short caption request
 * could spend its whole limit before writing a word. A request without
 * `thinking` means "no thinking" (AICompletionRequest), so say so to these.
 * Newer models refuse "disabled": check the vendor page before adding one.
 * https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration
 */
const THINKS_UNLESS_DISABLED = new Set(['claude-sonnet-5', 'claude-opus-5']);

function thinkingOffParam(
  model: string
): { thinking: { type: 'disabled' } } | Record<string, never> {
  return THINKS_UNLESS_DISABLED.has(model.toLowerCase())
    ? { thinking: { type: 'disabled' } }
    : {};
}

/**
 * The Claude model that answers a request for `requested`.
 *
 * Callers name models in three ways: Claude's own id, OpenRouter's id for the
 * same model ("anthropic/claude-opus-4.8"), or another vendor's model left from
 * when that vendor was the default ("gpt-4", "google/gemini-2.5-flash", "auto").
 * Claude's API refuses the last two with "not found", so every caller would
 * otherwise have to know which client it was given. This is the one place that
 * knows. A substitute is never dearer than the balanced model.
 */
export function claudeModelFor(
  requested: string,
  models: ModelPresets
): string {
  // A missing name is treated like "auto"; ":nitro" and the like are OpenRouter's.
  const id = (requested ?? '').trim().toLowerCase().replace(/:.*$/, '');
  const own = id.replace(/^anthropic\//, '').replace(/\.(?=\d)/g, '-');
  if (/^claude-.*\d/.test(own)) {
    // "claude-haiku-4-5" is the dated snapshot we price and test against.
    const dated = Object.values(models).find(m => m.startsWith(`${own}-20`));
    return dated ?? own;
  }
  // Whole words only: "gemini" is not "mini".
  return /\b(haiku|mini|nano|flash|lite|turbo)\b/.test(id)
    ? models.fast
    : models.balanced;
}

export class AnthropicProvider implements AIProvider {
  readonly name = 'Anthropic';

  readonly models: ModelPresets = {
    fast: 'claude-haiku-4-5-20251001',
    balanced: 'claude-sonnet-5',
    creative: 'claude-sonnet-5',
    premium: 'claude-opus-4-8',
    code: 'claude-sonnet-5',
    free: 'claude-haiku-4-5-20251001',
  };

  private client: Anthropic;

  constructor(apiKeyOverride?: string) {
    const apiKey = apiKeyOverride || process.env.ANTHROPIC_API_KEY || '';
    if (!apiKey) {
      logger.warn('Anthropic API key not configured.');
    }
    this.client = new Anthropic({ apiKey });
  }

  private withClaudeModel(request: AICompletionRequest): AICompletionRequest {
    return { ...request, model: claudeModelFor(request.model, this.models) };
  }

  async complete(
    requested: AICompletionRequest
  ): Promise<AICompletionResponse> {
    const request = this.withClaudeModel(requested);
    if (!this.client.apiKey) {
      throw new Error('Anthropic API key not configured');
    }

    // Separate system message from conversation messages
    const systemMsg = request.messages.find(m => m.role === 'system');
    const conversationMsgs = request.messages.filter(m => m.role !== 'system');

    try {
      // Build system parameter — supports prompt caching when request.cache is true
      let systemParam: string | Anthropic.TextBlockParam[] | undefined =
        undefined;

      if (systemMsg) {
        if (request.cache) {
          systemParam = [
            {
              type: 'text',
              text: systemMsg.content,
              cache_control: { type: 'ephemeral' },
            },
          ];
        } else {
          systemParam = systemMsg.content;
        }
      }

      // Build base params without temperature (may be omitted for thinking)
      const baseParams = {
        model: request.model,
        max_tokens: request.max_tokens ?? 1024,
        messages: conversationMsgs.map(m => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
        })),
        ...(systemParam !== undefined ? { system: systemParam } : {}),
        ...(request.tools && request.tools.length > 0
          ? {
              tools: request.tools.map(t => ({
                name: t.name,
                description: t.description,
                input_schema: t.input_schema as Anthropic.Tool['input_schema'],
              })),
            }
          : {}),
      } satisfies Omit<
        Anthropic.MessageCreateParamsNonStreaming,
        'temperature'
      >;

      // Adaptive thinking (Claude 4.6+) — temperature must be omitted when thinking is enabled
      const useThinking = !!request.thinking;

      const params = (
        useThinking
          ? {
              ...baseParams,
              thinking: {
                type: 'adaptive' as const,
                ...(request.thinkingDisplay === 'omitted'
                  ? { display: 'omitted' as const }
                  : {}),
              },
            }
          : {
              ...baseParams,
              ...thinkingOffParam(request.model),
              ...anthropicSamplingParams(request.model, request),
            }
      ) as Anthropic.MessageCreateParamsNonStreaming;

      // Structured output (SYN-313): when the caller supplies an outputFormat,
      // use the SDK's native `output_config.format` + `messages.parse()`, which
      // validates the response against the schema and surfaces `parsed_output`.
      let parsed: unknown;
      let data: Anthropic.Message;
      const cancelOption: [] | [{ signal: AbortSignal }] = request.signal
        ? [{ signal: request.signal }]
        : [];

      if (request.outputFormat) {
        const message = await this.client.messages.parse(
          {
            ...params,
            output_config: { format: request.outputFormat },
          },
          ...cancelOption
        );
        parsed = message.parsed_output;
        data = message;
      } else {
        data = await this.client.messages.create(params, ...cancelOption);
      }

      // Map Anthropic response to the unified format — extract only text blocks
      const content =
        data.content
          .filter((c): c is Anthropic.TextBlock => c.type === 'text')
          .map(c => c.text)
          .join('') || '';

      return {
        id: data.id,
        model: data.model,
        choices: [
          {
            message: { role: 'assistant', content },
            finish_reason: data.stop_reason ?? 'stop',
          },
        ],
        usage: data.usage
          ? {
              prompt_tokens: data.usage.input_tokens,
              completion_tokens: data.usage.output_tokens,
              total_tokens: data.usage.input_tokens + data.usage.output_tokens,
            }
          : undefined,
        ...(request.outputFormat ? { parsed } : {}),
      };
    } catch (error) {
      if (error instanceof Anthropic.APIError) {
        logger.error('Anthropic API error', {
          status: error.status,
          message: error.message,
        });
        throw new Error(error.message || `Anthropic API error ${error.status}`);
      }
      logger.error('Anthropic provider error', { error });
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to connect to Anthropic API: ${message}`);
    }
  }

  async *stream(
    requested: AICompletionRequest
  ): AsyncGenerator<string, void, unknown> {
    const request = this.withClaudeModel(requested);
    if (!this.client.apiKey) {
      throw new Error('Anthropic API key not configured');
    }

    const systemMsg = request.messages.find(m => m.role === 'system');
    const conversationMsgs = request.messages.filter(m => m.role !== 'system');

    let systemParam: string | Anthropic.TextBlockParam[] | undefined =
      undefined;

    if (systemMsg) {
      if (request.cache) {
        systemParam = [
          {
            type: 'text',
            text: systemMsg.content,
            cache_control: { type: 'ephemeral' },
          },
        ];
      } else {
        systemParam = systemMsg.content;
      }
    }

    const params: Anthropic.MessageStreamParams = {
      model: request.model,
      max_tokens: request.max_tokens ?? 1024,
      messages: conversationMsgs.map(m => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      })),
      ...(systemParam !== undefined ? { system: systemParam } : {}),
      ...(request.thinking ? {} : thinkingOffParam(request.model)),
      ...anthropicSamplingParams(request.model, request),
    };

    try {
      const streamObj = this.client.messages.stream(params);

      for await (const event of streamObj) {
        if (
          event.type === 'content_block_delta' &&
          event.delta.type === 'text_delta'
        ) {
          yield event.delta.text;
        }
      }
    } catch (error) {
      if (error instanceof Anthropic.APIError) {
        logger.error('Anthropic streaming error', {
          status: error.status,
          message: error.message,
        });
        throw new Error(
          error.message || `Anthropic streaming error ${error.status}`
        );
      }
      logger.error('Anthropic provider stream error', { error });
      throw new Error('Failed to stream from Anthropic API');
    }
  }
}
