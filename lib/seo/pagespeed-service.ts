/**
 * PageSpeed Insights Service
 *
 * Provides comprehensive PageSpeed analysis including:
 * - On-demand URL analysis with Lighthouse scores and CWV data
 * - Field (CrUX) and Lab data extraction
 * - Opportunities and diagnostics from Lighthouse audits
 * - Historical analysis tracking via SEOAudit records
 * - Performance trend aggregation
 *
 * ENVIRONMENT VARIABLES (OPTIONAL):
 * - GOOGLE_PAGESPEED_API_KEY: For higher rate limits (PUBLIC, optional)
 */

import { prisma } from '@/lib/prisma';

// ============================================================================
// TYPES
// ============================================================================

export interface FieldMetrics {
  lcp: number | null; // seconds
  cls: number | null;
  inp: number | null; // ms
  fid: number | null; // ms
  source: 'field';
}

export interface LabMetrics {
  lcp: number | null; // seconds
  cls: number | null;
  tbt: number | null; // ms (Total Blocking Time)
  speedIndex: number | null; // ms
  fcp: number | null; // seconds (First Contentful Paint)
  source: 'lab';
}

export interface PageSpeedOpportunity {
  title: string;
  description: string;
  savings: string | null; // e.g., "0.5s", "120 KiB"
}

export interface PageSpeedDiagnostic {
  title: string;
  description: string;
  displayValue: string | null;
}

export interface PageSpeedAnalysisResult {
  url: string;
  strategy: 'mobile' | 'desktop';
  fetchedAt: string;
  // false when the PageSpeed Insights API was unreachable — no fabricated scores.
  available: boolean;

  // Lighthouse category scores (0-100); null when unavailable (never fabricated).
  scores: {
    performance: number;
    seo: number;
    accessibility: number;
    bestPractices: number;
  } | null;

  // Core Web Vitals
  fieldMetrics: FieldMetrics | null;
  labMetrics: LabMetrics;

  // Improvement suggestions
  opportunities: PageSpeedOpportunity[];
  diagnostics: PageSpeedDiagnostic[];
}

export interface PageSpeedHistoryEntry {
  id: number;
  url: string;
  date: string;
  performanceScore: number;
  seoScore: number;
  accessibilityScore: number;
  bestPracticesScore: number;
  lcp: number | null;
  cls: number | null;
  inp: number | null;
}

export interface PerformanceTrendPoint {
  date: string;
  avgPerformance: number;
  avgLcp: number | null;
  avgCls: number | null;
  avgInp: number | null;
}

// ============================================================================
// THE REQUEST (one owner: every PageSpeed call in Synthex goes through here)
// ============================================================================

const PAGESPEED_ENDPOINT =
  'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

export const PAGESPEED_CATEGORIES = [
  'PERFORMANCE',
  'ACCESSIBILITY',
  'SEO',
  'BEST_PRACTICES',
] as const;

/**
 * The PageSpeed Insights request URL with all four Lighthouse categories.
 * `category` repeats, so it must be appended: `set` keeps only the last value,
 * which is how three call sites asked for BEST_PRACTICES alone (07/12/2026).
 */
export function buildPageSpeedUrl(
  url: string,
  strategy: 'mobile' | 'desktop',
  apiKey: string | undefined = process.env.GOOGLE_PAGESPEED_API_KEY
): string {
  const psiUrl = new URL(PAGESPEED_ENDPOINT);
  psiUrl.searchParams.set('url', url);
  psiUrl.searchParams.set('strategy', strategy);
  for (const category of PAGESPEED_CATEGORIES) {
    psiUrl.searchParams.append('category', category);
  }
  if (apiKey) psiUrl.searchParams.set('key', apiKey);
  return psiUrl.toString();
}

// Lighthouse's keys for the four requested categories.
const LIGHTHOUSE_CATEGORY_KEYS = [
  'performance',
  'accessibility',
  'seo',
  'best-practices',
] as const;

/** True only when every requested category carries a finite score from 0 to 1. */
function hasAllCategoryScores(psi: any): boolean {
  const categories = psi?.lighthouseResult?.categories;
  if (!categories) return false;
  return LIGHTHOUSE_CATEGORY_KEYS.every(key => {
    const score = categories[key]?.score;
    return (
      typeof score === 'number' &&
      Number.isFinite(score) &&
      score >= 0 &&
      score <= 1
    );
  });
}

/**
 * The raw PageSpeed Insights v5 response, or null when it is unavailable
 * (network error, timeout, non-OK status, or any of the four requested
 * Lighthouse category scores missing or not a number). A partial answer is
 * unavailable, not a score: every caller reads a missing score as 0, so
 * passing one through would store a false 0 (review finding, 07/12/2026).
 * Callers must treat null as "unknown", never as a score of 0.
 */
