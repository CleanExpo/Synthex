/**
 * Resending an invitation renews its 14-day limit.
 *
 * SEAM: the PATCH handler of /api/teams/invitations/[id].
 * Catches: a resend that reports success but leaves an expired link expired.
 * Misses: the email itself, which is mocked.
 */

const mockUserFind = jest.fn();
const mockInvitationFind = jest.fn();
const mockInvitationUpdate = jest.fn();
const mockUserRoles = jest.fn();

const prismaMock = {
  user: { findUnique: mockUserFind },
  userRole: { findMany: mockUserRoles },
  teamInvitation: {
    findFirst: mockInvitationFind,
    update: mockInvitationUpdate,
  },
};
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: prismaMock,
  prisma: prismaMock,
}));

jest.mock('@/lib/auth/jwt-utils', () => ({
  getUserIdFromRequestOrCookies: jest.fn(async () => 'user-1'),
}));
const mockSecurityCheck = jest.fn();
jest.mock('@/lib/security/api-security-checker', () => ({
  APISecurityChecker: {
    check: (...args: unknown[]) => mockSecurityCheck(...args),
    createSecureResponse: (body: unknown, status: number) => ({
      status,
      json: async () => body,
    }),
  },
  DEFAULT_POLICIES: { AUTHENTICATED_WRITE: {}, AUTHENTICATED_READ: {} },
}));
jest.mock('@/lib/security/audit-logger', () => ({
  auditLogger: { log: jest.fn(async () => undefined) },
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

import { getUserIdFromRequestOrCookies } from '@/lib/auth/jwt-utils';
import { PATCH } from '@/app/api/teams/invitations/[id]/route';
import { createMockNextRequest } from '@/tests/helpers/mock-request';

const NOW = new Date('2026-12-27T00:00:00.000Z');
const SENT_20_DAYS_AGO = new Date('2026-12-07T00:00:00.000Z');

const invitation = {
  id: 'inv-1',
  email: 'invitee@example.com',
  role: 'viewer',
  message: null,
  status: 'sent',
  campaignAccess: [],
  organizationId: 'org-1',
  sentAt: SENT_20_DAYS_AGO,
};

const patch = (body: unknown) =>
  PATCH(
    createMockNextRequest({
      method: 'PATCH',
      url: 'http://localhost/api/teams/invitations/inv-1',
      body,
    }) as never,
    { params: Promise.resolve({ id: 'inv-1' }) }
  );

const savedData = () => mockInvitationUpdate.mock.calls[0][0].data;

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
  jest.clearAllMocks();
  mockSecurityCheck.mockResolvedValue({ allowed: true, context: {} });
  (getUserIdFromRequestOrCookies as jest.Mock).mockResolvedValue('user-1');
  mockUserFind.mockResolvedValue({
    organizationId: 'org-1',
    name: 'Admin',
    email: 'admin@example.com',
    organization: { name: 'Acme' },
  });
  mockUserRoles.mockResolvedValue([
    { role: { name: 'Admin', permissions: ['*'] } },
  ]);
  mockInvitationFind.mockResolvedValue(invitation);
  mockInvitationUpdate.mockImplementation(
    async ({ data }: { data: Record<string, unknown> }) => ({
      ...invitation,
      ...data,
    })
  );
});

afterEach(() => jest.useRealTimers());

describe('PATCH /api/teams/invitations/[id]', () => {
  it('starts the 14 days again when the invitation is resent', async () => {
    const res = await patch({ resend: true });
    expect(res.status).toBe(200);
    expect(savedData().sentAt).toEqual(NOW);
  });

  it('leaves the date alone when only the message changes', async () => {
    const res = await patch({ message: 'Hello again' });
    expect(res.status).toBe(200);
    expect(savedData()).toEqual({ message: 'Hello again' });
  });
});
