import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUserIdFromRequestOrCookies } from '@/lib/auth/jwt-utils';
import { isOrganizationAdmin } from '@/lib/auth/org-admin';
import { resolveIssuerRole } from '@/lib/auth/rbac/issuer-rank';
import { prisma } from '@/lib/prisma';
import {
  CREDENTIAL_INTAKE_PROVIDERS,
  createCredentialIntakeToken,
} from '@/lib/credential-intake/tokens';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * An owner of several businesses has one home organisation, and
 * isOrganizationAdmin only looks there, so ownership of the target counts too.
 */
async function mayCreateLink(
  userId: string,
  organizationId: string
): Promise<boolean> {
  if (await isOrganizationAdmin(userId, organizationId)) return true;
  return (await resolveIssuerRole(userId, organizationId)) === 'owner';
}

const createLinkSchema = z.object({
  organizationId: z.string().min(1),
  providers: z
    .array(z.enum(CREDENTIAL_INTAKE_PROVIDERS))
    .min(1)
    .max(CREDENTIAL_INTAKE_PROVIDERS.length)
    .optional(),
  purpose: z.string().max(160).optional(),
  expiresInHours: z.number().int().min(1).max(168).optional(),
});

export async function POST(request: NextRequest) {
  const userId = await getUserIdFromRequestOrCookies(request);
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // Org-scoped RBAC before validation: must be an owner/admin of the TARGET
  // organisation. A caller with no target org, or not an admin of it, is
  // refused without seeing schema details.
  const claimedOrgId =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as { organizationId?: unknown }).organizationId
      : undefined;
  if (
    typeof claimedOrgId !== 'string' ||
    claimedOrgId.length === 0 ||
    !(await mayCreateLink(userId, claimedOrgId))
  ) {
    return NextResponse.json(
      {
        error: 'Forbidden',
        message: 'Organisation owner or admin access required',
      },
      { status: 403 }
    );
  }

  const parsed = createLinkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const org = await prisma.organization.findUnique({
    where: { id: parsed.data.organizationId },
    select: { id: true, name: true, slug: true, status: true },
  });
  if (!org || org.status !== 'active') {
    return NextResponse.json(
      { error: 'Active organisation not found' },
      { status: 404 }
    );
  }

  const token = createCredentialIntakeToken({
    ...parsed.data,
    createdByUserId: userId,
  });
  const link = new URL('/credential-intake', request.nextUrl.origin);
  link.searchParams.set('token', token);

  return NextResponse.json({
    success: true,
    organization: org,
    providers: parsed.data.providers ?? CREDENTIAL_INTAKE_PROVIDERS,
    expiresInHours: parsed.data.expiresInHours ?? 72,
    url: link.toString(),
  });
}
