/** @jest-environment node */
/**
 * A user's own key is called with a model its own vendor offers, whatever the
 * platform runs on, and each model's tokens are priced at that model's rate.
 * The vendor clients and the database are the faked boundary.
 */
const mockCalls: Array<{ vendor: string; key?: string; model: string }> = [];
jest.mock('@/lib/ai/providers', () => ({
  resolvePlatformProviderName: () => 'anthropic',
  getAIProvider: (own?: { apiKey: string; provider: string }) => {
    const vendor = own?.provider ?? 'anthropic';
    const names =
      vendor === 'anthropic'
        ? ['claude-haiku-4-5-20251001', 'claude-sonnet-5']
        : [`${vendor}-small`, `${vendor}-large`];
    return {
      name: vendor,
      models: { fast: names[0], balanced: names[1], creative: names[1] },
      complete: async ({ model }: { model: string }) => {
        mockCalls.push({ vendor, key: own?.apiKey, model });
        return {
          model,
          choices: [{ message: { content: 'Words' } }],
          usage: { prompt_tokens: 900, completion_tokens: 100 },
        };
      },
    };
  },
}));
const mockLedger = jest.fn(async () => ({}));
jest.mock('@/lib/prisma', () => {
  const table = new Proxy(
    {},
    {
      get: (_t, method) =>
        method === 'findMany' || method === 'groupBy'
          ? async () => []
          : async () => null,
    }
  );
  const prisma = new Proxy(
    {},
    {
      get: (_t, name) =>
        name === 'pipelineCostLedger'
          ? { create: mockLedger, groupBy: async () => [] }
          : table,
    }
  );
  return { __esModule: true, prisma, default: prisma };
});
jest.mock('@/lib/obsidian/client-knowledge-base', () => ({
  buildContextForGeneration: async () => '',
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { aiContentGenerator } from '@/lib/ai/content-generator';
import { generatorCallResult } from '@/lib/ai/governed-generation';
import { governedCall } from '@/lib/ai/governor';

const context = {
  organizationId: 'org-1',
  userId: 'user-1',
  traceId: 't',
  autonomyLevel: 'manual' as const,
};
const post = { type: 'post', platform: 'linkedin', topic: 'Flood' } as const;
const receiptFor = (
  execute: Parameters<typeof governedCall>[0]['execute'],
  provider: 'anthropic' | 'openai' = 'anthropic'
) =>
  governedCall({
    organizationId: 'org-1',
    brandSlug: 'b',
    runner: 'r',
    provider,
    model: { kind: 'latest' },
    pipelineName: 'p',
    estimate: { inputTokens: 1, outputTokens: 1 },
    mode: 'shadow',
    execute,
  }).then(r => r.receipt);

beforeEach(() => {
  mockCalls.length = 0;
  mockLedger.mockReset();
  jest.spyOn(console, 'info').mockImplementation(() => undefined);
});

it.each(['openai', 'openrouter'])(
  "a user's %s key never receives a Claude model name",
  async provider => {
    await aiContentGenerator.generateContent({ ...post }, context, {
      apiKey: 'users-own',
      provider,
    });
    expect(mockCalls).toEqual([
      { vendor: provider, key: 'users-own', model: `${provider}-large` },
      { vendor: provider, key: 'users-own', model: `${provider}-small` },
      { vendor: provider, key: 'users-own', model: `${provider}-small` },
    ]);
  }
);

it('prices the main text and its variations at their own rates', async () => {
  const receipt = await receiptFor(async () =>
    generatorCallResult(
      await aiContentGenerator.generateContent(
        { ...post },
        context,
        undefined,
        {
          costLedger: 'caller',
        }
      )
    )
  );
  expect(receipt).toMatchObject({
    model: 'claude-sonnet-5',
    inputTokens: 2700,
    outputTokens: 300,
  });
  // Sonnet 0.0028 + two Haiku calls at 0.0014
  expect(receipt.costUsd).toBeCloseTo(0.0056, 6);
});

it('a generation that keeps its own ledger row records what was measured', async () => {
  await aiContentGenerator.generateContent({ ...post }, context);
  await new Promise(resolve => setImmediate(resolve));
  const rows = mockLedger.mock.calls as unknown as [
    { data: Record<string, unknown> },
  ][];
  expect(rows).toHaveLength(1);
  expect(rows[0][0].data).toMatchObject({
    model: 'claude-sonnet-5',
    inputTokens: 2700,
    outputTokens: 300,
  });
  expect(Number(rows[0][0].data.costUsd)).toBeCloseTo(0.0056, 6);
});

it('the receipt names the vendor that was really called', async () => {
  const receipt = await receiptFor(
    async () => ({
      data: 'x',
      inputTokens: 900,
      outputTokens: 100,
      modelId: 'claude-sonnet-5',
      provider: 'anthropic',
    }),
    'openai'
  );
  expect(receipt).toMatchObject({ provider: 'anthropic', costUsd: 0.0028 });
  expect(receipt.provenance.errorClass).toBeUndefined();
});
