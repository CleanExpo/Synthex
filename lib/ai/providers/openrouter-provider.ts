/**
 * OpenRouter AI Provider
 *
 * Wraps the existing OpenRouter integration to conform to the AIProvider interface.
 * This is the default provider and supports 100+ models via a single API key.
 *
 * ENVIRONMENT VARIABLES:
 * - OPENROUTER_API_KEY: OpenRouter API key (SECRET)
 * - OPENROUTER_SITE_NAME: App name sent to OpenRouter (PUBLIC, optional)
 * - OPENROUTER_SITE_URL: App URL sent to OpenRouter (PUBLIC, optional)
 */

import axios from 'axios';
import { logger } from '@/lib/logger';
import type {
  AIProvider,
  AICompletionRequest,
  AICompletionResponse,
  ModelPresets,
} from './base-provider';
import { withJsonInstruction, attachParsed } from '../structured-output';

export class OpenRouterProvider implements AIProvider {
  readonly name = 'OpenRouter';

  readonly models: ModelPresets = {
    // High-volume tiers: Gemini 2.5 Flash — ~40× cheaper than Sonnet for
    // routine content generation, analysis, chat, and tutorials.
    fast: 'google/gemini-2.5-flash',
    balanced: 'google/gemini-2.5-flash',
    // Brand-sensitive and creative work stays on Claude for quality.
    creative: 'anthropic/claude-sonnet-4-6',
    premium: 'anthropic/claude-opus-4-6',
    code: 'google/gemini-2.5-flash',
    free: 'google/gemini-2.5-flash',
  };

  private apiKey: string;
  private usedPlatformKey: boolean;
  private baseURL = 'https://openrouter.ai/api/v1';

  constructor(apiKeyOverride?: string) {
    this.usedPlatformKey = !apiKeyOverride;
    this.apiKey = apiKeyOverride || process.env.OPENROUTER_API_KEY || '';
    if (!this.apiKey) {
      logger.warn(
        'OpenRouter API key not configured. AI features will be limited.'
      );
    }
  }

  async complete(request: AICompletionRequest): Promise<AICompletionResponse> {
    if (!this.apiKey) {
      throw new Error('OpenRouter API key not configured');
    }

    try {
      // Structured output (SYN-313): OpenRouter has no native schema
      // enforcement, so degrade to a prompt-for-JSON fallback. `outputFormat`
      // is stripped from the upstream body (it is not an OpenRouter param) and
      // the response is validated against the schema before returning.
      const {
        outputFormat,
        thinking,
        thinkingDisplay,
        cache,
        signal,
        ...rest
      } = request;

      const body = {
        ...rest,
        ...(thinking
          ? {
              thinking: { type: 'adaptive', effort: thinking },
              ...(thinkingDisplay === 'omitted'
                ? { thinking_display: 'omitted' }
                : {}),
            }
          : {}),
        // OpenRouter passes cache_control to underlying Anthropic
        ...(cache ? { cache_control: { type: 'ephemeral' } } : {}),
        messages: outputFormat
          ? withJsonInstruction(rest.messages, outputFormat)
          : rest.messages,
        transforms: ['middle-out'],
        route: 'fallback',
      };

      const response = await axios.post(
        `${this.baseURL}/chat/completions`,
        body,
        {
          headers: this.getHeaders(),
          timeout: 30000,
          ...(signal ? { signal } : {}),
        }
      );
      return outputFormat
        ? attachParsed(response.data as AICompletionResponse, outputFormat)
        : response.data;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        if (error.response) {
          logger.error('OpenRouter API error', {
            status: error.response.status,
            data: error.response.data,
          });
          const message =
            error.response.data?.error?.message ||
            'OpenRouter API request failed';
          if (
            error.response.status === 401 &&
            this.usedPlatformKey &&
            process.env.OPENAI_API_KEY?.trim()
          ) {
            logger.warn(
              'OpenRouter rejected the platform key; falling back to OpenAI'
            );
            const { OpenAIProvider } = await import('./openai-provider');
            const openai = new OpenAIProvider();
            const model = openai.models.balanced;
            return {
              ...(await openai.complete({ ...request, model })),
              servedBy: { provider: 'openai', model },
            };
          }
          throw new Error(message);
        } else if (error.request) {
          logger.error('OpenRouter network error', { error: error.message });
          throw new Error('Network error connecting to OpenRouter');
        }
      }
      throw error;
    }
  }

  async *stream(
    request: AICompletionRequest
  ): AsyncGenerator<string, void, unknown> {
    if (!this.apiKey) {
      throw new Error('OpenRouter API key not configured');
    }

    const body = {
      ...request,
      stream: true,
      // Map thinking parameters for streaming
      ...(request.thinking
        ? {
            thinking: { type: 'adaptive', effort: request.thinking },
            ...(request.thinkingDisplay === 'omitted'
              ? { thinking_display: 'omitted' }
              : {}),
          }
        : {}),
      // OpenRouter passes cache_control to underlying Anthropic
      ...(request.cache ? { cache_control: { type: 'ephemeral' } } : {}),
    };

    const response = await axios.post(
      `${this.baseURL}/chat/completions`,
      body,
      {
        headers: this.getHeaders(),
        responseType: 'stream',
      }
    );

    let buffer = '';
    for await (const chunk of response.data) {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const data = line.slice(6);
          if (data === '[DONE]') return;
          try {
            const parsed = JSON.parse(data);
            const content = parsed.choices?.[0]?.delta?.content;
            if (content) yield content;
          } catch {
            // skip malformed SSE frames
          }
        }
      }
    }
  }

  private getHeaders() {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      'HTTP-Referer':
        process.env.OPENROUTER_SITE_URL ||
        process.env.NEXT_PUBLIC_APP_URL ||
        'https://synthex.social',
      'X-Title': process.env.OPENROUTER_SITE_NAME || 'SYNTHEX',
      'Content-Type': 'application/json',
    };
  }
}