export async function fetchPageSpeedRaw(
  url: string,
  strategy: 'mobile' | 'desktop'
): Promise<any | null> {
  try {
    const response = await fetch(buildPageSpeedUrl(url, strategy), {
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      console.warn(
        `PageSpeed API returned ${response.status} for ${url} (${strategy})`
      );
      return null;
    }
    const psi = await response.json();
    if (!hasAllCategoryScores(psi)) {
      console.warn(
        `PageSpeed API returned incomplete Lighthouse category scores for ${url} (${strategy})`
      );
      return null;
    }
    return psi;
  } catch (error) {
    console.warn('PageSpeed request failed:', error);
    return null;
  }
}

// ============================================================================
// UNAVAILABLE RESULT (honesty — never fabricate scores)
// ============================================================================

// Returned when the PageSpeed Insights API is unreachable. Carries NO scores
// (null) so the UI states "unavailable" instead of showing invented numbers.
function buildUnavailableResult(
  url: string,
  strategy: 'mobile' | 'desktop'
): PageSpeedAnalysisResult {
  return {
    url,
    strategy,
    fetchedAt: new Date().toISOString(),
    available: false,
    scores: null,
    fieldMetrics: null,
    labMetrics: {
      lcp: null,
      cls: null,
      tbt: null,
      speedIndex: null,
      fcp: null,
      source: 'lab',
    },
    opportunities: [],
    diagnostics: [],
  };
}

// ============================================================================
// PAGESPEED ANALYSIS
// ============================================================================

/**
 * Run a PageSpeed Insights analysis on a URL.
 * Calls the PSI v5 API with all four categories.
 * Returns an unavailable result (null scores — never fabricated) if the API is unreachable.
 */
export async function runPageSpeedAnalysis(
  url: string,
  strategy: 'mobile' | 'desktop' = 'mobile'
): Promise<PageSpeedAnalysisResult> {
  try {
    const psi = await fetchPageSpeedRaw(url, strategy);
    if (!psi) return buildUnavailableResult(url, strategy);

    // Extract Lighthouse category scores
    const categories = psi.lighthouseResult?.categories;
    const scores = {
      performance: Math.round((categories?.performance?.score || 0) * 100),
      seo: Math.round((categories?.seo?.score || 0) * 100),
      accessibility: Math.round((categories?.accessibility?.score || 0) * 100),
      bestPractices: Math.round(
        (categories?.['best-practices']?.score || 0) * 100
      ),
    };

    // Extract field data (CrUX) if available
    const fieldData = psi.loadingExperience?.metrics;
    let fieldMetrics: FieldMetrics | null = null;

    if (fieldData) {
      const hasAnyField =
        fieldData.LARGEST_CONTENTFUL_PAINT_MS?.percentile ||
        fieldData.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile ||
        fieldData.INTERACTION_TO_NEXT_PAINT?.percentile ||
        fieldData.FIRST_INPUT_DELAY_MS?.percentile;

      if (hasAnyField) {
        fieldMetrics = {
          lcp: fieldData.LARGEST_CONTENTFUL_PAINT_MS?.percentile
            ? fieldData.LARGEST_CONTENTFUL_PAINT_MS.percentile / 1000
            : null,
          cls: fieldData.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile
            ? fieldData.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100
            : null,
          inp: fieldData.INTERACTION_TO_NEXT_PAINT?.percentile ?? null,
          fid: fieldData.FIRST_INPUT_DELAY_MS?.percentile ?? null,
          source: 'field',
        };
      }
    }

    // Extract lab data from Lighthouse audits
    const audits = psi.lighthouseResult?.audits;
    const labMetrics: LabMetrics = {
      lcp: audits?.['largest-contentful-paint']?.numericValue
        ? audits['largest-contentful-paint'].numericValue / 1000
        : null,
      cls: audits?.['cumulative-layout-shift']?.numericValue ?? null,
      tbt: audits?.['total-blocking-time']?.numericValue ?? null,
      speedIndex: audits?.['speed-index']?.numericValue ?? null,
      fcp: audits?.['first-contentful-paint']?.numericValue
        ? audits['first-contentful-paint'].numericValue / 1000
        : null,
      source: 'lab',
    };

    // Extract top 5 opportunities
    const opportunities: PageSpeedOpportunity[] = [];
    if (audits) {
      const allAudits = Object.values(audits) as Record<string, unknown>[];
      const opportunityAudits = allAudits.filter(
        audit =>
          audit?.details &&
          (audit.details as Record<string, unknown>)?.type === 'opportunity' &&
          typeof audit.score === 'number' &&
          (audit.score as number) < 1
      );

      // Sort by score (lower = more impactful)
      opportunityAudits.sort(
        (a, b) => (a.score as number) - (b.score as number)
      );

      for (const audit of opportunityAudits.slice(0, 5)) {
        const details = audit.details as Record<string, unknown> | undefined;
        const overallSavingsMs = details?.overallSavingsMs as
          | number
          | undefined;
        const overallSavingsBytes = details?.overallSavingsBytes as
          | number
          | undefined;

        let savings: string | null = null;
        if (overallSavingsMs && overallSavingsMs > 0) {
          savings = `${(overallSavingsMs / 1000).toFixed(1)}s`;
        } else if (overallSavingsBytes && overallSavingsBytes > 0) {
          savings = `${Math.round(overallSavingsBytes / 1024)} KiB`;
        }

        opportunities.push({
          title: audit.title as string,
          description: audit.description as string,
          savings,
        });
      }
    }

    // Extract top 5 diagnostics
    const diagnostics: PageSpeedDiagnostic[] = [];
    if (audits) {
      const allAuditsDiag = Object.values(audits) as Record<string, unknown>[];
      const diagnosticAudits = allAuditsDiag.filter(
        audit =>
          audit?.details &&
          (audit.details as Record<string, unknown>)?.type !== 'opportunity' &&
          typeof audit.score === 'number' &&
          (audit.score as number) < 1 &&
          (audit.score as number) !== null
      );

      diagnosticAudits.sort(
        (a, b) => (a.score as number) - (b.score as number)
      );

      for (const audit of diagnosticAudits.slice(0, 5)) {
        diagnostics.push({
          title: audit.title as string,
          description: audit.description as string,
          displayValue: (audit.displayValue as string) || null,
        });
      }
    }

    return {
      url,
      strategy,
      fetchedAt: new Date().toISOString(),
      available: true,
      scores,
      fieldMetrics,
      labMetrics,
      opportunities,
      diagnostics,
    };
  } catch (error) {
    console.warn('PageSpeed analysis unavailable:', error);
    return buildUnavailableResult(url, strategy);
  }
}

// ============================================================================
// HISTORY
// ============================================================================

/**
 * Get PageSpeed analysis history from stored SEOAudit records.
 * Queries audits of type 'pagespeed' for the given user.
 */
export async function getPageSpeedHistory(
  userId: string,
  limit: number = 20
): Promise<PageSpeedHistoryEntry[]> {
  const audits = await prisma.sEOAudit.findMany({
    where: {
      userId,
      auditType: 'pagespeed',
    },
    orderBy: {
      createdAt: 'desc',
    },
    select: {
      id: true,
      url: true,
      createdAt: true,
      overallScore: true,
      technicalScore: true,
      rawData: true,
    },
    take: limit,
  });

  return audits.map(audit => {
    const technicalScore = audit.technicalScore as Record<
      string,
      number
    > | null;
    const rawData = audit.rawData as Record<string, unknown> | null;
    const cwv = rawData?.cwv as Record<string, number | null> | undefined;

    return {
      id: audit.id,
      url: audit.url,
      date: audit.createdAt.toISOString(),
      performanceScore: technicalScore?.performance ?? audit.overallScore,
      seoScore: technicalScore?.seo ?? 0,
      accessibilityScore: technicalScore?.accessibility ?? 0,
      bestPracticesScore: technicalScore?.bestPractices ?? 0,
      lcp: cwv?.lcp ?? null,
      cls: cwv?.cls ?? null,
      inp: cwv?.inp ?? null,
    };
  });
}

// ============================================================================
// TRENDS
// ============================================================================

/**
 * Get performance trend data aggregated by date.
 * Returns daily averages for performance score, LCP, CLS, INP.
 */
export async function getPerformanceTrends(
  userId: string,
  days: number = 30
): Promise<PerformanceTrendPoint[]> {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const audits = await prisma.sEOAudit.findMany({
    where: {
      userId,
      auditType: 'pagespeed',
      createdAt: {
        gte: startDate,
      },
    },
    orderBy: {
      createdAt: 'asc',
    },
    select: {
      createdAt: true,
      overallScore: true,
      technicalScore: true,
      rawData: true,
    },
    take: 500,
  });

  // Group by date string (YYYY-MM-DD)
  const grouped: Record<
    string,
    {
      performances: number[];
      lcps: number[];
      clss: number[];
      inps: number[];
    }
  > = {};

  for (const audit of audits) {
    const dateKey = audit.createdAt.toISOString().split('T')[0];

    if (!grouped[dateKey]) {
      grouped[dateKey] = { performances: [], lcps: [], clss: [], inps: [] };
    }

    const technicalScore = audit.technicalScore as Record<
      string,
      number
    > | null;
    const rawData = audit.rawData as Record<string, unknown> | null;
    const cwv = rawData?.cwv as Record<string, number | null> | undefined;

    grouped[dateKey].performances.push(
      technicalScore?.performance ?? audit.overallScore
    );

    if (cwv?.lcp != null) grouped[dateKey].lcps.push(cwv.lcp);
    if (cwv?.cls != null) grouped[dateKey].clss.push(cwv.cls);
    if (cwv?.inp != null) grouped[dateKey].inps.push(cwv.inp);
  }

  // Calculate averages
  const trends: PerformanceTrendPoint[] = [];

  for (const [date, data] of Object.entries(grouped)) {
    const avg = (arr: number[]) =>
      arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

    trends.push({
      date,
      avgPerformance: Math.round(avg(data.performances) ?? 0),
      avgLcp:
        avg(data.lcps) !== null
          ? Number((avg(data.lcps) as number).toFixed(2))
          : null,
      avgCls:
        avg(data.clss) !== null
          ? Number((avg(data.clss) as number).toFixed(3))
          : null,
      avgInp:
        avg(data.inps) !== null ? Math.round(avg(data.inps) as number) : null,
    });
  }

  return trends;
}
