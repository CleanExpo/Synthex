/** @jest-environment node */
/**
 * "Apply Improvement" replaces a saved prompt, so the AI must be shown all of
 * that prompt, and an edit made after the suggestion must survive (SYN-1448
 * switches these suggestions on for the first time). The AI and the database
 * are faked; the real route, extractor and optimiser run.
 */
const mockAsked: string[] = [];
jest.mock('@/lib/ai/platform-text', () => ({
  completePlatformText: async ({ prompt }: { prompt: string }) => {
    mockAsked.push(prompt);
    return { content: '{"suggestedPrompt":"Better words"}', model: 'm' };
  },
}));
type Step = { name: string; promptTemplate?: string };
let mockSteps: Step[] = [];
let mockBeforeSave: () => void = () => undefined;
const mockDb = {
  user: { findUnique: async () => ({ organizationId: 'org' }) },
  workflowTemplate: {
    findFirst: async () => ({ id: 't', steps: structuredClone(mockSteps) }),
    updateMany: async (q: {
      where: { steps: { equals: Step[] }; organizationId: string };
      data: { steps: Step[] };
    }) => {
      mockBeforeSave();
      const same =
        q.where.organizationId === 'org' &&
        JSON.stringify(q.where.steps.equals) === JSON.stringify(mockSteps);
      if (same) mockSteps = q.data.steps;
      return { count: same ? 1 : 0 };
    },
  },
  workflowExecution: { findMany: async () => [{ id: 'e' }] },
  stepExecution: {
    findMany: async () => [
      {
        stepIndex: 0,
        stepName: 's',
        stepType: 'ai',
        confidenceScore: 0.4,
        outputData: { content: 'weak' },
      },
    ],
  },
};
jest.mock('@/lib/prisma', () => ({ __esModule: true, prisma: mockDb }));
jest.mock('@/lib/billing/require-entitlement', () => ({
  requireEntitlement: async () => ({ allowed: true }),
}));
jest.mock('@/lib/rate-limit/rate-limiter', () => ({
  withRateLimit: (_r: unknown, h: () => unknown) => h(),
}));
jest.mock('@/lib/security/api-security-checker', () => ({
  APISecurityChecker: {
    check: async () => ({ allowed: true, context: { userId: 'u' } }),
  },
  DEFAULT_POLICIES: {},
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: () => undefined, error: () => undefined },
}));

import { createMockNextRequest } from '../../helpers/mock-request';
import { GET, POST } from '@/app/api/workflows/intelligence/route';

const TEMPLATE = 'ckabcdefghijklmnopqrstuvw';
const LONG = `${'Write about {{topic}}. '.repeat(40)}Never mention price.`;

const suggest = async () => {
  const res = await GET(
    createMockNextRequest({
      url: `http://localhost/api/workflows/intelligence?templateId=${TEMPLATE}`,
    }) as never
  );
  return (await res.json()).analysis.patterns[0];
};
const apply = (basedOn?: string, stepIndex = 0) =>
  POST(
    createMockNextRequest({
      method: 'POST',
      body: {
        templateId: TEMPLATE,
        stepIndex,
        newPrompt: 'Better words',
        basedOn,
      },
    }) as never
  );

const savedKey = process.env.ANTHROPIC_API_KEY;
beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = 'fixture';
  mockAsked.length = 0;
  mockSteps = [{ name: 's', promptTemplate: LONG }, { name: 'other' }];
  mockBeforeSave = () => undefined;
});
afterAll(() => {
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

it('shows the AI the whole saved prompt, not its first 200 characters', async () => {
  const pattern = await suggest();
  expect(pattern.improvementSuggestion).toBe('Better words');
  expect(mockAsked).toHaveLength(1);
  expect(mockAsked[0]).toContain(LONG);
});

it('applies the improvement to the prompt it was written for', async () => {
  const { promptTemplateHash } = await suggest();
  expect((await apply(promptTemplateHash)).status).toBe(200);
  expect(mockSteps).toEqual([
    { name: 's', promptTemplate: 'Better words' },
    { name: 'other' },
  ]);
});

it('applies one to a step that has no prompt yet', async () => {
  mockSteps = [{ name: 's' }];
  const { promptTemplateHash } = await suggest();
  expect((await apply(promptTemplateHash)).status).toBe(200);
  expect(mockSteps[0].promptTemplate).toBe('Better words');
});

it('keeps an edit made to that prompt after the suggestion', async () => {
  const { promptTemplateHash } = await suggest();
  mockSteps[0].promptTemplate = 'My own rewrite';
  expect((await apply(promptTemplateHash)).status).toBe(409);
  expect(mockSteps[0].promptTemplate).toBe('My own rewrite');
});

it('keeps an edit to another step that lands while this one is saving', async () => {
  const { promptTemplateHash } = await suggest();
  mockBeforeSave = () => {
    mockSteps[1].promptTemplate = 'Edited in another tab';
  };
  expect((await apply(promptTemplateHash)).status).toBe(409);
  expect(mockSteps[1].promptTemplate).toBe('Edited in another tab');
  expect(mockSteps[0].promptTemplate).toBe(LONG);
});

it('refuses an improvement that does not say what it was written for', async () => {
  expect((await apply(undefined)).status).toBe(400);
  expect(mockSteps[0].promptTemplate).toBe(LONG);
});
