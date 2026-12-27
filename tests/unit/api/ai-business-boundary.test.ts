/** @jest-environment node */
/**
 * Which business a generation belongs to (SYN-1448). A suspended or closed
 * business generates nothing, by any of the three ways in, and an answer made
 * for one business is never handed back after the user switches to another.
 * The real lookup, replay store and routes run; the database, the queue and
 * the generator are faked.
 */
const mockOrgs: Record<string, string> = { a: 'active', b: 'active' };
let mockUser: Record<string, unknown> = {};
const mockDb = {
  user: { findUnique: async () => mockUser },
  organization: {
    findUnique: async ({ where }: { where: { id: string } }) =>
      mockOrgs[where.id] ? { status: mockOrgs[where.id] } : null,
    findFirst: async () => null,
  },
  businessOwnership: { findUnique: async () => ({ isActive: true }) },
  orgBudgetPolicy: { findUnique: async () => null },
  hermesConfig: { findUnique: async () => null },
};
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  prisma: mockDb,
  default: mockDb,
  ...mockDb,
}));
const mockMade: Array<string | undefined> = [];
jest.mock('@/lib/ai/content-generator', () => ({
  aiContentGenerator: {
    generateContent: async (r: { orgId?: string }) => {
      mockMade.push(r.orgId);
      return { content: `for ${r.orgId}`, variations: [], metadata: {} };
    },
    batchGenerate: async (rs: Array<{ orgId?: string }>) =>
      rs.map(r => {
        mockMade.push(r.orgId);
        return { content: `for ${r.orgId}` };
      }),
    generateContentCalendar: async (
      ...a: [number, string[], number, { organizationId: string }]
    ) => {
      mockMade.push(a[3].organizationId);
      return new Map();
    },
  },
}));
const mockJobs = new Map<string, Record<string, unknown>>();
jest.mock('@/lib/queue', () => ({
  enqueue: async (_t: string, data: unknown) => {
    const id = `job-${mockJobs.size + 1}`;
    const job = { id, status: 'completed', data, result: { id } };
    mockJobs.set(id, job);
    return job;
  },
  getJob: (id: string) => mockJobs.get(id),
  recoverJobsFromRedis: async () => undefined,
  registerHandler: () => undefined,
  JobTypes: { CALENDAR_GENERATION: 'calendar:generation' },
}));
jest.mock('@/lib/services/client-branded-content', () => ({
  ClientBrandedContentService: {
    generate: async () => {
      throw new Error('no brand profile');
    },
  },
}));
jest.mock('@/lib/ai/api-credential-injector', () => ({
  getUserAICredentials: async () => null,
}));
jest.mock('@/lib/middleware/rate-limiter', () => ({
  withRateLimit: (_r: unknown, h: () => unknown) => h(),
  UsageTracker: { track: async () => undefined },
}));
jest.mock('@/lib/middleware/require-api-key', () => ({
  requireApiKey: (_r: unknown, h: (id: string) => unknown) => h('u'),
}));
jest.mock('@/lib/auth/jwt-utils', () => ({
  getUserIdFromRequestOrCookies: async () => 'u',
}));
jest.mock('@/lib/auth/monitoring', () => ({
  authMonitor: { trackEvent: () => undefined },
}));
jest.mock('@/lib/scoring/visibility-score', () => ({
  calculateVisibilityScore: async () => undefined,
}));
jest.mock('@/lib/logger', () => ({
  logger: {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  },
}));

import {
  GET as calendarNow,
  POST as generate,
} from '@/app/api/ai/generate-content/route';
import {
  GET as pollCalendar,
  POST as queueCalendar,
} from '@/app/api/ai/calendar-jobs/route';

const request = (url: string, body?: unknown) =>
  ({
    url: `http://localhost${url}`,
    cookies: { get: () => ({ value: 't' }) },
    headers: { get: () => 'Bearer t' },
    json: async () => body,
  }) as never;

const workIn = (id: string | null) => {
  mockUser = {
    isMultiBusinessOwner: true,
    activeOrganizationId: id,
    organizationId: id && 'a',
  };
};
const post = (key?: string) =>
  generate(
    request('/', { platform: 'twitter', topic: 'News', idempotencyKey: key })
  );
const batch = (key?: string) =>
  generate(
    request('/', {
      platform: 'twitter',
      batchRequests: [{ platform: 'twitter', topic: 'News' }],
      idempotencyKey: key,
    })
  );
const queue = (key?: string) =>
  queueCalendar(
    request('/', {
      days: 1,
      platforms: ['twitter'],
      postsPerDay: 1,
      idempotencyKey: key,
    })
  );
const now = () =>
  calendarNow(request('/?days=1&platforms=twitter&postsPerDay=1'));
const poll = (id: string) => pollCalendar(request(`/?id=${id}`));

const savedKey = process.env.ANTHROPIC_API_KEY;
beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = 'fixture';
  mockOrgs.a = mockOrgs.b = 'active';
  mockMade.length = 0;
  mockJobs.clear();
  workIn('a');
});
afterAll(() => {
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

describe.each(['suspended', 'deleted'])('a %s business', status => {
  it.each([
    ['a post', post],
    ['a batch', batch],
    ['a calendar', now],
    ['a queued calendar', queue],
  ])('is refused %s, and nothing is made', async (_name, ask) => {
    mockOrgs.a = status;
    const res = await ask();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('Business unavailable');
    expect(mockMade).toEqual([]);
    expect(mockJobs.size).toBe(0);
  });

  it('is refused a calendar it queued earlier', async () => {
    const { jobId } = await (await queue()).json();
    mockOrgs.a = status;
    expect((await poll(jobId)).status).toBe(403);
  });
});

it('a user with no business at all still carries on, as before', async () => {
  workIn(null);
  expect((await post()).status).toBe(200);
  expect((await now()).status).toBe(200);
  expect((await queue()).status).toBe(202);
  expect(mockMade).toEqual([undefined, 'system']);
});

it.each([
  ['post', post, 'weekly-post-1'],
  ['batch', batch, 'weekly-batch-1'],
])(
  'a repeated %s is replayed in the same business and made afresh in another',
  async (_name, ask, key) => {
    await ask(key);
    expect((await ask(key)).headers.get('Idempotent-Replay')).toBe('true');
    expect(mockMade).toEqual(['a']);
    workIn('b');
    const inB = await ask(key);
    expect(inB.headers.get('Idempotent-Replay')).toBeNull();
    expect(JSON.stringify(await inB.json())).toContain('for b');
    expect(mockMade).toEqual(['a', 'b']);
  }
);

it('a queued calendar stays with the business it was made for', async () => {
  const inA = await (await queue('weekly-cal-1')).json();
  expect((await (await queue('weekly-cal-1')).json()).jobId).toBe(inA.jobId);
  expect((await poll(inA.jobId)).status).toBe(200);
  workIn('b');
  const inB = await (await queue('weekly-cal-1')).json();
  expect(inB.jobId).not.toBe(inA.jobId);
  expect((await poll(inA.jobId)).status).toBe(404);
  expect((await poll(inB.jobId)).status).toBe(200);
});

it('a failed business lookup does not leave the key stuck', async () => {
  const real = mockDb.organization.findUnique;
  mockDb.organization.findUnique = async () => {
    throw new Error('database blip');
  };
  expect((await queue('weekly-cal-2')).status).toBe(500);
  mockDb.organization.findUnique = real;
  expect((await queue('weekly-cal-2')).status).toBe(202);
});
