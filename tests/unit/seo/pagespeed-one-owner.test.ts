/**
 * One owner for the PageSpeed Insights request (07/12/2026).
 *
 * Three call sites built the request themselves with
 * `searchParams.set('category', ...)` four times. `set` replaces, so only
 * BEST_PRACTICES was ever requested: the scheduled audit then read SEO = 0,
 * which made every stored overall score 0 and made regression alerts
 * impossible. A failed PageSpeed call was also stored as a real score of 0.
 *
 * The request is now built only by lib/seo/pagespeed-service.ts. This file
 * proves the request carries all four categories, that a scheduled audit
 * refuses (never scores 0) when PageSpeed is unavailable, and that no other
 * file builds its own request.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

jest.mock('@/lib/prisma', () => ({ prisma: {} }));

import {
  buildPageSpeedUrl,
  PAGESPEED_CATEGORIES,
} from '@/lib/seo/pagespeed-service';
import {
  runScheduledAudit,
  PageSpeedUnavailableError,
} from '@/lib/seo/audit-scheduler';

const realFetch = global.fetch;

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

const ALL_FOUR = ['PERFORMANCE', 'ACCESSIBILITY', 'SEO', 'BEST_PRACTICES'];

function psiBody() {
  return {
    lighthouseResult: {
      categories: {
        performance: { score: 0.5 },
        seo: { score: 0.9 },
        accessibility: { score: 0.8 },
        'best-practices': { score: 0.7 },
      },
      audits: {
        'meta-description': {
          score: 0,
          title: 'Document does not have a meta description',
          description: 'Add one.',
        },
      },
    },
  };
}

describe('buildPageSpeedUrl', () => {
  test('requests all four categories, not just the last one', () => {
    const u = new URL(buildPageSpeedUrl('https://example.com', 'mobile', ''));
    expect(u.searchParams.getAll('category')).toEqual(ALL_FOUR);
    expect([...PAGESPEED_CATEGORIES]).toEqual(ALL_FOUR);
    expect(u.searchParams.get('url')).toBe('https://example.com');
    expect(u.searchParams.get('strategy')).toBe('mobile');
    expect(u.searchParams.has('key')).toBe(false);
  });

  test('adds the API key only when one is given', () => {
    const u = new URL(
      buildPageSpeedUrl('https://example.com', 'desktop', 'k1')
    );
    expect(u.searchParams.get('key')).toBe('k1');
  });
});

describe('runScheduledAudit', () => {
  test('asks PageSpeed for all four categories and scores from all of them', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue({ ok: true, json: async () => psiBody() });
    global.fetch = fetchMock as unknown as typeof fetch;

    const r = await runScheduledAudit('https://example.com');

    const requested = new URL(String(fetchMock.mock.calls[0][0]));
    expect(requested.searchParams.getAll('category')).toEqual(ALL_FOUR);
    expect(r.lighthouse).toEqual({
      performance: 50,
      seo: 90,
      accessibility: 80,
      bestPractices: 70,
    });
    // 50*0.3 + 90*0.4 + 80*0.15 + 70*0.15 = 73.5 -> 74
    expect(r.score).toBe(74);
    expect(r.issues[0].title).toBe('Document does not have a meta description');
  });

  test('a non-OK PageSpeed response is refused, never stored as a score of 0', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 429 }) as unknown as typeof fetch;

    await expect(
      runScheduledAudit('https://example.com')
    ).rejects.toBeInstanceOf(PageSpeedUnavailableError);
  });

  test('a 200 answer missing a category score is refused, never scored as 0', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        lighthouseResult: {
          categories: { 'best-practices': { score: 0.7 } },
          audits: {},
        },
      }),
    }) as unknown as typeof fetch;

    await expect(
      runScheduledAudit('https://example.com')
    ).rejects.toBeInstanceOf(PageSpeedUnavailableError);
  });

  test('a category score of null (Lighthouse error) is refused, never scored as 0', async () => {
    const body = psiBody();
    (body.lighthouseResult.categories.seo as { score: number | null }).score =
      null;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => body,
    }) as unknown as typeof fetch;

    await expect(
      runScheduledAudit('https://example.com')
    ).rejects.toBeInstanceOf(PageSpeedUnavailableError);
  });

  test('a network failure is refused, never stored as a score of 0', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('network down')) as unknown as typeof fetch;

    await expect(
      runScheduledAudit('https://example.com')
    ).rejects.toBeInstanceOf(PageSpeedUnavailableError);
  });
});

describe('only lib/seo/pagespeed-service.ts builds the PageSpeed request', () => {
  const ROOT = join(__dirname, '..', '..', '..');
  const OWNER = 'lib/seo/pagespeed-service.ts';
  // Named limit: these request ONE category through a fixed string, which is
  // correct as written. Each may name the endpoint exactly as many times as it
  // does today, so a NEW builder fails here even inside one of these files.
  const SINGLE_CATEGORY_STRINGS = new Map<string, number>([
    ['lib/ai/onboarding-pipeline.ts', 1],
    ['lib/authority/design-audit/performance-checker.ts', 1],
    ['lib/vetting/business-vetting.ts', 2], // mobile + desktop
  ]);
  const ENDPOINT = 'pagespeedonline/v5/runPagespeed';
  const countEndpoint = (text: string) => text.split(ENDPOINT).length - 1;

  function walk(dir: string, out: string[]): string[] {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, out);
      else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(full);
    }
    return out;
  }

  test('no other file under lib/ or app/ names the runPagespeed endpoint', () => {
    const files = [
      ...walk(join(ROOT, 'lib'), []),
      ...walk(join(ROOT, 'app'), []),
    ];
    // Positive control: the scan must reach the owner, or an empty result means nothing.
    const rel = files.map(f => relative(ROOT, f).split(sep).join('/'));
    expect(rel).toContain(OWNER);

    const offenders = rel.filter((r, i) => {
      if (r === OWNER) return false;
      const allowed = SINGLE_CATEGORY_STRINGS.get(r) ?? 0;
      return countEndpoint(readFileSync(files[i], 'utf8')) > allowed;
    });
    expect(offenders).toEqual([]);

    // Positive control: each allowed file still holds its one known string,
    // so the counts above are not stale.
    for (const [file, n] of SINGLE_CATEGORY_STRINGS) {
      expect(countEndpoint(readFileSync(join(ROOT, file), 'utf8'))).toBe(n);
    }
  });

  test("no file sets the 'category' parameter with set(), which keeps only the last", () => {
    const files = [
      ...walk(join(ROOT, 'lib'), []),
      ...walk(join(ROOT, 'app'), []),
    ];
    const offenders = files
      .filter(f =>
        /searchParams\.set\(\s*['"]category['"]/.test(readFileSync(f, 'utf8'))
      )
      .map(f => relative(ROOT, f).split(sep).join('/'));
    expect(offenders).toEqual([]);
  });
});
