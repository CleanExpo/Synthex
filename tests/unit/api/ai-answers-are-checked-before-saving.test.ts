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
  awardListing: { findFirst: jest.fn(), updateMany: jest.fn() },
};
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  prisma: mockPrisma,
  default: mockPrisma,
}));
// Who may write to a comment is content-access.test.ts's subject.
const mockSaveComment = jest.fn();
jest.mock('@/lib/content/comment-sentiment', () => ({
  saveCommentSentiment: (...args: unknown[]) => mockSaveComment(...args),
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
  mockSaveComment.mockResolvedValue(true);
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
      mockSaveComment.mock.calls as [
        string,
        string,
        string,
        { sentiment: string },
      ][]
    ).map(([, id, , result]) => [id, result.sentiment]),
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

it.each([
  ['neutral', 20],
  ['mixed', -50],
  ['negative', -1],
])('keeps the AI answer when %s is scored %i', async (sentiment, s) => {
  const out = await score([ok, { ...ok, index: 1, sentiment, score: s }]);
  expect(out.scorer).toBe('claude-haiku');
  expect(out.comments[1]).toEqual(['c2', sentiment]);
});

const ok = { index: 0, sentiment: 'positive', score: 80, confidence: 1 };
it.each([
  ['blank rows', [{}, {}]],
  ['a missing row', [ok]],
  ['no rows', []],
  ['the same row twice', [ok, ok]],
  ['a made-up label', [ok, { ...ok, index: 1, sentiment: 'happy' }]],
  ...(
    [
      ['positive', -95],
      ['positive', 0],
      ['negative', 40],
      ['negative', 0],
      ['neutral', 90],
      ['neutral', -21],
      ['mixed', 100],
      ['mixed', -51],
    ] as const
  ).map(([sentiment, s]): [string, unknown[]] => [
    `${sentiment} scored ${s}`,
    [ok, { ...ok, index: 1, sentiment, score: s }],
  ]),
  ['a score that is not a number', [ok, { ...ok, index: 1, score: 'high' }]],
])('falls back to the rules, and says so, for %s', async (_name, rows) => {
  const out = await score(rows);
  expect(out.status).toBe(200);
  expect(out.scorer).toBe('rule-based');
  expect(out.comments).toEqual(right);
  expect(Number.isFinite(out.body.summary.avgScore)).toBe(true);
});

/** One award row. `during` runs while the AI is still answering. */
const nominateWith = async (
  existing: string | null,
  answer: string,
  during?: (award: { nominationDraft: string | null }) => void
) => {
  const award = { id: 'a1', userId: 'u', nominationDraft: existing };
  mockPrisma.awardListing.findFirst.mockImplementation(async () => ({
    name: 'A',
    category: 'C',
    organizer: 'O',
    ...award,
  }));
  mockPrisma.awardListing.updateMany.mockImplementation(
    async ({ where, data }) => {
      const same = Object.entries(where).every(
        ([k, v]) => award[k as keyof typeof award] === v
      );
      if (same) Object.assign(award, data);
      return { count: same ? 1 : 0 };
    }
  );
  mockAnswer.mockImplementation(async () => {
    during?.(award);
    return answer;
  });
  const res = await nominate(
    createMockNextRequest({
      method: 'POST',
      body: { brand: { canonicalName: 'B', description: 'D' } },
    }) as never,
    { params: Promise.resolve({ id: 'a1' }) }
  );
  return {
    saved: (await res.json()).saved,
    draft: award.nominationDraft,
  };
};

it('keeps the saved nomination when AI gives nothing usable', async () => {
  const out = await nominateWith('My careful draft', '{"title":"T","body":""}');
  expect(out).toEqual({ saved: false, draft: 'My careful draft' });
});

it('saves a real answer, and the template when there was no draft', async () => {
  const real = '{"title":"T","body":"New words"}';
  expect(await nominateWith('My careful draft', real)).toEqual({
    saved: true,
    draft: 'New words',
  });
  expect((await nominateWith(null, 'nothing')).draft).toContain('B is proud');
});

it.each(['nothing', '{"title":"T","body":"Slow words"}'])(
  'a slow answer never replaces a draft saved while it was being written',
  async answer => {
    const out = await nominateWith(null, answer, award => {
      award.nominationDraft = 'Saved from another tab';
    });
    expect(out).toEqual({ saved: false, draft: 'Saved from another tab' });
  }
);
