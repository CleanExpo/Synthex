/** @jest-environment node */
/**
 * Which business a request is for, once the owner has switched.
 *
 * SEAM: withAuth and withOrg, plus the screens that must stay on the home
 * business. Only the database and the sign-in are faked.
 * Catches: answering for the home business after a switch, honouring a switch
 * to a business no longer owned, and losing the list you switch from.
 * Misses: whether each route then filters by the business it is given.
 */

const mockPrisma = {
  user: { findUnique: jest.fn() },
  organization: { findUnique: jest.fn(), findMany: jest.fn() },
  businessOwnership: { findUnique: jest.fn() },
};
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: mockPrisma,
  prisma: mockPrisma,
}));
jest.mock('@/lib/auth/jwt-utils', () => ({
  getUserIdFromRequestOrCookies: async () => 'phill',
}));
jest.mock('@/lib/logger', () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/auth/with-auth';
import { withOrg } from '@/lib/auth/with-org';
import { GET as childBusinesses } from '@/app/api/organisations/children/route';
import { GET as clients } from '@/app/api/command-centre/clients/route';
import { createMockNextRequest } from '../../helpers/mock-request';

let user: Record<string, unknown>;
let status: Record<string, string>;
let owns: boolean;

beforeEach(() => {
  jest.clearAllMocks();
  user = {
    isMultiBusinessOwner: true,
    activeOrganizationId: 'second',
    organizationId: 'home',
    organization: { status: 'active' },
    teamMemberships: [],
  };
  status = { home: 'active', second: 'active' };
  owns = true;
  mockPrisma.user.findUnique.mockImplementation(async () => user);
  mockPrisma.organization.findUnique.mockImplementation(
    async ({ where }: { where: { id: string } }) => ({
      status: status[where.id],
    })
  );
  mockPrisma.organization.findMany.mockResolvedValue([]);
  mockPrisma.businessOwnership.findUnique.mockImplementation(async () => ({
    isActive: owns,
  }));
});

const ask = async (route: (request: never) => Promise<Response>) => {
  const res = await route(createMockNextRequest() as never);
  return { status: res.status, body: await res.json() };
};

describe.each([
  [
    'withAuth',
    withAuth(async (_r, { clientId, role }) =>
      NextResponse.json({ business: clientId, role })
    ),
  ],
  [
    'withOrg',
    withOrg(async (_r, { org, role }) =>
      NextResponse.json({ business: org.id, role })
    ),
  ],
])('%s', (_name, route) => {
  it('answers for the business switched to', async () => {
    expect((await ask(route)).body).toEqual({
      business: 'second',
      role: 'owner',
    });
  });

  it.each([
    ['nothing is switched', { activeOrganizationId: null }],
    ['the home business is chosen', { activeOrganizationId: 'home' }],
    ['the user owns one business', { isMultiBusinessOwner: false }],
  ])('answers for the home business when %s', async (_when, change) => {
    Object.assign(user, change);
    expect((await ask(route)).body.business).toBe('home');
  });

  it('ignores a switch to a business no longer owned', async () => {
    owns = false;
    expect((await ask(route)).body.business).toBe('home');
  });

  it('uses the role held in the business switched to', async () => {
    user.teamMemberships = [
      { organizationId: 'home', role: 'owner' },
      { organizationId: 'second', role: 'collaborator' },
    ];
    expect((await ask(route)).body.role).toBe('collaborator');
  });

  it('refuses a suspended business that was switched to', async () => {
    status.second = 'suspended';
    const { status: code, body } = await ask(route);
    expect(code).toBe(403);
    expect(body.code).toBe('TENANT_SUSPENDED');
  });

  it('refuses a suspended home business', async () => {
    Object.assign(user, {
      activeOrganizationId: null,
      organization: { status: 'suspended' },
    });
    expect((await ask(route)).status).toBe(403);
  });

  it('still works in a second business when the home one is suspended', async () => {
    user.organization = { status: 'suspended' };
    expect((await ask(route)).body.business).toBe('second');
  });
});

it.each([
  ['the list of businesses', childBusinesses],
  ['the client list', clients],
])('%s stays with the home business after a switch', async (_name, route) => {
  await ask(route);
  expect(mockPrisma.organization.findMany.mock.calls[0][0].where).toEqual({
    parentOrgId: 'home',
  });
});
