/**
 * Credential intake: public POST hardening + admin link creation RBAC.
 */

const mockCheckRateLimit = jest.fn();
const mockClaimLink = jest.fn();
const mockIsLinkConsumed = jest.fn();
const mockReleaseLink = jest.fn();
const mockPrepare = jest.fn();
const mockCreateSecret = jest.fn();
const mockGetMeta = jest.fn();
const mockIsOrgAdmin = jest.fn();
const mockGetUserId = jest.fn();

jest.mock('@/lib/credential-intake/guard', () => ({
  checkRateLimit: (...a: unknown[]) => mockCheckRateLimit(...a),
  claimLink: (...a: unknown[]) => mockClaimLink(...a),
  isLinkConsumed: (...a: unknown[]) => mockIsLinkConsumed(...a),
  releaseLink: (...a: unknown[]) => mockReleaseLink(...a),
  getClientIp: () => '203.0.113.7',
}));

jest.mock('@/lib/vault', () => ({
  VaultService: {
    prepareSecret: (...a: unknown[]) => mockPrepare(...a),
    createSecret: (...a: unknown[]) => mockCreateSecret(...a),
    getSecretMetadata: (...a: unknown[]) => mockGetMeta(...a),
    rotateSecret: jest.fn(),
  },
}));

const mockOrgFind = jest.fn();
const mockUserFind = jest.fn();
jest.mock('@/lib/prisma', () => ({
  prisma: {
    organization: { findUnique: (...a: unknown[]) => mockOrgFind(...a) },
    user: { findUnique: (...a: unknown[]) => mockUserFind(...a) },
  },
}));

jest.mock('@/lib/auth/jwt-utils', () => ({
  getUserIdFromRequestOrCookies: (...a: unknown[]) => mockGetUserId(...a),
}));

jest.mock('@/lib/auth/org-admin', () => ({
  isOrganizationAdmin: (...a: unknown[]) => mockIsOrgAdmin(...a),
}));

const mockIssuerRole = jest.fn();
jest.mock('@/lib/auth/rbac/issuer-rank', () => ({
  ...jest.requireActual('@/lib/auth/rbac/issuer-rank'),
  resolveIssuerRole: (...a: unknown[]) => mockIssuerRole(...a),
}));

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

import { GET, POST } from '@/app/api/credential-intake/route';
import { POST as CREATE_LINK } from '@/app/api/admin/credential-intake-links/route';
import {
  looksLikeApiKey,
  NOT_AN_API_KEY_MESSAGE,
} from '@/lib/credential-intake/validate-key';
import { createCredentialIntakeToken } from '@/lib/credential-intake/tokens';

// Obviously synthetic, assembled at run time: token-shaped enough for the
// validator, never a realistic provider token in source (secret scanners and
// the no-realistic-secret-in-fixtures rule).
const FAKE_ALPHABET = Array.from({ length: 26 }, (_, i) =>
  String.fromCharCode(97 + i)
).join('');
const GOOD_KEY = `FAKE-TEST-${FAKE_ALPHABET}-${1234567890}`;

function req(body: unknown): any {
  return {
    json: async () => body,
    headers: { get: () => null },
    nextUrl: { origin: 'https://synthex.test' },
  };
}

let token: string;
function entry(over: Record<string, unknown> = {}) {
  return {
    provider: 'facebook',
    label: 'Page token',
    secretType: 'oauth_token',
    value: GOOD_KEY,
    ...over,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';
  token = createCredentialIntakeToken({
    organizationId: 'org-1',
    createdByUserId: 'user-1',
  });
  mockOrgFind.mockResolvedValue({
    id: 'org-1',
    name: 'Acme',
    slug: 'acme',
    status: 'active',
  });
  mockUserFind.mockResolvedValue({ id: 'user-1' });
  mockIssuerRole.mockResolvedValue('viewer');
  mockCheckRateLimit.mockResolvedValue({ status: 'allowed' });
  mockClaimLink.mockResolvedValue('claimed');
  mockPrepare.mockReturnValue({ encrypted: 'enc', masked: '****' });
  mockGetMeta.mockResolvedValue(null);
  mockCreateSecret.mockResolvedValue({ slug: 's', maskedValue: '****' });
});

