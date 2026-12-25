/**
 * Unit tests — SYN-598 Invite Accept API
 *
 * Covers:
 *  - POST /api/invite/accept (accept team invitation, create TeamMember, set cookie)
 *
 * Test scenarios:
 *   A) Valid invitation — upserts TeamMember, marks invitation accepted, sets cookie
 *   B) Unauthenticated — returns 401
 *   C) Missing/invalid token — returns 400
 *   D) Non-existent invitation — returns 404
 *   E) Already-accepted invitation — returns 409
 *   F) Invitation with no organisation — returns 422
 */

// ── next/server mock ──────────────────────────────────────────────────────────

jest.mock('next/server', () => {
  class MockCookies {
    private _store = new Map<
      string,
      { value: string; options: Record<string, unknown> }
    >();

    set(name: string, value: string, options: Record<string, unknown> = {}) {
      this._store.set(name, { value, options });
    }

    get(name: string) {
      return this._store.get(name);
    }

    has(name: string) {
      return this._store.has(name);
    }
  }

  class MockNextResponse {
    status: number;
    cookies: MockCookies;
    private _body: string;

    constructor(body: string, init: { status?: number } = {}) {
      this._body = body;
      this.status = init.status ?? 200;
      this.cookies = new MockCookies();
    }

    json() {
      return Promise.resolve(JSON.parse(this._body));
    }

    static json(data: unknown, init: { status?: number } = {}) {
      return new MockNextResponse(JSON.stringify(data), init);
    }
  }

  return {
    NextResponse: MockNextResponse,
    NextRequest: class extends Request {},
  };
});

// ── Prisma mock ───────────────────────────────────────────────────────────────

const mockTeamInvitationFindUnique = jest.fn();
const mockTeamInvitationUpdate = jest.fn();
const mockTeamMemberUpsert = jest.fn();
const mockTeamMemberFindUnique = jest.fn();
const mockUserFindUnique = jest.fn();
const mockUserUpdate = jest.fn();
// SYN-1108: resolveIssuerRole reads BusinessOwnership to confirm the inviter
// still outranks an owner invitation before it is honoured on acceptance.
const mockBusinessOwnershipFindFirst = jest.fn();

// Shared prisma client mock — $transaction runs the callback against the
// same mock client (no real DB; matches the existing unit-test convention
// for this route).
const prismaMock = {
  teamInvitation: {
    findUnique: mockTeamInvitationFindUnique,
    update: mockTeamInvitationUpdate,
  },
  teamMember: {
    upsert: mockTeamMemberUpsert,
    findUnique: mockTeamMemberFindUnique,
  },
  user: { findUnique: mockUserFindUnique, update: mockUserUpdate },
  businessOwnership: { findFirst: mockBusinessOwnershipFindFirst },
  $transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(prismaMock),
};

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: prismaMock,
  prisma: prismaMock,
}));

// RBAC seeding helper is exercised in its own test — stub here so the accept
// route's transaction does not require role/userRole models on the mock.
const mockEnsureDefaultRoles = jest.fn();
const mockGrantSystemRole = jest.fn();

jest.mock('@/lib/auth/rbac/ensure-default-roles', () => ({
  ensureDefaultRoles: (...args: unknown[]) => mockEnsureDefaultRoles(...args),
  grantSystemRole: (...args: unknown[]) => mockGrantSystemRole(...args),
}));

// ── Auth mock ─────────────────────────────────────────────────────────────────

const mockGetUserId = jest.fn();

jest.mock('@/lib/auth/jwt-utils', () => ({
  getUserIdFromRequestOrCookies: mockGetUserId,
}));

// ── Logger mock ───────────────────────────────────────────────────────────────

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

// ── Imports ───────────────────────────────────────────────────────────────────

import { createMockNextRequest } from '../../helpers/mock-request';

// ── Helpers ───────────────────────────────────────────────────────────────────

const USER_ID = 'user-collab-001';
const ORG_ID = 'org-test-001';
const INVITATION_ID = 'inv-abc-123';
const OWNER_USER_ID = 'user-owner-001';

function makeRequest(body: object = { token: INVITATION_ID }) {
  return createMockNextRequest({
    method: 'POST',
    url: 'http://localhost/api/invite/accept',
    body,
  });
}

