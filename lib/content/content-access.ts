/**
 * Who may read, comment on or share a piece of content.
 *
 * Content is yours when you made it or it belongs to the business you are
 * working in. Anyone else needs a live share from its owner. Every route that
 * touches comments or shares asks here, so the rule cannot differ between them.
 */

import prisma from '@/lib/prisma';
import { getEffectiveOrganizationId } from '@/lib/multi-business';

export type ContentAccess = 'none' | 'view' | 'comment';

/** Share permissions that allow writing a comment. The rest only read. */
const MAY_COMMENT = ['comment', 'edit', 'admin'];

/** False for a content type we do not know. Selects ids only. */
export async function ownsContent(
  contentType: string,
  contentId: string,
  userId: string,
  organizationId: string | null
): Promise<boolean> {
  const ownerOr = [{ userId }, ...(organizationId ? [{ organizationId }] : [])];
  switch (contentType) {
    case 'campaign':
      return !!(await prisma.campaign.findFirst({
        where: { id: contentId, OR: ownerOr },
        select: { id: true },
      }));
    case 'project':
      return !!(await prisma.project.findFirst({
        where: { id: contentId, OR: ownerOr },
        select: { id: true },
      }));
    case 'calendar_post':
      return !!(await prisma.calendarPost.findFirst({
        where: { id: contentId, OR: ownerOr },
        select: { id: true },
      }));
    case 'post':
      // A post belongs to whoever owns its campaign.
      return !!(await prisma.post.findFirst({
        where: { id: contentId, campaign: { OR: ownerOr } },
        select: { id: true },
      }));
    default:
      return false;
  }
}

export async function contentAccess(
  contentType: string,
  contentId: string,
  userId: string
): Promise<ContentAccess> {
  const organizationId = await getEffectiveOrganizationId(userId);
  if (await ownsContent(contentType, contentId, userId, organizationId)) {
    return 'comment';
  }
  const shares = await prisma.contentShare.findMany({
    where: {
      contentType,
      contentId,
      AND: [
        {
          OR: [
            { sharedWithUserId: userId },
            ...(organizationId ? [{ sharedWithTeamId: organizationId }] : []),
          ],
        },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      ],
    },
    select: { permission: true },
  });
  if (shares.some(share => MAY_COMMENT.includes(share.permission))) {
    return 'comment';
  }
  return shares.length > 0 ? 'view' : 'none';
}
