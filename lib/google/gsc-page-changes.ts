/**
 * Search Console page changes — which pages lost Google traffic between two
 * periods. Read live from Google, which keeps about 16 months, so nothing is
 * stored.
 *
 * @module lib/google/gsc-page-changes
 */

import { getSearchAnalytics } from '@/lib/google/search-console-oauth';

/** Google's maximum rows for one request. */
export const GSC_MAX_ROWS = 25_000;
/** Longest list of losing pages returned to the screen. */
export const MAX_LOSSES = 100;

export interface Period {
  startDate: string;
  endDate: string;
}

export interface PageFigures {
  clicks: number;
  impressions: number;
  /** Null when Google listed no row for the page in that period. */
  position: number | null;
}

export interface PageChange {
  page: string;
  before: PageFigures;
  after: PageFigures;
}

export interface PageChanges {
  /** Pages with fewer clicks or impressions, biggest click loss first. */
  losses: PageChange[];
  /** All pages that lost, including any beyond MAX_LOSSES. */
  losingPages: number;
  comparedPages: number;
  /** True when Google had more pages than one request can return. */
  truncated: boolean;
}

const NOT_LISTED: PageFigures = { clicks: 0, impressions: 0, position: null };

export async function comparePages(
  property: { connectionId: string; siteUrl: string },
  before: Period,
  after: Period
): Promise<PageChanges> {
  const read = async (period: Period) => {
    const { rows } = await getSearchAnalytics(
      property.siteUrl,
      {
        ...period,
        dimensions: ['page'],
        rowLimit: GSC_MAX_ROWS,
        type: 'web',
      },
      { connectionId: property.connectionId }
    );
    return new Map<string, PageFigures>(
      rows.map(({ keys, clicks, impressions, position }) => {
        if (!keys?.[0]) throw new Error('GSC returned a row without a page');
        return [keys[0], { clicks, impressions, position }];
      })
    );
  };

  const [was, now] = await Promise.all([read(before), read(after)]);
  const pages = [...new Set([...was.keys(), ...now.keys()])];

  const losses = pages
    .map(page => ({
      page,
      before: was.get(page) ?? NOT_LISTED,
      after: now.get(page) ?? NOT_LISTED,
    }))
    .filter(
      p =>
        p.after.clicks < p.before.clicks ||
        p.after.impressions < p.before.impressions
    )
    .sort(
      (a, b) =>
        a.after.clicks - a.before.clicks - (b.after.clicks - b.before.clicks) ||
        a.after.impressions -
          a.before.impressions -
          (b.after.impressions - b.before.impressions)
    );

  return {
    losses: losses.slice(0, MAX_LOSSES),
    losingPages: losses.length,
    comparedPages: pages.length,
    truncated: was.size >= GSC_MAX_ROWS || now.size >= GSC_MAX_ROWS,
  };
}