function makeInvitation(overrides: Record<string, unknown> = {}) {
  return {
    id: INVITATION_ID,
    email: 'collab@example.com',
    status: 'sent',
    sentAt: new Date(),
    organizationId: ORG_ID,
    userId: OWNER_USER_ID,
    organization: {
      id: ORG_ID,
      name: 'Test Organisation',
      users: [
        { id: OWNER_USER_ID, name: 'Phill Owner', email: 'phill@example.com' },
      ],
    },
    ...overrides,
  };
}

// ── Setup ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  mockTeamMemberUpsert.mockResolvedValue({ id: 'tm-new-001' });
  mockTeamMemberFindUnique.mockResolvedValue(null);
  mockTeamInvitationUpdate.mockResolvedValue({ id: INVITATION_ID });
  // Default: accepting user has NO org yet (normal collaborator case) and
  // their email matches the invitation addressee (identity binding).
  mockUserFindUnique.mockResolvedValue({
    organizationId: null,
    email: 'collab@example.com',
  });
  mockUserUpdate.mockResolvedValue({ id: USER_ID, organizationId: ORG_ID });
  mockEnsureDefaultRoles.mockResolvedValue(undefined);
  mockGrantSystemRole.mockResolvedValue(undefined);
  // Default: no ownership signal (fail-closed). Owner-invitation tests below
  // supply a BusinessOwnership row for the inviter to prove owner authority.
  mockBusinessOwnershipFindFirst.mockResolvedValue(null);
});

// ── Auth guard ────────────────────────────────────────────────────────────────

describe('POST /api/invite/accept — auth guard', () => {
  it('returns 401 when unauthenticated', async () => {
    mockGetUserId.mockResolvedValue(null);
    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe('Authentication required');
  });
});

// ── Validation ────────────────────────────────────────────────────────────────

describe('POST /api/invite/accept — validation', () => {
  beforeEach(() => {
    mockGetUserId.mockResolvedValue(USER_ID);
  });

  it('returns 400 when token is missing', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest({}) as never);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Invalid token');
  });

  it('returns 400 when token is empty string', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest({ token: '' }) as never);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Invalid token');
  });

  it('returns 400 when body is invalid JSON', async () => {
    const req = createMockNextRequest({
      method: 'POST',
      url: 'http://localhost/api/invite/accept',
      body: 'not-json',
    });
    // Override .json() to simulate parse failure
    req.json = async () => {
      throw new Error('Unexpected token');
    };

    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(req as never);
    expect(res.status).toBe(400);
  });
});

// ── Invitation not found ──────────────────────────────────────────────────────

describe('POST /api/invite/accept — invitation not found', () => {
  it('returns 404 when invitation does not exist', async () => {
    mockGetUserId.mockResolvedValue(USER_ID);
    mockTeamInvitationFindUnique.mockResolvedValue(null);

    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);
    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error).toBe('Invitation not found');
  });
});

// ── Already accepted ──────────────────────────────────────────────────────────

describe('POST /api/invite/accept — already accepted', () => {
  it('returns 409 when invitation was already accepted', async () => {
    mockGetUserId.mockResolvedValue(USER_ID);
    mockTeamInvitationFindUnique.mockResolvedValue(
      makeInvitation({ status: 'accepted' })
    );

    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error).toBe('Invitation already accepted');
  });
});

// ── Status / expiry ───────────────────────────────────────────────────────────

