/**
 * OAuth connection-linking CSRF guard + user-session cookie flags.
 *
 * SEAM: GET /api/auth/callback/googleanalytics through createMockNextRequest.
 * Prisma, PKCE store, credentials, encryption, persistence and the session
 * resolver are boundary mocks; Google's endpoints are faked via global fetch.
 * CATCHES: tokens stored for a state user who is not the signed-in user; tokens
 * stored with no session; a PKCE record bound to a different user; the PII
 * `user-session` cookie readable by client script.
 * MISSES: real cookie/JWT resolution (covered by jwt-utils tests).
 */

import crypto from 'crypto';
import { createMockNextRequest } from '@/tests/helpers/mock-request';

const STATE_SECRET = 'test-state-secret-session-binding';

const mockPrisma = {
  platformConnection: {
    findFirst: jest.fn(),
    update: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
  },
  user: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
};
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: mockPrisma,
  prisma: mockPrisma,
}));

const mockRetrievePKCEState = jest.fn();
jest.mock('@/lib/auth/pkce', () => ({
  retrievePKCEState: (...args: unknown[]) => mockRetrievePKCEState(...args),
}));

const mockGetCreds = jest.fn();
jest.mock('@/lib/platform-credentials', () => ({
  getPlatformOAuthCredentials: (...args: unknown[]) => mockGetCreds(...args),
}));

jest.mock('@/lib/security/field-encryption', () => ({
  encryptField: (v: string | null | undefined) => (v == null ? v : `enc:${v}`),
}));

const mockPersist = jest.fn();
jest.mock('@/lib/platform-connections/persistence', () => ({
  persistPlatformConnection: (...args: unknown[]) => mockPersist(...args),
}));

const mockSessionUser = jest.fn();
jest.mock('@/lib/auth/jwt-utils', () => ({
  ...jest.requireActual('@/lib/auth/jwt-utils'),
  getUserIdFromRequestOrCookies: (...args: unknown[]) =>
    mockSessionUser(...args),
  generateToken: () => 'jwt-token',
}));

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

import { GET } from '@/app/api/auth/callback/[platform]/route';

const originalStateSecret = process.env.OAUTH_STATE_SECRET;
const originalFetch = global.fetch;
const params = { params: Promise.resolve({ platform: 'googleanalytics' }) };

function signState(obj: Record<string, unknown>): string {
  const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', STATE_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function callback(state: string) {
  return GET(
    createMockNextRequest({
      url: `http://localhost/api/auth/callback/googleanalytics?code=c&state=${encodeURIComponent(state)}`,
    }),
    params
  );
}

const linkState = () =>
  signState({
    flow: 'integration',
    platform: 'googleanalytics',
    userId: 'user-42',
    organizationId: 'org-7',
    timestamp: Date.now(),
  });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.OAUTH_STATE_SECRET = STATE_SECRET;
  mockGetCreds.mockResolvedValue({ clientId: 'id', clientSecret: 'secret' });
  mockRetrievePKCEState.mockResolvedValue({
    state: 's',
    codeVerifier: '',
    provider: 'googleanalytics',
    redirectUri: 'http://localhost/api/auth/callback/googleanalytics',
    createdAt: Date.now(),
    expiresAt: Date.now() + 300000,
  });
  mockPrisma.platformConnection.findFirst.mockResolvedValue(null);
  mockPrisma.platformConnection.create.mockResolvedValue({ id: 'conn-1' });
  mockPrisma.platformConnection.updateMany.mockResolvedValue({ count: 0 });
  global.fetch = jest.fn(async (url: unknown) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'access-token',
          refresh_token: 'refresh-token',
          expires_in: 3600,
          token_type: 'Bearer',
          scope: 'https://www.googleapis.com/auth/analytics.readonly',
        }),
        text: async () => '',
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: 'g-1',
        name: 'Owner',
        email: 'owner@example.com',
        picture: 'https://example.com/a.png',
      }),
      text: async () => '',
    };
  }) as unknown as typeof global.fetch;
});

afterAll(() => {
  process.env.OAUTH_STATE_SECRET = originalStateSecret;
  global.fetch = originalFetch;
});

function nothingStored() {
  expect(mockPrisma.platformConnection.create).not.toHaveBeenCalled();
  expect(mockPrisma.platformConnection.update).not.toHaveBeenCalled();
  expect(mockPrisma.platformConnection.updateMany).not.toHaveBeenCalled();
}

describe('integration callback — session binding', () => {
  it('rejects and stores nothing when the signed-in user differs from the state user', async () => {
    mockSessionUser.mockResolvedValue('attacker-1');
    const res = await callback(linkState());
    const body = await res.text();
    expect(body).toContain('oauth_session_mismatch');
    nothingStored();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('rejects and stores nothing when there is no session', async () => {
    mockSessionUser.mockResolvedValue(null);
    const res = await callback(linkState());
    expect(await res.text()).toContain('oauth_session_mismatch');
    nothingStored();
  });

  it('rejects when the stored PKCE record is bound to a different user', async () => {
    mockSessionUser.mockResolvedValue('user-42');
    mockRetrievePKCEState.mockResolvedValue({
      state: 's',
      codeVerifier: '',
      provider: 'googleanalytics',
      redirectUri: 'x',
      linkToUserId: 'someone-else',
      createdAt: Date.now(),
      expiresAt: Date.now() + 300000,
    });
    const res = await callback(linkState());
    expect(await res.text()).toContain('oauth_session_mismatch');
    nothingStored();
  });

  it('stores the connection when the session user matches the state user', async () => {
    mockSessionUser.mockResolvedValue('user-42');
    await callback(linkState());
    expect(mockPersist).toHaveBeenCalledTimes(1);
    expect(mockPersist.mock.calls[0][0]).toMatchObject({
      userId: 'user-42',
      organizationId: 'org-7',
    });
  });
});

describe('login flow — user-session cookie', () => {
  it('works without a session and sets user-session httpOnly + sameSite lax', async () => {
    mockSessionUser.mockResolvedValue(null);
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'u-9',
      email: 'owner@example.com',
      name: 'Owner',
      avatar: null,
      authProvider: 'google',
      onboardingComplete: true,
      apiKeyConfigured: true,
      organizationId: null,
    });
    mockPrisma.user.update.mockImplementation(async ({ data }) => ({
      id: 'u-9',
      email: 'owner@example.com',
      name: 'Owner',
      avatar: null,
      authProvider: 'google',
      onboardingComplete: true,
      apiKeyConfigured: true,
      organizationId: null,
      ...data,
    }));
    const state = signState({ flow: 'login', timestamp: Date.now() });
    const res = await callback(state);
    const cookie = res.cookies.get('user-session');
    expect(cookie).toBeDefined();
    const header = res.headers.get('set-cookie') ?? '';
    const userSession = header
      .split(/,\s*(?=[a-z-]+=)/i)
      .find(c => c.startsWith('user-session='));
    expect(userSession).toMatch(/HttpOnly/i);
    expect(userSession).toMatch(/SameSite=lax/i);
    expect(res.cookies.get('auth-token')?.value).toBe('jwt-token');
  });
});
