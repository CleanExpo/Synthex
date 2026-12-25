/**
 * @jest-environment node
 */
/** Intake check for the page patterns hit by Google's late-2026 updates. */

const mockFetch = jest.fn();
jest.mock('@/lib/security/validate-url', () => ({
  fetchExternalUrl: (...args: unknown[]) => mockFetch(...args),
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import {
  assessPagePatterns,
  checkSearchUpdateRisk,
} from '@/lib/seo/search-update-risk';

const SITE = 'https://example.com.au';
const pages = (paths: string[]) => paths.map(p => `${SITE}${p}`);
const many = (n: number, path: (i: number) => string) =>
  pages(Array.from({ length: n }, (_, i) => path(i)));
const sitemap = (urls: string[]) =>
  `<urlset>${urls.map(u => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;

/** Serve the given bodies by URL; anything else is a 404. */
function serve(bodies: Record<string, string>) {
  mockFetch.mockImplementation(async (url: string) =>
    url in bodies
      ? new Response(bodies[url])
      : new Response('', { status: 404 })
  );
}

describe('assessPagePatterns', () => {
  it('flags pages that share a pattern and says what to check', () => {
    const [finding, ...rest] = assessPagePatterns(
      many(8, i => `/carpet-cleaning-suburb${i}`)
    );
    expect(finding).toContain('8 pages start with /carpet-cleaning-…');
    expect(rest).toEqual([]);
  });

  it('flags a locations folder', () => {
    expect(
      assessPagePatterns(many(8, i => `/locations/suburb${i}/`))[0]
    ).toContain('8 pages sit in a locations folder');
  });

  it('flags definition hubs, comparison lists and dated addresses', () => {
    const findings = assessPagePatterns([
      ...many(10, i => `/blog/what-is-term${i}`),
      ...many(5, i => `/blog/best-tool${i}-2027`),
    ]).join('\n');
    expect(findings).toContain('10 pages look like "what is"');
    expect(findings).toContain('5 pages look like "best"');
    expect(findings).toContain('5 page addresses contain a year');
  });

  it('stays quiet for a small ordinary site, article openers and duplicates', () => {
    expect(
      assessPagePatterns([
        ...pages(['/', '/about', '/contact', '/carpet-cleaning-brisbane']),
        ...many(20, i => `/blog/how-to-clean-thing${i}`),
        ...many(20, () => '/water-damage-help'),
        'not a url',
      ])
    ).toEqual([]);
  });
});

describe('checkSearchUpdateRisk', () => {
  it('follows the robots.txt sitemap line and a sitemap index', async () => {
    serve({
      [`${SITE}/robots.txt`]: `User-agent: *\nSitemap: ${SITE}/index.xml`,
      [`${SITE}/index.xml`]: `<sitemapindex><sitemap><loc>${SITE}/a.xml</loc></sitemap><sitemap><loc>${SITE}/gone.xml</loc></sitemap></sitemapindex>`,
      [`${SITE}/a.xml`]: sitemap(many(9, i => `/drain-repair-suburb${i}`)),
    });
    const risk = await checkSearchUpdateRisk(`${SITE}/home`);
    expect(risk.status).toBe('read');
    expect(risk.pagesRead).toBe(9);
    expect(risk.findings).toHaveLength(2);
    expect(risk.findings[0]).toContain('1 of 2 sitemap files');
  });

  it('says so when the index holds more files than it reads', async () => {
    const file = (i: number) => `${SITE}/s${i}.xml`;
    serve({
      [`${SITE}/sitemap.xml`]: `<sitemapindex>${Array.from({ length: 7 }, (_, i) => `<sitemap><loc>${file(i)}</loc></sitemap>`).join('')}</sitemapindex>`,
      ...Object.fromEntries(
        Array.from({ length: 7 }, (_, i) => [
          file(i),
          sitemap(pages([`/page${i}`])),
        ])
      ),
    });
    expect(await checkSearchUpdateRisk(SITE)).toEqual({
      status: 'read',
      pagesRead: 5,
      findings: [
        'We read 5 of 7 sitemap files, so some pages were not checked.',
      ],
    });
  });

  it('does not count a web page served in place of a sitemap file', async () => {
    serve({
      [`${SITE}/sitemap.xml`]: `<sitemapindex><sitemap><loc>${SITE}/a.xml</loc></sitemap><sitemap><loc>${SITE}/b.xml</loc></sitemap></sitemapindex>`,
      [`${SITE}/a.xml`]: sitemap(pages(['/', '/about'])),
      [`${SITE}/b.xml`]: '<html></html>',
    });
    expect((await checkSearchUpdateRisk(SITE)).findings).toEqual([
      'We read 1 of 2 sitemap files, so some pages were not checked.',
    ]);
  });

  it('falls back to /sitemap.xml and reports a clean read as clean', async () => {
    serve({ [`${SITE}/sitemap.xml`]: sitemap(pages(['/', '/about'])) });
    expect(await checkSearchUpdateRisk(SITE)).toEqual({
      status: 'read',
      pagesRead: 2,
      findings: [],
    });
  });

  it.each([
    ['no sitemap', () => serve({})],
    [
      'a blocked or failed fetch',
      () => mockFetch.mockRejectedValue(new Error('blocked')),
    ],
    [
      'a web page in place of the sitemap',
      () => serve({ [`${SITE}/sitemap.xml`]: '<html></html>' }),
    ],
    [
      'an oversized sitemap',
      () =>
        serve({
          [`${SITE}/sitemap.xml`]:
            sitemap(pages(['/a'])) + ' '.repeat(5 * 1024 * 1024),
        }),
    ],
  ])('says it could not check on %s', async (_name, arrange) => {
    arrange();
    const risk = await checkSearchUpdateRisk(SITE);
    expect(risk.status).toBe('unreadable');
    expect(risk.findings[0]).toContain('could not read a sitemap');
  });
});