describe('POST /api/invite/accept — status and expiry', () => {
  beforeEach(() => {
    mockGetUserId.mockResolvedValue(USER_ID);
  });

  it.each(['revoked', 'declined', 'cancelled', 'pending'])(
    'rejects a %s invitation with 410 and writes nothing',
    async status => {
      mockTeamInvitationFindUnique.mockResolvedValue(
        makeInvitation({ status })
      );
      const { POST } = await import('@/app/api/invite/accept/route');
      const res = await POST(makeRequest() as never);
      expect(res.status).toBe(410);
      expect(mockUserUpdate).not.toHaveBeenCalled();
      expect(mockTeamMemberUpsert).not.toHaveBeenCalled();
      expect(mockTeamInvitationUpdate).not.toHaveBeenCalled();
    }
  );

  it('rejects an invitation older than INVITE_TTL_DAYS with 410 "Invitation expired"', async () => {
    const { INVITE_TTL_DAYS } = await import('@/app/api/invite/accept/route');
    const sentAt = new Date(Date.now() - (INVITE_TTL_DAYS + 1) * 86_400_000);
    mockTeamInvitationFindUnique.mockResolvedValue(makeInvitation({ sentAt }));
    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);
    expect(res.status).toBe(410);
    expect((await res.json()).error).toBe('Invitation expired');
    expect(mockTeamMemberUpsert).not.toHaveBeenCalled();
  });

  it('accepts a fresh invitation just inside the TTL', async () => {
    const { INVITE_TTL_DAYS } = await import('@/app/api/invite/accept/route');
    const sentAt = new Date(Date.now() - (INVITE_TTL_DAYS - 1) * 86_400_000);
    mockTeamInvitationFindUnique.mockResolvedValue(makeInvitation({ sentAt }));
    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);
    expect(res.status).toBe(200);
  });
});

// ── Role is only raised, never lowered ────────────────────────────────────────

describe('POST /api/invite/accept — existing member role', () => {
  beforeEach(() => {
    mockGetUserId.mockResolvedValue(USER_ID);
    mockTeamInvitationFindUnique.mockResolvedValue(makeInvitation());
  });

  it('does not downgrade an existing admin', async () => {
    mockTeamMemberFindUnique.mockResolvedValue({ role: 'admin' });
    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);
    expect(res.status).toBe(200);
    expect(mockTeamMemberUpsert.mock.calls[0][0].update.role).toBe('admin');
    expect((res as any).cookies.get('synthex_role')).toBeUndefined();
  });

  it('upgrades an existing viewer to collaborator', async () => {
    mockTeamMemberFindUnique.mockResolvedValue({ role: 'viewer' });
    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);
    expect(res.status).toBe(200);
    expect(mockTeamMemberUpsert.mock.calls[0][0].update.role).toBe(
      'collaborator'
    );
    expect((res as any).cookies.get('synthex_role').value).toBe('collaborator');
  });
});

// ── No organisation on invitation ─────────────────────────────────────────────

describe('POST /api/invite/accept — no organisation', () => {
  it('returns 422 when invitation has no organisationId', async () => {
    mockGetUserId.mockResolvedValue(USER_ID);
    mockTeamInvitationFindUnique.mockResolvedValue(
      makeInvitation({ organizationId: null })
    );

    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error).toBe('Invitation has no organisation');
  });
});

// ── Successful acceptance ─────────────────────────────────────────────────────

describe('POST /api/invite/accept — successful acceptance', () => {
  beforeEach(() => {
    mockGetUserId.mockResolvedValue(USER_ID);
    mockTeamInvitationFindUnique.mockResolvedValue(makeInvitation());
  });

  it('upserts a TeamMember with role=collaborator', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    await POST(makeRequest() as never);

    expect(mockTeamMemberUpsert).toHaveBeenCalledTimes(1);
    const call = mockTeamMemberUpsert.mock.calls[0][0];
    expect(call.where.team_member_user_org).toEqual({
      userId: USER_ID,
      organizationId: ORG_ID,
    });
    expect(call.create.role).toBe('collaborator');
    expect(call.create.userId).toBe(USER_ID);
    expect(call.create.organizationId).toBe(ORG_ID);
    expect(call.create.invitationId).toBe(INVITATION_ID);
    expect(call.create.acceptedAt).toBeInstanceOf(Date);
    expect(call.update.role).toBe('collaborator');
    expect(call.update.acceptedAt).toBeInstanceOf(Date);
  });

  it('marks the invitation as accepted', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    await POST(makeRequest() as never);

    expect(mockTeamInvitationUpdate).toHaveBeenCalledTimes(1);
    const call = mockTeamInvitationUpdate.mock.calls[0][0];
    expect(call.where.id).toBe(INVITATION_ID);
    expect(call.data.status).toBe('accepted');
  });

  it('returns accepted=true with org details and redirect', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.accepted).toBe(true);
    expect(json.organizationId).toBe(ORG_ID);
    expect(json.organizationName).toBe('Test Organisation');
    expect(json.ownerName).toBe('Phill Owner');
    expect(json.redirectTo).toBe('/welcome');
  });

  it('sets synthex_role=collaborator cookie', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);

    const cookie = (res as any).cookies.get('synthex_role');
    expect(cookie).toBeDefined();
    expect(cookie.value).toBe('collaborator');
    expect(cookie.options.httpOnly).toBe(true);
    expect(cookie.options.path).toBe('/');
    expect(cookie.options.sameSite).toBe('lax');
  });

  // ── P0 FIX: org FK is set so withAuth() no longer 403s the invitee ──────
  it('sets User.organizationId to the invitation org (unblocks withAuth)', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    await POST(makeRequest() as never);

    expect(mockUserUpdate).toHaveBeenCalledTimes(1);
    const call = mockUserUpdate.mock.calls[0][0];
    expect(call.where.id).toBe(USER_ID);
    expect(call.data.organizationId).toBe(ORG_ID);
  });

  it('seeds default RBAC roles for the org (idempotent)', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    await POST(makeRequest() as never);

    expect(mockEnsureDefaultRoles).toHaveBeenCalledTimes(1);
    expect(mockEnsureDefaultRoles.mock.calls[0][0]).toBe(ORG_ID);
  });

  it('grants the collaborator the Viewer default role', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    await POST(makeRequest() as never);

    expect(mockGrantSystemRole).toHaveBeenCalledTimes(1);
    const [userId, orgId, roleName] = mockGrantSystemRole.mock.calls[0];
    expect(userId).toBe(USER_ID);
    expect(orgId).toBe(ORG_ID);
    expect(roleName).toBe('Viewer');
  });
});

