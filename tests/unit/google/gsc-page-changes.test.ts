/** @jest-environment node */
import { comparePages, MAX_LOSSES } from '@/lib/google/gsc-page-changes';
import { getSearchAnalytics } from '@/lib/google/search-console-oauth';
import { GET } from '@/app/api/seo/search-console/page-changes/route';
import { getUserIdFromRequestOrCookies } from '@/lib/auth/jwt-utils';
import prisma from '@/lib/prisma';
import { NextRequest } from 'next/server';

jest.mock('@/lib/google/search-console-oauth', () => ({
  getSearchAnalytics: jest.fn(),
}));
jest.mock('@/lib/auth/jwt-utils', () => ({
  getUserIdFromRequestOrCookies: jest.fn(),
}));
jest.mock('@/lib/auth/session-business', () => ({
  resolveSessionBusiness: async () => ({
    organizationId: 'org',
    membershipRole: 'owner',
  }),
}));
jest.mock('@/lib/auth/with-auth', () => ({ resolveRole: () => 'owner' }));
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { gSCProperty: { findUnique: jest.fn() } },
}));

type Pages = Record<string, [clicks: number, impressions: number]>;
const google = (before: Pages, after: Pages) => {
  const result = (pages: Pages) => ({
    rows: Object.entries(pages).map(([page, [clicks, impressions]]) => ({
      keys: [page],
      clicks,
      impressions,
      ctr: 0,
      position: 5,
    })),
    totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
  });
  jest
    .mocked(getSearchAnalytics)
    .mockImplementation(async (_site, options) =>
      result(options?.startDate === before_.startDate ? before : after)
    );
};
const before_ = { startDate: '2026-11-25', endDate: '2026-12-01' };
const after_ = { startDate: '2026-12-19', endDate: '2026-12-25' };
const property = { siteUrl: 'https://carsi.com.au/', connectionId: 'conn' };

const call = (over: Record<string, string> = {}) =>
  GET(
    new NextRequest(
      `http://localhost/api/seo/search-console/page-changes?${new URLSearchParams(
        {
          siteUrl: property.siteUrl,
          beforeStart: before_.startDate,
          beforeEnd: before_.endDate,
          afterStart: after_.startDate,
          afterEnd: after_.endDate,
          ...over,
        }
      )}`
    )
  );

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getUserIdFromRequestOrCookies).mockResolvedValue('user');
  jest
    .mocked(prisma.gSCProperty.findUnique)
    .mockResolvedValue(property as never);
});

describe('comparePages', () => {
  it('lists only losing pages, biggest click loss first, then views', async () => {
    google(
      { '/a': [5, 100], '/b': [1, 900], '/c': [1, 50], '/up': [1, 10] },
      { '/a': [1, 100], '/b': [1, 100], '/c': [1, 40], '/up': [4, 90] }
    );
    const result = await comparePages(property, before_, after_);
    expect(result.losses.map(l => l.page)).toEqual(['/a', '/b', '/c']);
    expect(result).toMatchObject({ losingPages: 3, comparedPages: 4 });
  });

  it('keeps a page Google no longer lists, without inventing a position', async () => {
    google({ '/gone': [2, 30] }, { '/new': [1, 5] });
    const { losses } = await comparePages(property, before_, after_);
    expect(losses).toEqual([
      {
        page: '/gone',
        before: { clicks: 2, impressions: 30, position: 5 },
        after: { clicks: 0, impressions: 0, position: null },
      },
    ]);
  });

  it('caps the list but still counts every losing page', async () => {
    const pages = (n: number): Pages =>
      Object.fromEntries(
        Array.from({ length: MAX_LOSSES + 5 }, (_, i) => [`/${i}`, [n, 10]])
      );
    google(pages(2), pages(1));
    const result = await comparePages(property, before_, after_);
    expect(result.losses).toHaveLength(MAX_LOSSES);
    expect(result.losingPages).toBe(MAX_LOSSES + 5);
  });
});

describe('GET /api/seo/search-console/page-changes', () => {
  it('needs a session', async () => {
    jest.mocked(getUserIdFromRequestOrCookies).mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    expect(getSearchAnalytics).not.toHaveBeenCalled();
  });

  it("refuses a site that is not the organisation's own", async () => {
    jest.mocked(prisma.gSCProperty.findUnique).mockResolvedValue(null);
    expect((await call()).status).toBe(404);
    expect(prisma.gSCProperty.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId_siteUrl: {
            organizationId: 'org',
            siteUrl: property.siteUrl,
          },
        },
      })
    );
    expect(getSearchAnalytics).not.toHaveBeenCalled();
  });

  it.each([
    ['unequal lengths', { afterEnd: '2026-12-24' }],
    ['overlapping periods', { beforeEnd: '2026-12-19' }],
    ['a reversed period', { afterStart: '2026-12-26' }],
    ['an impossible date', { beforeStart: '2026-11-31' }],
  ])('rejects %s', async (_name, over) => {
    expect((await call(over)).status).toBe(400);
    expect(getSearchAnalytics).not.toHaveBeenCalled();
  });

  it("reads both periods with the site's own connection", async () => {
    google({ '/a': [2, 10] }, { '/a': [1, 10] });
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      losingPages: 1,
    });
    for (const period of [before_, after_]) {
      expect(getSearchAnalytics).toHaveBeenCalledWith(
        property.siteUrl,
        expect.objectContaining({ ...period, dimensions: ['page'] }),
        { connectionId: 'conn' }
      );
    }
  });

  it('says so when Google has no figures, never an empty success', async () => {
    jest
      .mocked(getSearchAnalytics)
      .mockRejectedValue(new Error('GSC metrics unavailable'));
    const response = await call();
    expect(response.status).toBe(502);
    expect(await response.json()).not.toHaveProperty('losses');
  });
});
