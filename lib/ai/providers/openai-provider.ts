/**
 * OpenAI AI Provider (Direct)
 *
 * Uses the official OpenAI SDK directly (chat completions API), conforming to
 * the shared AIProvider interface so the rest of the codebase can use it via
 * the AI_PROVIDER env var or the per-request user-key path.
 *
 * This is the default provider for Synthex (OpenAI-only direction).
 *
 * ENVIRONMENT VARIABLES:
 * - OPENAI_API_KEY: OpenAI API key (SECRET)
 * - OPENAI_BASE_URL: Optional override for the API base URL (PUBLIC, optional)
 *
 * Model presets are env-configurable (all optional). Every tier defaults to
 * OPENAI_DEFAULT_TEXT_MODEL (gpt-6-luna): OpenAI shuts gpt-4o, gpt-4o-mini,
 * gpt-4.1 and gpt-4.1-mini on 14/01/2027 and names gpt-6-luna as the
 * replacement (https://developers.openai.com/api/docs/deprecations, read
 * 25/12/2026; SYN-1504).
 * - OPENAI_MODEL_FAST, OPENAI_MODEL_BALANCED, OPENAI_MODEL_CREATIVE,
 *   OPENAI_MODEL_PREMIUM, OPENAI_MODEL_CODE, OPENAI_MODEL_FREE
 */

import OpenAI, { APIError } from 'openai';
import type { ChatCompletionCreateParamsBase } from 'openai/resources/chat/completions/completions';
import type { ResponseCreateParamsBase } from 'openai/resources/responses/responses';
import { logger } from '@/lib/logger';
import type {
  AIProvider,
  AICompletionRequest,
  AICompletionResponse,
  ModelPresets,
} from './base-provider';
import { withJsonInstruction, attachParsed } from '../structured-output';

/**
 * The one home for Synthex's default OpenAI text model. Other direct OpenAI
 * callers (demo caption route, campaign concept studio) import it.
 */
export const OPENAI_DEFAULT_TEXT_MODEL = 'gpt-6-luna';

/**
 * GPT-6 models that accept `reasoning_effort: "none"`. OpenAI's migration guide
 * (https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra.md,
 * read 25/12/2026): "GPT-6.1 Terra, GPT-6 Sol, and GPT-6 Luna do" support none;
 * "GPT-6 Astra and GPT-6.1 Sol do not". Other models keep the body they had.
 */
const NO_REASONING_MODELS = new Set([
  'gpt-6-luna',
  'gpt-6-sol',
  'gpt-6.1-terra',
]);

function isNoReasoningModel(model: string): boolean {
  return NO_REASONING_MODELS.has(model);
}

/** The model-dependent fields of a Chat Completions body. */
export type OpenAIChatParams = Pick<
  ChatCompletionCreateParamsBase,
  | 'reasoning_effort'
  | 'max_completion_tokens'
  | 'temperature'
  | 'max_tokens'
  | 'top_p'
  | 'frequency_penalty'
  | 'presence_penalty'
>;

/** Sampling and limit fields callers can set on a chat request. */
export interface OpenAIChatOptions {
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
}

/**
 * The model-dependent part of a Chat Completions body.
 *
 * For a model in NO_REASONING_MODELS (SYN-1504):
 * - `reasoning_effort: "none"` keeps the old non-reasoning behaviour; reasoning
 *   tokens count inside `max_completion_tokens`, so a small cap could otherwise
 *   be spent before any visible text.
 * - `max_tokens` is sent as `max_completion_tokens` ("`max_tokens` is
 *   deprecated", https://developers.openai.com/api/reference/resources/chat).
 * - temperature, top_p and the penalties are not sent: OpenAI does not state
 *   that gpt-6-luna accepts them, and a refused field fails the whole call.
 * - stop is never sent ("Omit `stop` for ... `gpt-6-luna`", same page).
 *
 * Any other model keeps exactly the fields it was sent before.
 */
export function openAIChatParams(
  model: string,
  opts: OpenAIChatOptions
): OpenAIChatParams {
  if (isNoReasoningModel(model)) {
    return {
      reasoning_effort: 'none',
      ...(opts.max_tokens !== undefined
        ? { max_completion_tokens: opts.max_tokens }
        : {}),
    };
  }
  return {
    ...(opts.temperature !== undefined
      ? { temperature: opts.temperature }
      : {}),
    ...(opts.max_tokens !== undefined ? { max_tokens: opts.max_tokens } : {}),
    ...(opts.top_p !== undefined ? { top_p: opts.top_p } : {}),
    ...(opts.frequency_penalty !== undefined
      ? { frequency_penalty: opts.frequency_penalty }
      : {}),
    ...(opts.presence_penalty !== undefined
      ? { presence_penalty: opts.presence_penalty }
      : {}),
  };
}