// ── Multi-tenancy safety ───────────────────────────────────────────────────────

describe('POST /api/invite/accept — tenancy safety', () => {
  beforeEach(() => {
    mockGetUserId.mockResolvedValue(USER_ID);
    mockTeamInvitationFindUnique.mockResolvedValue(makeInvitation());
  });

  it('returns 409 and does NOT move a user who already belongs to a different org', async () => {
    mockUserFindUnique.mockResolvedValue({
      organizationId: 'org-OTHER-999',
      email: 'collab@example.com',
    });

    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);

    expect(res.status).toBe(409);
    // Critical: no org switch, no membership write.
    expect(mockUserUpdate).not.toHaveBeenCalled();
    expect(mockTeamMemberUpsert).not.toHaveBeenCalled();
  });

  it('allows re-accept when the user is already in THIS org', async () => {
    mockUserFindUnique.mockResolvedValue({
      organizationId: ORG_ID,
      email: 'collab@example.com',
    });

    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);

    expect(res.status).toBe(200);
    expect(mockTeamMemberUpsert).toHaveBeenCalledTimes(1);
  });
});

// ── Identity binding (wrong-recipient denial) ───────────────────────────────────

describe('POST /api/invite/accept — identity binding', () => {
  beforeEach(() => {
    mockGetUserId.mockResolvedValue(USER_ID);
    mockTeamInvitationFindUnique.mockResolvedValue(makeInvitation());
  });

  it('returns 403 and joins NO org when caller email != invitation email (wrong-org-join / privilege boundary)', async () => {
    // A fresh authenticated user (no org) holding someone else's invitation id
    // must NOT be able to redeem it and land in an arbitrary org.
    mockUserFindUnique.mockResolvedValue({
      organizationId: null,
      email: 'attacker@evil.com',
    });

    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/different email/i);
    // Critical: no org link, no role grant, no membership, invitation untouched.
    expect(mockUserUpdate).not.toHaveBeenCalled();
    expect(mockGrantSystemRole).not.toHaveBeenCalled();
    expect(mockTeamMemberUpsert).not.toHaveBeenCalled();
    expect(mockTeamInvitationUpdate).not.toHaveBeenCalled();
  });

  it('matches email case-insensitively (legitimate recipient is not blocked by casing)', async () => {
    mockUserFindUnique.mockResolvedValue({
      organizationId: null,
      email: 'COLLAB@Example.com',
    });

    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);

    expect(res.status).toBe(200);
    expect(mockTeamMemberUpsert).toHaveBeenCalledTimes(1);
  });

  it('returns 403 when the caller record has no email (fail-secure)', async () => {
    mockUserFindUnique.mockResolvedValue({ organizationId: null, email: null });

    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);

    expect(res.status).toBe(403);
    expect(mockUserUpdate).not.toHaveBeenCalled();
  });
});

