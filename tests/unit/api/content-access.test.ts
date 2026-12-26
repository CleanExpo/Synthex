/** @jest-environment node */
/**
 * Comments, shares and sentiment scores stay inside the business that owns
 * the content.
 *
 * SEAM: the route handlers, over a small in-memory set of tables.
 * Catches: a route that skips the ownership rule, or applies it differently.
 * Misses: what a real Postgres would do with the same filters.
 */

type Row = Record<string, unknown>;
interface Filter {
  [field: string]: unknown;
}

const tables: Record<string, Row[]> = {};

/** Enough of Prisma's filter language for these routes. Unknown = throw. */
function matches(row: Row, where: Filter = {}): boolean {
  return Object.entries(where).every(([field, want]) => {
    if (want === undefined) return true;
    if (field === 'OR') return (want as Filter[]).some(w => matches(row, w));
    if (field === 'AND') return (want as Filter[]).every(w => matches(row, w));
    const have = row[field] ?? null;
    if (want === null || typeof want !== 'object') return have === want;
    if ('gt' in want) return have !== null && have! > (want as Row).gt!;
    if ('in' in want) return ((want as Row).in as unknown[]).includes(have);
    if (field === 'campaign') return matches(have as Row, want as Filter);
    throw new Error(`filter not modelled: ${field}`);
  });
}

type Args = { where?: Filter; data?: Row };
const table = (name: string) => ({
  findFirst: jest.fn(),
  findUnique: jest.fn(),
  findMany: jest.fn(),
  count: jest.fn(),
  create: jest.fn(),
  createMany: jest.fn(),
  update: jest.fn(),
  updateMany: jest.fn(),
  install() {
    const rows = () => tables[name] ?? (tables[name] = []);
    const find = (a: Args = {}) => rows().filter(r => matches(r, a.where));
    this.findFirst.mockImplementation(async (a: Args) => find(a)[0] ?? null);
    this.findUnique.mockImplementation(async (a: Args) => find(a)[0] ?? null);
    this.findMany.mockImplementation(async (a: Args) => find(a));
    this.count.mockImplementation(async (a: Args) => find(a).length);
    this.create.mockImplementation(async (a: Args) => {
      const row = { id: `${name}-${rows().length + 1}`, ...a.data };
      rows().push(row);
      return row;
    });
    this.createMany.mockResolvedValue({ count: 1 });
    const change = (a: Args) => find(a).map(r => Object.assign(r, a.data));
    this.update.mockImplementation(async (a: Args) => change(a)[0]);
    this.updateMany.mockImplementation(async (a: Args) => ({
      count: change(a).length,
    }));
  },
});

const NAMES = [
  'user',
  'organization',
  'campaign',
  'project',
  'calendarPost',
  'post',
  'contentShare',
  'contentComment',
  'sentimentAnalysis',
  'teamNotification',
  'auditLog',
] as const;
const mockPrisma = Object.fromEntries(
  NAMES.map(name => [name, table(name)])
) as Record<(typeof NAMES)[number], ReturnType<typeof table>> & {
  $transaction?: unknown;
};
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  prisma: mockPrisma,
  default: mockPrisma,
}));

