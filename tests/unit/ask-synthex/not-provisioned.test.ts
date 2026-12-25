/**
 * @jest-environment node
 */
/**
 * POST /api/ask-synthex — honest about the stores it cannot reach.
 *
 * journey_analytics, client_conversations and conversation_events have no
 * model in prisma/schema.prisma. The answer is still built from Prisma-backed
 * sources scoped to auth.clientId, and every response says that journey context
 * was not consulted and that the conversation was not saved.
 */
import { createMockNextRequest } from '@/tests/helpers/mock-request';

const mockPrisma = {
  platformPost: { findMany: jest.fn() },
  clientHealthScore: { findFirst: jest.fn() },
  recommendedAction: { findMany: jest.fn() },
  // Governor control plane + its single ledger receipt (P5 / M10)
  hermesConfig: { findUnique: jest.fn() },
  organization: { findUnique: jest.fn() },
  runnerFlag: { findMany: jest.fn() },
  aPICredential: { findMany: jest.fn() },
  orgBudgetPolicy: { findUnique: jest.fn() },
  pipelineCostLedger: { groupBy: jest.fn(), create: jest.fn() },
};
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: mockPrisma,
  prisma: mockPrisma,
}));

jest.mock('@/lib/auth/with-auth', () => ({
  withAuth:
    (handler: (r: unknown, a: unknown) => unknown) => (request: unknown) =>
      handler(request, { userId: 'user-A', clientId: 'org-A', role: 'owner' }),
}));
jest.mock('@/lib/rate-limit/rate-limiter', () => ({
  withRateLimit: (_req: unknown, fn: () => unknown) => fn(),
}));
// The provider is the faked boundary; the router and Governor run for real.
const mockRoutedCall = jest.fn();
jest.mock('@/lib/ai/providers', () => ({
  resolvePlatformProviderName: () => 'anthropic',
  getAIProvider: () => ({
    models: {
      fast: 'claude-haiku-4-5-20251001',
      balanced: 'claude-sonnet-5',
      premium: 'claude-opus-4-8',
    },
    complete: (...a: unknown[]) => mockRoutedCall(...a),
  }),
}));
jest.mock('@/lib/logger', () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));
jest.mock('@/lib/encryption/api-key-encryption', () => ({
  decryptApiKey: jest.fn(),
}));

function sdkText(text: string) {
  return {
    choices: [{ message: { content: text } }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  };
}
const mockRecordScoreIssued = jest.fn();
jest.mock('@/lib/intelligence/accuracy-ledger', () => ({
  recordScoreIssued: (...a: unknown[]) => mockRecordScoreIssued(...a),
}));

import { POST } from '@/app/api/ask-synthex/route';

beforeEach(() => {
  mockPrisma.platformPost.findMany.mockResolvedValue([]);
  mockPrisma.clientHealthScore.findFirst.mockResolvedValue(null);
  mockPrisma.recommendedAction.findMany.mockResolvedValue([]);
  mockPrisma.hermesConfig.findUnique.mockResolvedValue(null);
  mockPrisma.organization.findUnique.mockResolvedValue({ slug: 'org-a' });
  mockPrisma.runnerFlag.findMany.mockResolvedValue([]);
  mockPrisma.aPICredential.findMany.mockResolvedValue([]);
  mockPrisma.orgBudgetPolicy.findUnique.mockResolvedValue(null);
  mockPrisma.pipelineCostLedger.groupBy.mockResolvedValue([]);
  mockPrisma.pipelineCostLedger.create.mockResolvedValue({ id: 'l1' });
  jest.spyOn(console, 'info').mockImplementation(() => undefined);
  mockRoutedCall.mockResolvedValue(sdkText('Post on Tuesdays.'));
  mockRecordScoreIssued.mockResolvedValue({
    recorded: false,
    reason: 'FEATURE_NOT_PROVISIONED',
    table: 'score_accuracy_events',
  });
});

function ask(question = 'When should I post?') {
  return POST(
    createMockNextRequest({
      method: 'POST',
      url: 'http://localhost/api/ask-synthex',
      body: { question },
    }) as never
  );
}

describe('POST /api/ask-synthex — not-provisioned stores', () => {
  it('answers, scoped to auth.clientId, and declares journey + conversation log unavailable', async () => {
    const res = await POST(
      createMockNextRequest({
        method: 'POST',
        url: 'http://localhost/api/ask-synthex',
        body: { question: 'When should I post?' },
      }) as never
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.answer).toBe('Post on Tuesdays.');
    expect(json.notProvisioned.journeyAnalytics).toEqual({
      available: false,
      reason: expect.stringMatching(/journey_analytics/),
    });
    expect(json.notProvisioned.conversationLog).toEqual({
      available: false,
      reason: expect.stringMatching(/client_conversations.*not saved/),
    });
    expect(json.sources.map((s: { table: string }) => s.table)).not.toContain(
      'journey_analytics'
    );
    expect(
      mockPrisma.platformPost.findMany.mock.calls[0][0].where.connection
    ).toEqual({ organizationId: 'org-A' });
  });
});

describe('POST /api/ask-synthex — an empty answer moves up a tier', () => {
  it('names the tier that answered and bills both attempts at their own rate', async () => {
    const used = (text: string) => ({
      choices: [{ message: { content: text } }],
      usage: { prompt_tokens: 900, completion_tokens: 100 },
    });
    mockRoutedCall
      .mockResolvedValueOnce(used(''))
      .mockResolvedValueOnce(used('Post on Tuesdays.'));
    const res = await ask('My post count?');
    expect((await res.json()).model).toBe('sonnet');
    const { data } = mockPrisma.pipelineCostLedger.create.mock.calls[0][0];
    expect(data).toMatchObject({
      model: 'claude-sonnet-5',
      inputTokens: 1800,
      outputTokens: 200,
    });
    // Haiku 0.0014 + Sonnet 0.0028
    expect(Number(data.costUsd)).toBeCloseTo(0.0042, 6);
  });
});

describe('POST /api/ask-synthex — failures are not answers', () => {
  it('a failed data read is an error, not "0 posts / limited data"', async () => {
    mockPrisma.platformPost.findMany.mockRejectedValue(new Error('db down'));
    const res = await ask();
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.answered).toBe(false);
    expect(json.answer).toBeUndefined();
    expect(mockRoutedCall).not.toHaveBeenCalled();
  });

  it('an AI failure is a 502 with answered:false, not a 200 apology', async () => {
    mockRoutedCall.mockRejectedValue(new Error('upstream'));
    const res = await ask();
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.answered).toBe(false);
    expect(json.answer).toBeUndefined();
  });

  it('reports the unrecorded score ledger write for a predictive answer', async () => {
    mockRoutedCall.mockResolvedValue(sdkText('You will likely see growth.'));
    const res = await ask();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.answered).toBe(true);
    expect(mockRecordScoreIssued).toHaveBeenCalled();
    expect(json.notProvisioned.scoreLedger).toEqual({
      available: false,
      reason: expect.stringMatching(/score_accuracy_events/),
    });
  });
});