// ── Owner-invitation acceptance (Track B provisioning — S5', criterion 10) ────
//
// A provisioning TeamInvitation carries role='owner': the client-owner must
// land as TeamMember(owner) with the Admin system role — mirroring the same
// dance, not a parallel helper. Any other/absent role stays the collaborator
// path (fail-closed to least privilege).

describe('POST /api/invite/accept — owner invitation (client provisioning)', () => {
  beforeEach(() => {
    mockGetUserId.mockResolvedValue(USER_ID);
    mockTeamInvitationFindUnique.mockResolvedValue(
      makeInvitation({ role: 'owner', email: 'collab@example.com' })
    );
    // SYN-1108: the inviter (OWNER_USER_ID) is a genuine business owner, so the
    // owner grant re-validates and is honoured.
    mockBusinessOwnershipFindFirst.mockImplementation(
      (args: { where?: { ownerId?: string } }) =>
        Promise.resolve(
          args?.where?.ownerId === OWNER_USER_ID ? { id: 'own-1' } : null
        )
    );
  });

  it('upserts the TeamMember with role=owner', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    await POST(makeRequest() as never);

    expect(mockTeamMemberUpsert).toHaveBeenCalledTimes(1);
    const call = mockTeamMemberUpsert.mock.calls[0][0];
    expect(call.create.role).toBe('owner');
    expect(call.update.role).toBe('owner');
  });

  it('grants the Admin system role instead of Viewer', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    await POST(makeRequest() as never);

    expect(mockGrantSystemRole).toHaveBeenCalledTimes(1);
    const [, , roleName] = mockGrantSystemRole.mock.calls[0];
    expect(roleName).toBe('Admin');
  });

  it('sets the synthex_role cookie to owner', async () => {
    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);

    const cookie = (res as any).cookies.get('synthex_role');
    expect(cookie.value).toBe('owner');
  });

  it('an unknown/corrupt invitation role falls back to the collaborator path (fail-closed)', async () => {
    mockTeamInvitationFindUnique.mockResolvedValue(
      makeInvitation({ role: 'superadmin', email: 'collab@example.com' })
    );

    const { POST } = await import('@/app/api/invite/accept/route');
    await POST(makeRequest() as never);

    const call = mockTeamMemberUpsert.mock.calls[0][0];
    expect(call.create.role).toBe('collaborator');
    const [, , roleName] = mockGrantSystemRole.mock.calls[0];
    expect(roleName).toBe('Viewer');
  });

  // SYN-1108: an owner invitation whose INVITER no longer outranks owner (e.g.
  // the inviter is a mere admin, not an owner) must NOT seat owner. The stored
  // owner role is re-validated at acceptance and, failing, degrades to the
  // least-privileged collaborator/Viewer path.
  it('refuses to seat owner when the inviter does not outrank owner (downgrades to collaborator)', async () => {
    // Inviter is an admin, not an owner: no business ownership, and their only
    // org role is Admin (rank 2 < owner). resolveIssuerRole ⇒ 'admin'.
    mockBusinessOwnershipFindFirst.mockResolvedValue(null);
    (
      prismaMock as unknown as {
        userRole?: { findMany: jest.Mock };
      }
    ).userRole = {
      findMany: jest
        .fn()
        .mockImplementation((args: { where?: { userId?: string } }) =>
          Promise.resolve(
            args?.where?.userId === OWNER_USER_ID
              ? [{ role: { name: 'Admin', permissions: ['*'] } }]
              : []
          )
        ),
    };

    const { POST } = await import('@/app/api/invite/accept/route');
    const res = await POST(makeRequest() as never);

    expect(res.status).toBe(200);
    const call = mockTeamMemberUpsert.mock.calls[0][0];
    expect(call.create.role).toBe('collaborator');
    expect(call.update.role).toBe('collaborator');
    const [, , roleName] = mockGrantSystemRole.mock.calls[0];
    expect(roleName).toBe('Viewer');
    const cookie = (res as any).cookies.get('synthex_role');
    expect(cookie.value).toBe('collaborator');

    // Clean up the ad-hoc model so sibling tests keep their minimal mock shape.
    delete (prismaMock as unknown as { userRole?: unknown }).userRole;
  });
});
