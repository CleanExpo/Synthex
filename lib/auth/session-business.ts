/**
 * The business a signed-in request is for, and the caller's role in it.
 * Shared by withAuth and withOrg so the two cannot give different answers.
 *
 * It is the business the user has switched to. A switch counts only for an
 * owner of several businesses who still owns the one chosen
 * (getWorkingBusiness checks); otherwise it is their home business. Pass
 * `home` for a screen about the home business itself, such as the list of
 * businesses under it.
 */

import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getWorkingBusiness } from '@/lib/multi-business/business-scope';

export interface SessionBusiness {
  organizationId: string;
  /** The accepted membership role there, or undefined when there is no row. */
  membershipRole: string | undefined;
}

export interface BusinessOptions {
  home?: boolean;
}

export const HOME_BUSINESS: BusinessOptions = { home: true };

function noBusiness(): NextResponse {
  return NextResponse.json({ error: 'No organisation found' }, { status: 403 });
}

/** Matches the TENANT_SUSPENDED answer in lib/multi-tenant/tenant-middleware.ts. */
function suspended(): NextResponse {
  return NextResponse.json(
    {
      error: 'Tenant suspended',
      code: 'TENANT_SUSPENDED',
      message: 'This organization has been suspended. Please contact support.',
    },
    { status: 403 }
  );
}

/** The business, or the refusal to send back. */
export async function resolveSessionBusiness(
  userId: string,
  { home = false }: BusinessOptions = {}
): Promise<SessionBusiness | NextResponse> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      isMultiBusinessOwner: true,
      activeOrganizationId: true,
      organizationId: true,
      organization: { select: { status: true } },
      teamMemberships: {
        where: { acceptedAt: { not: null } },
        select: { role: true, organizationId: true },
      },
    },
  });
  if (!user) return noBusiness();

  let organizationId = user.organizationId;
  const status = user.organization?.status;
  let closed = status === 'suspended' || status === 'deleted';

  const switched =
    user.isMultiBusinessOwner &&
    user.activeOrganizationId &&
    user.activeOrganizationId !== user.organizationId;
  if (switched && !home) {
    const working = await getWorkingBusiness(userId);
    organizationId = working.organizationId;
    closed = working.suspended;
  }

  if (closed) return suspended();
  if (!organizationId) return noBusiness();
  return {
    organizationId,
    membershipRole: user.teamMemberships.find(
      m => m.organizationId === organizationId
    )?.role,
  };
}