describe('looksLikeApiKey', () => {
  it('accepts a realistic token', () => {
    expect(looksLikeApiKey('oauth_token', GOOD_KEY)).toBe(true);
  });
  it.each([
    ['hunter2', 'short'],
    ['My Password is Summer2024!', 'whitespace'],
    ['correct-horse-battery-staple', 'passphrase'],
    ['aaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'low diversity'],
    ['P@ssw0rd!P@ssw0rd!P@ssw0rd!', 'symbols outside charset'],
  ])('rejects %s (%s)', value => {
    expect(looksLikeApiKey('api_key', value)).toBe(false);
  });
});

describe('POST /api/credential-intake', () => {
  it('rejects the removed custom secretType', async () => {
    const res = await POST(
      req({ token, entries: [entry({ secretType: 'custom' })] })
    );
    expect(res.status).toBe(400);
    expect(mockCreateSecret).not.toHaveBeenCalled();
  });

  it('rejects a password-like value without echoing it', async () => {
    const value = 'Summer Holiday 2024!';
    const res = await POST(req({ token, entries: [entry({ value })] }));
    const text = JSON.stringify(await res.json());
    expect(res.status).toBe(400);
    expect(text).toContain('Connect');
    expect(text).not.toContain(value);
    expect(NOT_AN_API_KEY_MESSAGE).toContain('Never send passwords');
    expect(mockClaimLink).not.toHaveBeenCalled();
  });

  it('accepts a valid key and consumes the link', async () => {
    const res = await POST(req({ token, entries: [entry()] }));
    expect(res.status).toBe(200);
    expect(mockClaimLink).toHaveBeenCalledWith(token, expect.any(Number));
    expect(mockCreateSecret).toHaveBeenCalledTimes(1);
  });

  it('returns 429 when the rate limit is exceeded', async () => {
    mockCheckRateLimit.mockResolvedValue({
      status: 'limited',
      retryAfterSeconds: 120,
    });
    const res = await POST(req({ token, entries: [entry()] }));
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('120');
    expect(mockCreateSecret).not.toHaveBeenCalled();
  });

  it('fails closed (503) when the shared limiter is unavailable', async () => {
    mockCheckRateLimit.mockResolvedValue({ status: 'unavailable' });
    const res = await POST(req({ token, entries: [entry()] }));
    expect(res.status).toBe(503);
  });

  it('rejects a reused link', async () => {
    mockClaimLink.mockResolvedValue('consumed');
    const res = await POST(req({ token, entries: [entry()] }));
    expect(res.status).toBe(410);
    expect(mockCreateSecret).not.toHaveBeenCalled();
  });

  it('releases the link when storage fails', async () => {
    mockCreateSecret.mockResolvedValue(null);
    const res = await POST(req({ token, entries: [entry()] }));
    expect(res.status).toBe(500);
    expect(mockReleaseLink).toHaveBeenCalledWith(token);
  });
});

function getReq(tok: string): any {
  return {
    headers: { get: () => null },
    nextUrl: {
      origin: 'https://synthex.test',
      searchParams: new URLSearchParams({ token: tok }),
    },
  };
}

describe('GET /api/credential-intake', () => {
  it('shows the form when Redis is unavailable (POST still fails closed)', async () => {
    mockCheckRateLimit.mockResolvedValue({ status: 'unavailable' });
    mockIsLinkConsumed.mockResolvedValue('unavailable');
    const res = await GET(getReq(token));
    expect(res.status).toBe(200);
  });

  it('returns 429 when the resolve limit is exceeded', async () => {
    mockCheckRateLimit.mockResolvedValue({
      status: 'limited',
      retryAfterSeconds: 60,
    });
    const res = await GET(getReq(token));
    expect(res.status).toBe(429);
  });

  it('returns 410 for a used link', async () => {
    mockIsLinkConsumed.mockResolvedValue('consumed');
    const res = await GET(getReq(token));
    expect(res.status).toBe(410);
  });
});

describe('POST /api/admin/credential-intake-links', () => {
  it('401s without a session', async () => {
    mockGetUserId.mockResolvedValue(null);
    const res = await CREATE_LINK(req({ organizationId: 'org-1' }));
    expect(res.status).toBe(401);
  });

  it('403s a non-admin of the target org', async () => {
    mockGetUserId.mockResolvedValue('user-2');
    mockIsOrgAdmin.mockResolvedValue(false);
    const res = await CREATE_LINK(req({ organizationId: 'org-1' }));
    expect(res.status).toBe(403);
    expect(mockIsOrgAdmin).toHaveBeenCalledWith('user-2', 'org-1');
  });

  it('403s a signed-in caller with no target org before validating the body', async () => {
    mockGetUserId.mockResolvedValue('user-2');
    mockIsOrgAdmin.mockResolvedValue(false);
    const res = await CREATE_LINK(req({}));
    expect(res.status).toBe(403);
    // No schema details for a caller who is not an admin (JEV J11 SCOPE).
    expect(JSON.stringify(await res.json())).not.toContain('fieldErrors');
  });

  it('400s an org admin whose body fails validation', async () => {
    mockGetUserId.mockResolvedValue('user-1');
    mockIsOrgAdmin.mockResolvedValue(true);
    const res = await CREATE_LINK(
      req({ organizationId: 'org-1', expiresInHours: 999 })
    );
    expect(res.status).toBe(400);
    expect(mockIsOrgAdmin).toHaveBeenCalledWith('user-1', 'org-1');
  });

  // An owner of several businesses has one home organisation, so the member
  // check says no for the others. Ownership of the target must still count.
  it('creates a link for the owner of a second business', async () => {
    mockGetUserId.mockResolvedValue('user-1');
    mockIsOrgAdmin.mockResolvedValue(false);
    mockIssuerRole.mockResolvedValue('owner');
    const res = await CREATE_LINK(req({ organizationId: 'org-1' }));
    expect(res.status).toBe(200);
    expect(mockIssuerRole).toHaveBeenCalledWith('user-1', 'org-1');
  });

  it.each(['admin', 'editor', 'viewer'])(
    '403s a %s who does not belong to the target org',
    async rank => {
      mockGetUserId.mockResolvedValue('user-1');
      mockIsOrgAdmin.mockResolvedValue(false);
      mockIssuerRole.mockResolvedValue(rank);
      const res = await CREATE_LINK(req({ organizationId: 'org-1' }));
      expect(res.status).toBe(403);
    }
  );

  it('creates a link for an org admin', async () => {
    mockGetUserId.mockResolvedValue('user-1');
    mockIsOrgAdmin.mockResolvedValue(true);
    const res = await CREATE_LINK(req({ organizationId: 'org-1' }));
    expect(res.status).toBe(200);
    expect((await res.json()).url).toContain('/credential-intake?token=');
  });
});
