/**
 * Search update risk — reads a site's sitemap at intake and names the page
 * patterns that lost traffic in Google's November and December 2026 updates.
 *
 * It reads URLs only, never page content, so every finding is something for a
 * person to check and not a verdict. The counts below are ours: Google publishes
 * no page-count threshold.
 *
 * Policies behind the checks:
 * https://developers.google.com/search/docs/essentials/spam-policies
 * (doorway abuse, scaled content abuse).
 *
 * ENVIRONMENT VARIABLES: None required
 */

import { logger } from '@/lib/logger';
import {
  parseSitemap,
  parseSitemapIndex,
} from '@/lib/marketing-intelligence/crawl-core';
import { fetchExternalUrl } from '@/lib/security/validate-url';

const TIMEOUT_MS = 8_000;
const MAX_XML_BYTES = 5 * 1024 * 1024;
const MAX_CHILD_SITEMAPS = 5;

const MIN_SAME_PATTERN = 8;
const MIN_AREA_PAGES = 8;
const MIN_DEFINITIONS = 10;
const MIN_COMPARISONS = 5;
const MIN_YEAR_PAGES = 3;

const AREA_FOLDER =
  /^(locations?|areas?|service-areas?|areas-we-serve|suburbs?|cities|regions?)$/;
const DEFINITION = /^(what-is|what-are|what-does)-|-(definition|meaning)$/;
const COMPARISON = /^(best|top)-|(^|-)(alternatives?|vs)(-|$)/;
const YEAR = /(^|-)20\d{2}(-|$)/;
/** Openers shared by ordinary articles, which say nothing about copied pages. */
const ARTICLE_OPENER =
  /^(how|what|why|when|where|who|which|can|do|does|is|are|should|the|a|an|best|top|\d+)$/;

export interface SearchUpdateRisk {
  /** 'unreadable' means nothing was checked. It is never a clean result. */
  status: 'read' | 'unreadable';
  pagesRead: number;
  findings: string[];
}

/** Name the risky patterns in a list of page URLs. Pure. */
export function assessPagePatterns(urls: string[]): string[] {
  const families = new Map<string, number>();
  let areaPages = 0;
  let definitions = 0;
  let comparisons = 0;
  let yearPages = 0;

  for (const url of new Set(urls)) {
    let segments: string[];
    try {
      segments = new URL(url).pathname.toLowerCase().split('/').filter(Boolean);
    } catch {
      continue;
    }
    const slug = segments.pop()?.replace(/\.(html?|php|aspx?)$/, '');
    if (!slug) continue;

    if (DEFINITION.test(slug)) definitions++;
    if (COMPARISON.test(slug)) comparisons++;
    if (YEAR.test(slug)) yearPages++;
    if (segments.some(s => AREA_FOLDER.test(s))) {
      areaPages++;
      continue;
    }
    const words = slug.split('-');
    if (words.length >= 3 && !ARTICLE_OPENER.test(words[0])) {
      const family = `/${[...segments, `${words[0]}-${words[1]}`].join('/')}-…`;
      families.set(family, (families.get(family) ?? 0) + 1);
    }
  }

  const findings: string[] = [];
  const [family, count] = [...families].sort((a, b) => b[1] - a[1])[0] ?? [
    '',
    0,
  ];
  if (count >= MIN_SAME_PATTERN) {
    findings.push(
      `${count} pages start with ${family} Check that each has its own jobs, photos or prices. If only the place or product name changes, combine them.`
    );
  }
  if (areaPages >= MIN_AREA_PAGES) {
    findings.push(
      `${areaPages} pages sit in a locations folder. Keep the ones with real local work on them and combine the rest.`
    );
  }
  if (comparisons >= MIN_COMPARISONS) {
    findings.push(
      `${comparisons} pages look like "best", "alternatives" or "vs" lists. Check that none simply ranks this business first.`
    );
  }
  if (definitions >= MIN_DEFINITIONS) {
    findings.push(
      `${definitions} pages look like "what is" definitions. Check that each helps this business's own customers and adds first-hand knowledge.`
    );
  }
  if (yearPages >= MIN_YEAR_PAGES) {
    findings.push(
      `${yearPages} page addresses contain a year. Check that the content was really updated for that year.`
    );
  }
  return findings;
}

async function readText(
  url: string,
  signal: AbortSignal
): Promise<string | null> {
  const res = await fetchExternalUrl(url, {
    headers: { 'User-Agent': 'SynthexBot/1.0 (+https://synthex.social)' },
    signal,
  });
  if (!res.ok || !res.body) return null;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_XML_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Read the site's sitemap and assess it. Never throws. */
export async function checkSearchUpdateRisk(
  siteUrl: string
): Promise<SearchUpdateRisk> {
  // One deadline for the whole check, so intake never waits on a slow sitemap.
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const read = (url: string) => readText(url, signal).catch(() => null);
  let urls: string[] = [];
  let filesInIndex = 0;
  let filesRead = 0;

  try {
    const { origin } = new URL(siteUrl);
    const robots = await read(`${origin}/robots.txt`);
    const sitemapUrl =
      robots?.match(/^\s*sitemap:\s*(\S+)/im)?.[1] ?? `${origin}/sitemap.xml`;
    const xml = await read(new URL(sitemapUrl, origin).href);
    if (xml) {
      const children = parseSitemapIndex(xml);
      const files = children.length
        ? await Promise.all(children.slice(0, MAX_CHILD_SITEMAPS).map(read))
        : [xml];
      filesInIndex = children.length;
      filesRead = files.filter(file => file?.includes('<urlset')).length;
      urls = files.flatMap(file =>
        file ? [...parseSitemap(file).keys()] : []
      );
    }
  } catch (error) {
    logger.warn('[search-update-risk] Sitemap check failed', {
      error: String(error),
    });
  }

  if (urls.length === 0) {
    return {
      status: 'unreadable',
      pagesRead: 0,
      findings: [
        'We could not read a sitemap, so page patterns were not checked. Add one and submit it in Google Search Console.',
      ],
    };
  }
  const findings = assessPagePatterns(urls);
  if (filesRead < filesInIndex) {
    // First, because the review page shows only the first five lines.
    findings.unshift(
      `We read ${filesRead} of ${filesInIndex} sitemap files, so some pages were not checked.`
    );
  }
  return { status: 'read', pagesRead: urls.length, findings };
}
