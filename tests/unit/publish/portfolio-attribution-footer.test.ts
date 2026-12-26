/**
 * @jest-environment node
 *
 * SYN-1438: Unite-Group's own businesses never carry the Synthex footer.
 *
 * The publish queue appended "AI-optimised with Synthex -> synthex.social/
 * benchmark" to every Facebook / LinkedIn post (Instagram: first comment),
 * so a Disaster Recovery or CARSI post sent its readers to Synthex instead of
 * the business. Portfolio membership is decided by the one owner of that
 * rule, portfolioBrandForOrg (workspace root + active child), so an outside
 * org that merely shares a brand's slug still gets the footer.
 *
 * Drives dispatchToPlatform with the platform adapters mocked and records the
 * exact text each adapter would post.
 *
 * SEAM: dispatchToPlatform (lib/publish/publishQueue.ts), called directly with
 * an organizationId, using the real portfolioBrandForOrg and buildAttribution
 * over a mocked prisma.organization.findUnique.
 * Catches: the footer reaching a portfolio business's Facebook / LinkedIn text
 * or Instagram first comment; the footer missing for an org outside the
 * workspace or one that only shares a brand's slug; a failed membership read
 * adding the footer; buildAttribution changing the body when ownBusinessPost
 * is set.
 * Misses: whether the queue worker passes the queue item's organizationId
 * into dispatchToPlatform; real database queries (Prisma is mocked); how the
 * real adapters serialise the text into platform API requests (adapters are
 * mocked).
 */

type Org = {
  id: string;
  slug: string;
  status: string;
  parentOrgId: string | null;
};
let mockOrgs: Org[] = [];
let mockLookupFails = false;
const mockPrisma = {
  organization: {
    findUnique: async ({
      where,
    }: {
      where: { id?: string; slug?: string };
    }) => {
      if (mockLookupFails) throw new Error('database unavailable');
      return (
        mockOrgs.find(o =>
          where.id !== undefined ? o.id === where.id : o.slug === where.slug
        ) ?? null
      );
    },
  },
};
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: mockPrisma,
  prisma: mockPrisma,
}));

const mockSent: Array<{
  platform: string;
  text: string;
  firstComment?: string;
}> = [];
jest.mock('@/lib/publish/platformAdapters/facebook', () => ({
  publishToFacebook: async (i: { message: string }) => {
    mockSent.push({ platform: 'facebook', text: i.message });
    return { success: true, platformPostId: 'fb-1' };
  },
}));
jest.mock('@/lib/publish/platformAdapters/linkedin', () => ({
  publishToLinkedIn: async (i: { text: string }) => {
    mockSent.push({ platform: 'linkedin', text: i.text });
    return { success: true, platformPostId: 'li-1' };
  },
}));
jest.mock('@/lib/publish/platformAdapters/instagram', () => ({
  publishToInstagram: async (i: { caption: string; firstComment?: string }) => {
    mockSent.push({
      platform: 'instagram',
      text: i.caption,
      firstComment: i.firstComment,
    });
    return { success: true, platformPostId: 'ig-1' };
  },
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { dispatchToPlatform } from '@/lib/publish/publishQueue';
import { buildAttribution } from '@/components/marketing/PostAttributionFooter';
import {
  PORTFOLIO_BRANDS,
  PORTFOLIO_PARENT_SLUG,
} from '@/lib/marketing-calendar/portfolio-brands';

const FOOTER = 'synthex.social/benchmark';
const CAPTION = 'Burst pipe in Penrith: our crew had the floor dry in 3 days.';
const ROOT: Org = {
  id: 'org-root',
  slug: PORTFOLIO_PARENT_SLUG,
  status: 'active',
  parentOrgId: null,
};

async function send(platform: string, organizationId: string) {
  mockSent.length = 0;
  await dispatchToPlatform(platform, 'token', 'profile-1', CAPTION, undefined, {
    organizationId,
  });
  expect(mockSent).toHaveLength(1);
  return mockSent[0];
}

beforeEach(() => {
  mockLookupFails = false;
  delete process.env.ENABLE_ATTRIBUTION_FOOTER;
  mockOrgs = [
    ROOT,
    ...PORTFOLIO_BRANDS.filter(b => b.orgSlug !== PORTFOLIO_PARENT_SLUG).map(
      b => ({
        id: `org-${b.orgSlug}`,
        slug: b.orgSlug,
        status: 'active',
        parentOrgId: ROOT.id,
      })
    ),
    {
      id: 'org-outside',
      slug: 'joes-cafe',
      status: 'active',
      parentOrgId: null,
    },
    // Shares a brand's slug but sits outside the workspace.
    {
      id: 'org-lookalike',
      slug: 'carsi-copy',
      status: 'active',
      parentOrgId: null,
    },
  ];
});

describe('Synthex footer vs portfolio businesses (SYN-1438)', () => {
  it('covers every portfolio brand (an empty list would pass vacuously)', () => {
    expect(PORTFOLIO_BRANDS.length).toBeGreaterThanOrEqual(5);
  });

  it.each(PORTFOLIO_BRANDS.map(b => [b.orgSlug] as const))(
    '%s: Facebook, LinkedIn and Instagram posts carry no Synthex footer',
    async slug => {
      const orgId = slug === PORTFOLIO_PARENT_SLUG ? ROOT.id : `org-${slug}`;
      for (const platform of ['facebook', 'linkedin', 'instagram']) {
        const sent = await send(platform, orgId);
        expect(sent.text).toBe(CAPTION);
        expect(sent.firstComment).toBeUndefined();
      }
    }
  );

  it('positive control: an org outside the workspace still gets the footer', async () => {
    expect((await send('facebook', 'org-outside')).text).toContain(FOOTER);
    expect((await send('linkedin', 'org-outside')).text).toContain(FOOTER);
    expect((await send('instagram', 'org-outside')).firstComment).toContain(
      FOOTER
    );
  });

  it('a brand slug outside the workspace is not treated as a portfolio business', async () => {
    mockOrgs.push({
      id: 'org-fake-dr',
      slug: 'disaster-recovery',
      status: 'active',
      parentOrgId: null,
    });
    mockOrgs = mockOrgs.filter(o => o.id !== 'org-disaster-recovery');
    expect((await send('facebook', 'org-fake-dr')).text).toContain(FOOTER);
  });

  it('when the membership read fails, the post goes out without the footer', async () => {
    mockLookupFails = true;
    expect((await send('facebook', 'org-carsi')).text).toBe(CAPTION);
  });

  it('buildAttribution stays pure: ownBusinessPost returns the body untouched', () => {
    expect(
      buildAttribution({
        platform: 'linkedin',
        existingBody: CAPTION,
        ownBusinessPost: true,
      })
    ).toEqual({ body: CAPTION });
  });
});