let caller = 'owner';
jest.mock('@/lib/auth/jwt-utils', () => ({
  getUserIdFromRequestOrCookies: async () => caller,
}));
jest.mock('@/lib/security/api-security-checker', () => ({
  APISecurityChecker: {
    check: async () => ({ allowed: true, context: { userId: caller } }),
  },
  DEFAULT_POLICIES: {},
}));
jest.mock('@/lib/rate-limit/rate-limiter', () => ({
  withRateLimit: (_r: unknown, h: () => unknown) => h(),
}));
jest.mock('@/lib/rate-limit', () => ({
  writeDefault: (_r: unknown, h: () => unknown) => h(),
}));
jest.mock('@/lib/middleware/api-rate-limit', () => ({
  aiGeneration: (_r: unknown, h: () => unknown) => h(),
}));
jest.mock('@/lib/middleware/require-api-key', () => ({
  requireApiKey: (_r: unknown, h: () => unknown) => h(),
}));
jest.mock('@/lib/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));
// The model. `duringScoring` runs while it is "thinking".
let answer: unknown;
let duringScoring: () => void = () => undefined;
const reply = async () => {
  duringScoring();
  return JSON.stringify(answer);
};
jest.mock('@/lib/ai/platform-text', () => ({
  completePlatformText: async () => ({ content: await reply(), model: 'm' }),
}));
jest.mock('@/lib/ai/platform-keys', () => ({ hasPlatformAIKey: () => true }));
jest.mock('@/lib/ai/route-governance', () => ({
  ...jest.requireActual('@/lib/ai/route-governance'),
  resolveGovernorScope: async () => null,
}));
jest.mock('@/lib/ai/api-credential-injector', () => ({
  hasAIAccess: async () => true,
  resolveAIProvider: async () => ({
    name: 'anthropic',
    models: { balanced: 'm' },
    complete: async () => ({
      choices: [{ message: { content: await reply() } }],
    }),
  }),
}));

import { createMockNextRequest } from '../../helpers/mock-request';
import * as comments from '@/app/api/comments/route';
import * as contentComments from '@/app/api/content/comments/route';
import * as contentShare from '@/app/api/content/share/route';
import * as shares from '@/app/api/shares/route';
import * as single from '@/app/api/ai-content/sentiment/route';
import * as batch from '@/app/api/ai-content/sentiment/batch/route';

type Handler = (request: never) => Promise<Response>;
const call = (handler: unknown, method: string, query = '', body?: object) =>
  (handler as Handler)(
    createMockNextRequest({
      method,
      url: `http://localhost/api/x${query}`,
      body,
    }) as never
  );

const CAMPAIGN = { contentType: 'campaign', contentId: 'camp' };
const comment = () => tables.contentComment[0];

beforeEach(() => {
  for (const name of NAMES) {
    tables[name] = [];
    mockPrisma[name].install();
  }
  mockPrisma.$transaction = (run: (tx: unknown) => unknown) => run(mockPrisma);
  tables.organization = [
    { id: 'org-a', status: 'active' },
    { id: 'org-b', status: 'active' },
  ];
  tables.user = [
    { id: 'owner', name: 'Owner', organizationId: 'org-a' },
    { id: 'colleague', name: 'Colleague', organizationId: 'org-a' },
    { id: 'outsider', name: 'Outsider', organizationId: 'org-b' },
  ];
  tables.campaign = [{ id: 'camp', userId: 'owner', organizationId: 'org-a' }];
  tables.contentComment = [
    {
      id: 'c1',
      ...CAMPAIGN,
      content: 'I love this',
      parentId: null,
      authorId: 'owner',
      mentions: [],
      isResolved: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  caller = 'owner';
  duringScoring = () => undefined;
  answer = { sentiment: 'positive', score: 80, confidence: 0.9 };
});

const LIST = '?contentType=campaign&contentId=camp';
const share = (over: Row = {}) =>
  tables.contentShare.push({
    ...CAMPAIGN,
    sharedWithUserId: 'outsider',
    permission: 'view',
    expiresAt: null,
    ...over,
  });

describe('/api/content/comments', () => {
  it.each(['owner', 'colleague'])('lets the %s read', async who => {
    caller = who;
    const res = await call(contentComments.GET, 'GET', LIST);
    expect(res.status).toBe(200);
    expect((await res.json()).comments).toHaveLength(1);
  });

  it('shows an outsider nothing', async () => {
    caller = 'outsider';
    const res = await call(contentComments.GET, 'GET', LIST);
    expect(res.status).toBe(404);
    expect(JSON.stringify(await res.json())).not.toContain('I love this');
  });

  it('refuses a comment from an outsider', async () => {
    caller = 'outsider';
    const res = await call(contentComments.POST, 'POST', '', {
      ...CAMPAIGN,
      content: 'hello',
    });
    expect(res.status).toBe(404);
    expect(tables.contentComment).toHaveLength(1);
  });

  it('does not let an outsider resolve a comment', async () => {
    caller = 'outsider';
    const res = await call(contentComments.PATCH, 'PATCH', '?id=c1', {
      isResolved: true,
    });
    expect(res.status).toBe(404);
    expect(comment().isResolved).toBe(false);
  });

  it('lets a colleague resolve a comment', async () => {
    caller = 'colleague';
    const res = await call(contentComments.PATCH, 'PATCH', '?id=c1', {
      isResolved: true,
    });
    expect(res.status).toBe(200);
    expect(comment().isResolved).toBe(true);
  });

  it('does not hang a reply on a comment about other content', async () => {
    caller = 'outsider';
    tables.campaign.push({ id: 'theirs', userId: 'outsider' });
    const res = await call(contentComments.POST, 'POST', '', {
      contentType: 'campaign',
      contentId: 'theirs',
      content: 'hello',
      parentId: 'c1',
    });
    expect(res.status).toBe(404);
    expect(tables.contentComment).toHaveLength(1);
  });
});

describe('a share', () => {
  const read = () => call(contentComments.GET, 'GET', LIST);
  const write = () =>
    call(contentComments.POST, 'POST', '', { ...CAMPAIGN, content: 'hi' });
  beforeEach(() => {
    caller = 'outsider';
  });

  it('to view lets the person read but not comment', async () => {
    share();
    expect((await read()).status).toBe(200);
    expect((await write()).status).toBe(404);
  });

  it.each(['comment', 'edit', 'admin'])(
    'to %s lets the person comment',
    async permission => {
      share({ permission });
      expect((await write()).status).toBe(200);
    }
  );

  it('to a team counts for its members', async () => {
    share({ sharedWithUserId: null, sharedWithTeamId: 'org-b' });
    expect((await read()).status).toBe(200);
  });

  it('that has expired counts for nothing', async () => {
    share({ expiresAt: new Date(Date.now() - 1000) });
    expect((await read()).status).toBe(404);
  });

  it('to someone else counts for nothing', async () => {
    share({ sharedWithUserId: 'colleague' });
    expect((await read()).status).toBe(404);
  });
});

describe.each([
  ['/api/shares', shares.POST],
  ['/api/content/share', contentShare.POST],
])('%s', (_name, POST) => {
  const body = {
    ...CAMPAIGN,
    sharedWithUserId: 'outsider',
    permission: 'comment',
  };

  it('does not let an outsider share it with themselves', async () => {
    caller = 'outsider';
    expect((await call(POST, 'POST', '', body)).status).toBe(404);
    expect(tables.contentShare).toHaveLength(0);
  });

  it('lets the owner share it', async () => {
    tables.contentShare = [];
    // transformShareForResponse reads these from the saved row.
    mockPrisma.contentShare.create.mockImplementation(async (a: Args) => {
      const row = {
        id: 's1',
        ...a.data,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      tables.contentShare.push(row);
      return row;
    });
    expect((await call(POST, 'POST', '', body)).status).toBe(200);
    expect(tables.contentShare).toHaveLength(1);
  });
});

describe('/api/comments still follows the same rule', () => {
  it.each([
    ['owner', 200],
    ['outsider', 404],
  ])('for the %s', async (who, status) => {
    caller = who;
    expect((await call(comments.GET, 'GET', LIST)).status).toBe(status);
  });
});

describe.each([
  [
    'one at a time',
    single.POST,
    (text: string) => ({ text, contentType: 'comment', contentId: 'c1' }),
    (row: object) => row,
    (body: Row) => body.commentUpdated,
  ],
  [
    'in a batch',
    batch.POST,
    (text: string) => ({
      items: [{ text, contentType: 'comment', contentId: 'c1' }],
    }),
    (row: object) => [{ index: 0, ...row }],
    (body: Row) => body.commentsUpdated === 1,
  ],
])('scoring comments %s', (_name, POST, body, shape, updated) => {
  const score = async (row: object = answer as object) => {
    answer = shape(row);
    const res = await call(POST, 'POST', '', body('I love this'));
    expect(res.status).toBe(200);
    return res.json();
  };

  it('saves the score on a comment in your business', async () => {
    expect(updated(await score())).toBe(true);
    expect(comment()).toMatchObject({
      sentiment: 'positive',
      sentimentScore: 80,
    });
  });

  it("leaves another business's comment alone, and says so", async () => {
    caller = 'outsider';
    expect(updated(await score())).toBe(false);
    expect(comment().sentiment).toBeUndefined();
  });

  it('does not put an old score on a comment edited meanwhile', async () => {
    duringScoring = () => {
      comment().content = 'I hate this';
    };
    expect(updated(await score())).toBe(false);
    expect(comment().sentiment).toBeUndefined();
  });
});

describe('scoring one text', () => {
  const saved = () =>
    (tables.sentimentAnalysis[0] ??
      mockPrisma.sentimentAnalysis.create.mock.calls[0][0].data) as Row;
  const score = async (row: unknown) => {
    answer = row;
    const res = await call(single.POST, 'POST', '', { text: 'I love this' });
    expect(res.status).toBe(200);
    return saved();
  };

  it('keeps a confidence of zero', async () => {
    const row = { sentiment: 'neutral', score: 0, confidence: 0 };
    expect(await score(row)).toMatchObject({
      confidence: 0,
      model: 'anthropic',
    });
  });

  it.each([
    ['no JSON', 'sorry'],
    [
      'a label that contradicts the score',
      { sentiment: 'positive', score: -9, confidence: 1 },
    ],
    ['a missing score', { sentiment: 'positive', confidence: 1 }],
  ])('records the rules as the scorer after %s', async (_name, row) => {
    expect((await score(row)).model).toBe('rule-based');
  });
});
