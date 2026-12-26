/**
 * Guard for the BYOK credential injector.
 *
 * Regression: PROVIDER_MAP mapped `openai -> 'openrouter'`, so a user's OpenAI
 * secret was sent as a Bearer token to openrouter.ai (failed call + secret leaked
 * to a third party). And a key flagged isValid:false was used anyway.
 *
 * These fire if either regresses.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

const mockFindMany = jest.fn<(a: unknown) => Promise<unknown[]>>();
const mockBusiness = jest.fn<() => Promise<string | null>>();
const mockDecrypt = jest.fn();

jest.mock('@/lib/prisma', () => ({
  prisma: {
    aPICredential: { findMany: (a: unknown) => mockFindMany(a) },
  },
}));
jest.mock('@/lib/encryption/api-key-encryption', () => ({
  decryptApiKey: (...a: unknown[]) => mockDecrypt(...a),
}));
jest.mock('@/lib/logger', () => ({
  logger: { warn: jest.fn(), error: jest.fn() },
}));
jest.mock('@/lib/ai/providers', () => ({ getAIProvider: jest.fn() }));
jest.mock('@/lib/multi-business/business-scope', () => ({
  getEffectiveOrganizationId: () => mockBusiness(),
}));
jest.mock('@/lib/ai/platform-keys', () => ({ hasPlatformAIKey: jest.fn() }));

import {
  resolveProviderName,
  getUserProviderApiKey,
  getUserAICredentials,
} from '@/lib/ai/api-credential-injector';

describe('api-credential-injector — provider mapping never leaks keys cross-provider', () => {
  it('routes an OpenAI key to the OpenAI provider, never OpenRouter', () => {
    expect(resolveProviderName('openai')).toBe('openai');
    expect(resolveProviderName('OpenAI')).toBe('openai');
  });

  it('keeps every provider mapped to its own factory', () => {
    expect(resolveProviderName('openrouter')).toBe('openrouter');
    expect(resolveProviderName('anthropic')).toBe('anthropic');
    expect(resolveProviderName('google')).toBe('google');
  });
});

describe('api-credential-injector — invalid keys are refused, not used', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns null (does not decrypt) when the stored key was marked invalid', async () => {
    mockFindMany.mockResolvedValue([
      {
        id: 'cred-1',
        encryptedKey: 'enc',
        isValid: false,
        lastValidatedAt: new Date(),
      },
    ]);

    const key = await getUserProviderApiKey('user-1', 'openai');

    expect(key).toBeNull();
    expect(mockDecrypt).not.toHaveBeenCalled();
  });

  it('decrypts and returns a valid key', async () => {
    mockFindMany.mockResolvedValue([
      {
        id: 'cred-2',
        encryptedKey: 'enc',
        isValid: true,
        lastValidatedAt: new Date(),
      },
    ]);
    mockDecrypt.mockReturnValue('sk-real');

    const key = await getUserProviderApiKey('user-1', 'openai');

    expect(key).toBe('sk-real');
  });
});

describe('api-credential-injector — a key only pays for its own business', () => {
  type Row = { organizationId: string | null; encryptedKey: string };
  const stored: Row[] = [
    { organizationId: 'A', encryptedKey: 'key-of-A' },
    { organizationId: 'B', encryptedKey: 'key-of-B' },
    { organizationId: null, encryptedKey: 'own-key' },
  ];
  /** Applies the query's own OR filter, so a missing filter shows up. */
  const store = (rows: (Row & Record<string, unknown>)[]) =>
    mockFindMany.mockImplementation(async (query: unknown) => {
      const { OR } = (
        query as { where: { OR?: { organizationId: string | null }[] } }
      ).where;
      return rows
        .filter(r => !OR || OR.some(o => o.organizationId === r.organizationId))
        .map(r => ({ id: r.encryptedKey, isValid: true, ...r }));
    });
  beforeEach(() => {
    jest.clearAllMocks();
    mockDecrypt.mockImplementation((k: unknown) => k);
    mockBusiness.mockResolvedValue('B');
  });
  const keyFor = async (...a: [string | null] | []) =>
    (await getUserAICredentials('u', ...a))?.apiKey ?? null;

  it("never uses another business's key, even when it is the only one", async () => {
    store([stored[0]]);
    expect(await keyFor()).toBeNull();
    expect(await keyFor('B')).toBeNull();
  });

  it('a bad or unreadable business key does not hide a good personal one', async () => {
    const bad = { ...stored[1], isValid: false, lastValidatedAt: new Date() };
    store([bad, stored[2]]);
    expect(await keyFor()).toBe('own-key');
    mockDecrypt.mockImplementation((k: unknown) => {
      if (k === 'key-of-B') throw new Error('unreadable');
      return k;
    });
    store([stored[1], stored[2]]);
    expect(await keyFor()).toBe('own-key');
  });

  it("uses the current business's key, then the person's own", async () => {
    store(stored);
    expect(await keyFor()).toBe('key-of-B');
    expect(await keyFor('A')).toBe('key-of-A');
    expect(await keyFor(null)).toBe('own-key');
    store([stored[0], stored[2]]);
    expect(await keyFor()).toBe('own-key');
  });
});
