/**
 * Unit tests — Onboarding Generate Plan route /api/onboarding/generate-plan (SYN-23)
 *
 * Covers the validation ladder and what happens when the AI gives no usable plan:
 *  - 401 when unauthenticated
 *  - 400 when the body fails the Zod enum schema
 *  - 200 with a full MarketingPlan on valid input, persisted org-scoped to
 *    OnboardingProgress.goalsData via upsert
 *  - AI failure or an unusable answer → 503, nothing saved, no stock plan
 *    (SYN-1458; provider is mocked, no real LLM call)
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const getAuthUserMock = jest.fn();
jest.mock('@/lib/supabase-server', () => ({
  getAuthUser: (...a: unknown[]) => getAuthUserMock(...a),
}));

// The generate-plan service resolves the provider via this factory. Mocking it
// here controls both the service and (transitively) the route. No real LLM.
const mockComplete = jest.fn();
jest.mock('@/lib/ai/providers', () => ({
  getAIProvider: () => ({
    name: 'OpenAI',
    models: { premium: 'gpt-4o' },
    complete: mockComplete,
  }),
}));

const orgFindFirst = jest.fn();
const progressUpsert = jest.fn();
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  prisma: {
    organization: {
      findFirst: (...a: unknown[]) => orgFindFirst(...a),
    },
    onboardingProgress: {
      upsert: (...a: unknown[]) => progressUpsert(...a),
    },
  },
}));

import { POST } from '@/app/api/onboarding/generate-plan/route';
import { logger } from '@/lib/logger';

// ── Fixtures ────────────────────────────────────────────────────────────────

const VALID_ANSWERS = {
  businessType: 'service',
  primaryGoal: 'leads',
  targetAudience: 'local',
  contentVolume: 'moderate',
  budgetTier: 'starter',
  biggestChallenge: 'time',
};

const AI_PLAN = {
  headline: 'Local Leads Engine for Your Service Business',
  summary:
    'A focused 90-day plan. It builds local trust. Success is a steady lead flow.',
  platforms: [
    {
      name: 'Facebook',
      priority: 'primary',
      reason: 'Strong local community reach',
      contentTypes: ['Before/after', 'Reviews', 'Offers'],
      frequency: '3x/week',
    },
    {
      name: 'Instagram',
      priority: 'secondary',
      reason: 'Visual proof of work',
      contentTypes: ['Reels', 'Stories', 'Carousels'],
      frequency: '2x/week',
    },
  ],
  contentPillars: [
    {
      name: 'Trust',
      description: 'Show credibility',
      examples: ['Reviews', 'Certifications', 'Guarantees'],
    },
    {
      name: 'Education',
      description: 'Answer questions',
      examples: ['FAQs', 'Tips', 'Guides'],
    },
    {
      name: 'Proof',
      description: 'Show results',
      examples: ['Before/after', 'Case studies', 'Testimonials'],
    },
  ],
  thirtyDayActions: [
    'Claim and optimise your Google Business Profile',
    'Collect five new customer reviews',
    'Publish two before/after posts per week',
    'Set up a lead capture form',
    'Batch a month of content in one session',
  ],
  metrics: [
    { name: 'New leads', target: '15-25 per month' },
    { name: 'Review count', target: '+10 in 90 days' },
    { name: 'Engagement rate', target: '3-5%' },
  ],
  estimatedTimePerWeek: '3-4 hours',
};

function completionWith(content: string) {
  return { choices: [{ message: { content } }] };
}

function makeRequest(body: unknown) {
  return { json: async () => body } as unknown as Parameters<typeof POST>[0];
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe('POST /api/onboarding/generate-plan', () => {
  beforeEach(() => {
    getAuthUserMock.mockResolvedValue({ id: 'user-1' });
    orgFindFirst.mockResolvedValue(null);
    progressUpsert.mockReset().mockResolvedValue({});
    mockComplete
      .mockReset()
      .mockResolvedValue(completionWith(JSON.stringify(AI_PLAN)));
    jest.mocked(logger.error).mockClear();
  });

  it('returns 401 when unauthenticated', async () => {
    getAuthUserMock.mockResolvedValueOnce(null);

    const res = await POST(makeRequest(VALID_ANSWERS));

    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe('Unauthorised');
    expect(mockComplete).not.toHaveBeenCalled();
  });

  it('returns 400 with details when the body fails the enum schema', async () => {
    const res = await POST(
      makeRequest({ ...VALID_ANSWERS, businessType: 'invalid-type' })
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Invalid request');
    expect(Array.isArray(json.details)).toBe(true);
    expect(mockComplete).not.toHaveBeenCalled();
  });

  it('returns 200 with a full MarketingPlan and persists org-scoped goalsData', async () => {
    orgFindFirst.mockResolvedValueOnce({ id: 'org-1' });

    const res = await POST(makeRequest(VALID_ANSWERS));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(AI_PLAN);

    // Org-scoped persistence: upsert keyed by this user's org, never a bare id.
    const goalsData = { answers: VALID_ANSWERS, plan: AI_PLAN };
    expect(progressUpsert.mock.calls).toEqual([
      [
        {
          where: {
            userId_organizationId: {
              userId: 'user-1',
              organizationId: 'org-1',
            },
          },
          create: {
            userId: 'user-1',
            organizationId: 'org-1',
            goalsData,
            completedStages: [],
            requiredProviders: [],
            selectedPlatforms: [],
          },
          update: { goalsData },
        },
      ],
    ]);
  });

  /** `logged` is the whole reason written to the log, so an answer never is. */
  async function expectRefusedAndNothingSaved(logged: unknown) {
    orgFindFirst.mockResolvedValue({ id: 'org-1' });
    const res = await POST(makeRequest(VALID_ANSWERS));
    expect(await res.json()).toEqual({
      error: 'Could not generate your plan right now. Please try again.',
    });
    expect(res.status).toBe(503);
    expect(progressUpsert).not.toHaveBeenCalled();
    expect(jest.mocked(logger.error).mock.calls).toEqual([
      ['AI marketing plan generation failed', { error: logged }],
    ]);
  }

  it('says so and saves nothing when the AI provider fails', async () => {
    mockComplete.mockRejectedValueOnce(new Error('provider timeout'));
    await expectRefusedAndNothingSaved('Error: provider timeout');
  });

  const NOT_JSON = 'the answer was not JSON';
  it.each([
    ['', NOT_JSON],
    ['Sorry, I cannot help with that.', NOT_JSON],
    ['{"headline":"Cut o', NOT_JSON],
    ['[]', 'unusable fields: '],
    ['null', 'unusable fields: '],
  ])(
    'says so and saves nothing when the AI answers %p',
    async (answer, logged) => {
      mockComplete.mockResolvedValueOnce(completionWith(answer));
      await expectRefusedAndNothingSaved(logged);
    }
  );

  // The plan page shows every part of a plan, so each one is spoilt in turn,
  // wherever it sits in its list.
  const partsOf = (value: unknown, path: string[] = []): string[][] => [
    ...(path.length ? [path] : []),
    ...(value && typeof value === 'object'
      ? Object.entries(value).flatMap(([k, v]) => partsOf(v, [...path, k]))
      : []),
  ];
  const spoil = (path: string[], value: unknown) => {
    const plan = JSON.parse(JSON.stringify(AI_PLAN));
    const last = path[path.length - 1];
    const parent = path.slice(0, -1).reduce((at, k) => at[k], plan);
    parent[last] = value;
    return plan;
  };
  it.each(partsOf(AI_PLAN).map(path => [path.join('.'), path] as const))(
    'refuses a plan when %s is missing, blank or the wrong shape',
    async (name, path) => {
      // A number is a fair target ("20"), and nowhere else.
      const number = name.endsWith('.target') ? [] : [7];
      for (const bad of [undefined, null, '', ' ', [], {}, true, ...number]) {
        jest.mocked(logger.error).mockClear();
        mockComplete.mockResolvedValueOnce(
          completionWith(JSON.stringify(spoil(path, bad)))
        );
        await expectRefusedAndNothingSaved(
          expect.stringMatching(
            new RegExp(`^unusable fields: (${path[0]}[\\w.]*(, |$))+$`)
          )
        );
      }
    }
  );

  it('refuses a priority the page does not know', async () => {
    mockComplete.mockResolvedValueOnce(
      completionWith(
        JSON.stringify(spoil(['platforms', '1', 'priority'], 'maybe'))
      )
    );
    await expectRefusedAndNothingSaved('unusable fields: platforms.1.priority');
  });

  const [platform] = AI_PLAN.platforms;
  const [pillar] = AI_PLAN.contentPillars;
  it('accepts harmless differences and trims long lists', async () => {
    const many = <T>(x: T) => Array.from({ length: 7 }, () => x);
    mockComplete.mockResolvedValueOnce(
      completionWith(
        '```json\n' +
          JSON.stringify({
            ...AI_PLAN,
            platforms: many({ ...platform, priority: 'Primary' }),
            contentPillars: many(pillar),
            thirtyDayActions: many('Ask for a review'),
            metrics: many({ name: 'New leads', target: 20 }),
          }) +
          '\n```'
      )
    );
    const res = await POST(makeRequest(VALID_ANSWERS));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ...AI_PLAN,
      platforms: Array(3).fill(platform),
      contentPillars: Array(3).fill(pillar),
      thirtyDayActions: Array(5).fill('Ask for a review'),
      metrics: Array(3).fill({ name: 'New leads', target: '20' }),
    });
  });

  it.each(['```', '```JSON', '``` json'])(
    'reads a plan wrapped in a %s fence',
    async fence => {
      mockComplete.mockResolvedValueOnce(
        completionWith([fence, JSON.stringify(AI_PLAN), '```'].join('\n'))
      );
      const res = await POST(makeRequest(VALID_ANSWERS));
      expect(await res.json()).toEqual(AI_PLAN);
    }
  );

  it('leaves room for a full plan, so a good answer is not cut off', async () => {
    await POST(makeRequest(VALID_ANSWERS));
    expect(mockComplete.mock.calls[0][0].max_tokens).toBe(2500);
  });
});
