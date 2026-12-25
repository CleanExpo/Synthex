/** @jest-environment node */
/**
 * What a model answers is checked before it is saved: each comment gets its
 * own score or the rules' score, and a stand-in template never replaces a
 * nomination the user already has. The AI call and the database are faked.
 */
const mockAnswer = jest.fn();
jest.mock('@/lib/ai/platform-text', () => ({
  completePlatformText: async () => ({
    content: await mockAnswer(),
    model: 'claude-haiku',
  }),
}));
const mockPrisma = {
  sentimentAnalysis: { createMany: jest.fn() },
  contentComment: { update: jest.fn() },
  awardListing: { findFirst: jest.fn(), update: jest.fn() },
};
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  prisma: mockPrisma,
  default: mockPrisma,
}));
jest.mock('@/lib/rate-limit/rate-limiter', () => ({
  withRateLimit: (_r: unknown, h: () => unknown) => h(),
}));
jest.mock('@/lib/middleware/require-api-key', () => ({
  requireApiKey: (_r: unknown, h: () => unknown) => h(),
}));
jest.mock('@/lib/security/api-security-checker', () => ({
  APISecurityChecker: {
    check: async () => ({ allowed: true, context: { userId: 'u' } }),
  },
  DEFAULT_POLICIES: {},
}));
jest.mock('@/lib/auth/jwt-utils', () => ({
  getUserIdFromRequestOrCookies: async () => 'u',
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { createMockNextRequest } from '../../helpers/mock-request';
import { POST as scoreBatch } from '@/app/api/ai-content/sentiment/batch/route';
import { POST as nominate } from '@/app/api/awards/[id]/generate-nomination/route';

const saved = process.env.ANTHROPIC_API_KEY;
beforeEach(() => {
  jest.clearAllMocks();
  // The Jest config resets implementations between tests.
  mockPrisma.sentimentAnalysis.createMany.mockResolvedValue({ count: 2 });
  mockPrisma.contentComment.update.mockResolvedValue({});
  mockPrisma.awardListing.update.mockResolvedValue({});
  process.env.ANTHROPIC_API_KEY = 'fixture';
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = saved;
});

const score = async (rows: unknown) => {
  mockAnswer.mockResolvedValue(JSON.stringify(rows));
  const res = await scoreBatch(
    createMockNextRequest({
      method: 'POST',
      body: {
        updateComments: true,
        items: [
          { text: 'good', contentType: 'comment', contentId: 'c1' },
          { text: 'bad', contentType: 'comment', contentId: 'c2' },
        ],
      },
    }) as never
  );
  const [[{ data }]] = mockPrisma.sentimentAnalysis.createMany.mock
    .calls as unknown as [[{ data: Array<{ model: string }> }]];
  return {
    status: res.status,
    body: await res.json(),
    scorer: data[0].model,
    comments: (
      mockPrisma.contentComment.update.mock.calls as unknown as [
        { where: { id: string }; data: { sentiment: string } },
      ][]
    ).map(([u]) => [u.where.id, u.data.sentiment]),
  };
};
const right = [
  ['c1', 'positive'],
  ['c2', 'negative'],
];

it('matches answers to comments by index, and keeps a confidence of zero', async () => {
  const out = await score([
    { index: 1, sentiment: 'negative', score: -80, confidence: 0 },
    { index: 0, sentiment: 'positive', score: 80, confidence: 1 },
  ]);
  expect(out.comments).toEqual(right);
  expect(out.scorer).toBe('claude-haiku');
  expect(out.body.summary.avgConfidence).toBe(0.5);
});

const ok = { index: 0, sentiment: 'positive', score: 80, confidence: 1 };
it.each([
  ['blank rows', [{}, {}]],
  ['a missing row', [ok]],
  ['no rows', []],
  ['the same row twice', [ok, ok]],
  ['a made-up label', [ok, { ...ok, index: 1, sentiment: 'happy' }]],
  ['a score that is not a number', [ok, { ...ok, index: 1, score: 'high' }]],
])('falls back to the rules, and says so, for %s', async (_name, rows) => {
  const out = await score(rows);
  expect(out.status).toBe(200);
  expect(out.scorer).toBe('rule-based');
  expect(out.comments).toEqual(right);
  expect(Number.isFinite(out.body.summary.avgScore)).toBe(true);
});

const nominateWith = async (existing: string | null, answer: string) => {
  mockPrisma.awardListing.findFirst.mockResolvedValue({
    name: 'A',
    category: 'C',
    organizer: 'O',
    nominationDraft: existing,
  });
  mockAnswer.mockResolvedValue(answer);
  const res = await nominate(
    createMockNextRequest({
      method: 'POST',
      body: { brand: { canonicalName: 'B', description: 'D' } },
    }) as never,
    { params: Promise.resolve({ id: 'a1' }) }
  );
  return {
    body: await res.json(),
    writes: mockPrisma.awardListing.update.mock.calls.length,
  };
};

it('keeps the saved nomination when AI gives nothing usable', async () => {
  const out = await nominateWith('My careful draft', '{"title":"T","body":""}');
  expect(out.writes).toBe(0);
  expect(out.body.saved).toBe(false);
});

it('saves a real answer, and the template when there was no draft', async () => {
  const real = '{"title":"T","body":"New words"}';
  expect((await nominateWith('My careful draft', real)).writes).toBe(1);
  mockPrisma.awardListing.update.mockClear();
  expect((await nominateWith(null, 'nothing')).writes).toBe(1);
});
