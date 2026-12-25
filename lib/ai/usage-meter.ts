/**
 * What a piece of work really spent.
 *
 * Every provider call made through `watch()` is counted the moment the answer
 * arrives, before anyone decides whether the answer is usable. An empty reply,
 * a discarded variation or a failed first attempt was still paid for.
 */
import type { AIProvider } from './providers/base-provider';
import {
  GOVERNOR_PROVIDERS,
  estimateCostUsd,
  type GovernorProvider,
  type ProviderCallResult,
} from './governor';
import { getModel } from './model-registry';

export interface ModelUsage {
  /** Absent only when the client does not name a vendor the Governor knows. */
  provider?: GovernorProvider;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
}

export class UsageMeter {
  private readonly spent = new Map<string, ModelUsage>();

  /** The same client, with every completed call counted. */
  watch(client: AIProvider): AIProvider {
    const vendor = client.name?.toLowerCase();
    const named = GOVERNOR_PROVIDERS.find(p => p === vendor);
    return {
      name: client.name,
      models: client.models,
      stream: request => client.stream(request),
      complete: async request => {
        const response = await client.complete(request);
        const provider = response.servedBy?.provider ?? named;
        const modelId = response.servedBy?.model ?? request.model;
        const key = `${provider}/${modelId}`;
        const before = this.spent.get(key);
        this.spent.set(key, {
          provider,
          modelId,
          inputTokens:
            (before?.inputTokens ?? 0) + (response.usage?.prompt_tokens ?? 0),
          outputTokens:
            (before?.outputTokens ?? 0) +
            (response.usage?.completion_tokens ?? 0),
        });
        return response;
      },
    };
  }

  byModel(): ModelUsage[] {
    return [...this.spent.values()];
  }
}

export function totalUsage(parts: readonly ModelUsage[]): {
  inputTokens: number;
  outputTokens: number;
} {
  return {
    inputTokens: parts.reduce((sum, p) => sum + p.inputTokens, 0),
    outputTokens: parts.reduce((sum, p) => sum + p.outputTokens, 0),
  };
}

/** Everything spent, as the Governor's receipt takes it. `model` wrote the answer. */
export function receiptUsage(
  parts: readonly ModelUsage[],
  model: string | undefined
): Omit<ProviderCallResult<never>, 'data'> {
  // The last match: a retry on another vendor can reuse a model name.
  const main = parts.filter(p => p.modelId === model).at(-1);
  return {
    inputTokens: main?.inputTokens ?? 0,
    outputTokens: main?.outputTokens ?? 0,
    modelId: model,
    provider: main?.provider,
    otherUsage: parts.filter(p => p !== main),
  };
}

/** Registry price of the lot, or undefined when any part has no listed price. */
export function usageCostUsd(parts: readonly ModelUsage[]): number | undefined {
  let total = 0;
  for (const { provider, modelId, inputTokens, outputTokens } of parts) {
    const price = provider && getModel(provider, modelId);
    if (!price) return undefined;
    total += estimateCostUsd(price, inputTokens, outputTokens);
  }
  return parts.length > 0 ? total : undefined;
}
