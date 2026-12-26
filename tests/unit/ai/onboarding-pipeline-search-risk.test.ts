/**
 * @jest-environment node
 */
/** The intake scan passes the search-risk findings to the review page. */
jest.mock('@/lib/ai/providers', () => ({
  getAIProvider: () => {
    throw new Error('no ai');
  },
}));
jest.mock('@/lib/ai/website-analyzer', () => ({
  analyzeWebsite: () => Promise.reject(new Error('skip')),
}));
const mockCheck = jest.fn();
jest.mock('@/lib/seo/search-update-risk', () => ({
  checkSearchUpdateRisk: (...args: unknown[]) => mockCheck(...args),
}));

import { runOnboardingPipeline } from '@/lib/ai/onboarding-pipeline';

const realFetch = global.fetch;
afterAll(() => {
  global.fetch = realFetch;
});

it('returns the findings as quick wins', async () => {
  global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
  mockCheck.mockResolvedValue({
    status: 'unreadable',
    pagesRead: 0,
    findings: ['We could not read a sitemap'],
  });
  const result = await runOnboardingPipeline({
    url: 'https://example.com.au',
    businessName: 'Sample Cafe',
  });
  expect(mockCheck).toHaveBeenCalledWith('https://example.com.au');
  expect(result.quickWins).toEqual(['We could not read a sitemap']);
});
