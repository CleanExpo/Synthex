/**
 * SSRF regression tests for the outbound fetches in lib/ai/onboarding-pipeline.ts.
 */
jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));
jest.mock('@/lib/ai/providers', () => ({
  getAIProvider: jest.fn(() => {
    throw new Error('no ai');
  }),
}));
jest.mock('@/lib/ai/website-analyzer', () => ({
  analyzeWebsite: jest.fn().mockRejectedValue(new Error('skip')),
}));

import { lookup } from 'node:dns/promises';
import { runOnboardingPipeline } from '@/lib/ai/onboarding-pipeline';

const mockLookup = lookup as unknown as jest.Mock;
const fetchMock = jest.fn();

/** Fetch calls aimed at the user-supplied target (excludes the fixed Google PageSpeed API). */
const targetCalls = () =>
  fetchMock.mock.calls.filter(c => !String(c[0]).includes('googleapis.com'));

const run = (url: string) =>
  runOnboardingPipeline({ url, businessName: 'Test Pty Ltd' }).catch(
    () => undefined
  );

beforeEach(() => {
  fetchMock.mockReset();
  mockLookup.mockReset();
  mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  global.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockImplementation(
    async () =>
      new Response('<html><head><title>Hi</title></head></html>', {
        status: 200,
      })
  );
});

describe('onboarding-pipeline SSRF guard', () => {
  it.each([
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost/',
    'http://10.0.0.1/',
    'http://[::1]/',
    'file:///etc/passwd',
  ])('never fetches %s', async url => {
    await run(url);
    expect(targetCalls()).toHaveLength(0);
  });

  it('never fetches a hostname that resolves to a private IP', async () => {
    mockLookup.mockResolvedValue([{ address: '10.1.2.3', family: 4 }]);
    await run('https://evil.example.com');
    expect(targetCalls()).toHaveLength(0);
  });

  it('fetches an allowed public URL with manual redirect handling', async () => {
    await run('https://example.com');
    expect(targetCalls().length).toBeGreaterThan(0);
    for (const call of targetCalls()) {
      expect(call[1]).toEqual(expect.objectContaining({ redirect: 'manual' }));
    }
  });

  it('refuses to follow a redirect to a private IP', async () => {
    fetchMock.mockImplementation(async (u: string) =>
      String(u).includes('example.com')
        ? new Response(null, {
            status: 302,
            headers: { location: 'http://169.254.169.254/' },
          })
        : new Response('', { status: 200 })
    );
    await run('https://example.com');
    expect(
      fetchMock.mock.calls.some(c => String(c[0]).includes('169.254.169.254'))
    ).toBe(false);
  });
});