/**
 * The model-dependent part of a Responses API body: reasoning off for the same
 * models, because `max_output_tokens` also counts reasoning tokens.
 */
export function openAIResponsesParams(
  model: string
): Pick<ResponseCreateParamsBase, 'reasoning'> {
  return isNoReasoningModel(model) ? { reasoning: { effort: 'none' } } : {};
}

export class OpenAIProvider implements AIProvider {
  readonly name = 'OpenAI';

  readonly models: ModelPresets = {
    fast: process.env.OPENAI_MODEL_FAST || OPENAI_DEFAULT_TEXT_MODEL,
    balanced: process.env.OPENAI_MODEL_BALANCED || OPENAI_DEFAULT_TEXT_MODEL,
    creative: process.env.OPENAI_MODEL_CREATIVE || OPENAI_DEFAULT_TEXT_MODEL,
    premium: process.env.OPENAI_MODEL_PREMIUM || OPENAI_DEFAULT_TEXT_MODEL,
    code: process.env.OPENAI_MODEL_CODE || OPENAI_DEFAULT_TEXT_MODEL,
    free: process.env.OPENAI_MODEL_FREE || OPENAI_DEFAULT_TEXT_MODEL,
  };

  private client: OpenAI;
  private apiKey: string;

  constructor(apiKeyOverride?: string) {
    this.apiKey = apiKeyOverride || process.env.OPENAI_API_KEY || '';
    if (!this.apiKey) {
      logger.warn(
        'OpenAI API key not configured. AI features will be limited.'
      );
    }
    this.client = new OpenAI({
      apiKey: this.apiKey,
      ...(process.env.OPENAI_BASE_URL
        ? { baseURL: process.env.OPENAI_BASE_URL }
        : {}),
    });
  }

  async complete(request: AICompletionRequest): Promise<AICompletionResponse> {
    if (!this.apiKey) {
      throw new Error('OpenAI API key not configured');
    }

    try {
      // Structured output (SYN-313): OpenAI (via this chat-completions path)
      // has no native `output_config.format`, so degrade to prompt-for-JSON and
      // validate the reply against the schema before returning.
      const outMessages = request.outputFormat
        ? withJsonInstruction(request.messages, request.outputFormat)
        : request.messages;

      const completion = await this.client.chat.completions.create({
        model: request.model,
        messages: outMessages.map(m => ({
          role: m.role,
          content: m.content,
        })),
        ...openAIChatParams(request.model, request),
      });

      const choice = completion.choices[0];
      const result: AICompletionResponse = {
        id: completion.id,
        model: completion.model,
        choices: [
          {
            message: {
              role: choice?.message?.role ?? 'assistant',
              content: choice?.message?.content ?? '',
            },
            finish_reason: choice?.finish_reason ?? 'stop',
          },
        ],
        usage: completion.usage
          ? {
              prompt_tokens: completion.usage.prompt_tokens,
              completion_tokens: completion.usage.completion_tokens,
              total_tokens: completion.usage.total_tokens,
            }
          : undefined,
      };
      return request.outputFormat
        ? attachParsed(result, request.outputFormat)
        : result;
    } catch (error) {
      if (error instanceof APIError) {
        logger.error('OpenAI API error', {
          status: error.status,
          message: error.message,
        });
        throw new Error(error.message || `OpenAI API error ${error.status}`);
      }
      logger.error('OpenAI provider error', { error });
      throw new Error('Failed to connect to OpenAI API');
    }
  }

  async *stream(
    request: AICompletionRequest
  ): AsyncGenerator<string, void, unknown> {
    if (!this.apiKey) {
      throw new Error('OpenAI API key not configured');
    }

    try {
      const streamObj = await this.client.chat.completions.create({
        model: request.model,
        messages: request.messages.map(m => ({
          role: m.role,
          content: m.content,
        })),
        ...openAIChatParams(request.model, {
          temperature: request.temperature,
          max_tokens: request.max_tokens,
          top_p: request.top_p,
        }),
        stream: true,
      });

      for await (const chunk of streamObj) {
        const content = chunk.choices[0]?.delta?.content;
        if (content) yield content;
      }
    } catch (error) {
      if (error instanceof APIError) {
        logger.error('OpenAI streaming error', {
          status: error.status,
          message: error.message,
        });
        throw new Error(
          error.message || `OpenAI streaming error ${error.status}`
        );
      }
      logger.error('OpenAI provider stream error', { error });
      throw new Error('Failed to stream from OpenAI API');
    }
  }
}
