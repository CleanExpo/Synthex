/**
 * One short text completion on the platform's AI account.
 *
 * Features that used to call OpenRouter directly go through here, so they
 * follow the same provider choice as everything else (Claude first, see
 * platform-keys.ts) instead of needing a key of their own.
 */
import { getAIProvider, resolvePlatformProviderName } from './providers';

/** Claude Haiku's name on OpenRouter, for calls that still go there. */
const OPENROUTER_HAIKU = 'anthropic/claude-haiku-4-5';
const DEFAULT_TIMEOUT_MS = 30_000;

export interface PlatformTextRequest {
  system?: string;
  prompt: string;
  maxTokens: number;
  temperature?: number;
  /** The user's own OpenRouter key. It is only ever sent to OpenRouter. */
  openRouterKey?: string;
  timeoutMs?: number;
}

export interface PlatformTextResult {
  content: string;
  model: string;
}

export async function completePlatformText(
  request: PlatformTextRequest
): Promise<PlatformTextResult> {
  const { openRouterKey } = request;
  const provider = openRouterKey ? 'openrouter' : resolvePlatformProviderName();
  const ai = openRouterKey
    ? getAIProvider({ apiKey: openRouterKey, provider: 'openrouter' })
    : getAIProvider();
  const model = provider === 'openrouter' ? OPENROUTER_HAIKU : ai.models.fast;

  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // Aborting stops the request and its retries, so nobody pays for an answer
  // that has already been given up on.
  const deadline = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`AI did not answer within ${timeoutMs} ms`));
      deadline.abort();
    }, timeoutMs);
  });

  try {
    const response = await Promise.race([
      ai.complete({
        model,
        messages: [
          ...(request.system
            ? [{ role: 'system' as const, content: request.system }]
            : []),
          { role: 'user' as const, content: request.prompt },
        ],
        max_tokens: request.maxTokens,
        ...(request.temperature !== undefined
          ? { temperature: request.temperature }
          : {}),
        signal: deadline.signal,
      }),
      timeout,
    ]);
    const content = response.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error('AI returned an empty answer');
    return { content, model: response.model || model };
  } finally {
    clearTimeout(timer);
  }
}
