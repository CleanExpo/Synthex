/**
 * Search Console daily history — fills `gsc_snapshots` from Google's own record.
 *
 * The daily monitor used to ask for one day, two days back. Google often had
 * not finished that day yet, so the day was either stored as a false zero
 * (before 17/10/2026) or skipped for good. Reading the whole retained window
 * each run costs the same single API call, so late days are picked up on the
 * next run and earlier false zeros are corrected.
 *
 * @module lib/google/gsc-history
 */

import prisma from '@/lib/prisma';
import { getSearchAnalytics } from '@/lib/google/search-console-oauth';

/** Search Console keeps about 16 months of performance data. */
export const GSC_HISTORY_MONTHS = 16;
/** One row per day, so this is well above the ~490 days in the window. */
const ROW_LIMIT = 1000;
const UPDATE_BATCH = 10;

export interface GSCDay {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GSCHistoryResult {
  /** Every day Google returned, oldest first. */
  days: GSCDay[];
  created: number;
  corrected: number;
  /** True when the newest day was not stored before this run. */
  latestIsNew: boolean;
}

const toIsoDay = (date: Date): string => date.toISOString().slice(0, 10);

export function historyWindow(now: Date = new Date()): {
  startDate: string;
  endDate: string;
} {
  // Clamp to the 28th so a month shift can never roll over into the next month.
  const start = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth() - GSC_HISTORY_MONTHS,
      Math.min(now.getUTCDate(), 28)
    )
  );
  return { startDate: toIsoDay(start), endDate: toIsoDay(now) };
}

/**
 * Copy every finished day Google holds for one property into `gsc_snapshots`.
 * Writes only days that are missing or differ. A day Google does not return is
 * left alone: absence is not a measured zero.
 */
export async function syncSearchConsoleHistory(
  property: { organizationId: string; connectionId: string; siteUrl: string },
  now: Date = new Date()
): Promise<GSCHistoryResult> {
  const { organizationId, connectionId, siteUrl } = property;
  const { startDate, endDate } = historyWindow(now);

  const { rows } = await getSearchAnalytics(
    siteUrl,
    {
      startDate,
      endDate,
      dimensions: ['date'],
      rowLimit: ROW_LIMIT,
      type: 'web',
    },
    { connectionId }
  );

  const days = rows
    .map(({ keys, clicks, impressions, ctr, position }) => ({
      date: keys?.[0],
      clicks,
      impressions,
      ctr,
      position,
    }))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (days.some(day => !/^\d{4}-\d{2}-\d{2}$/.test(day.date ?? ''))) {
    throw new Error('GSC history returned a row without a valid date');
  }

  const stored = await prisma.gSCSnapshot.findMany({
    where: {
      organizationId,
      siteUrl,
      date: { gte: new Date(startDate), lte: new Date(endDate) },
    },
    select: {
      date: true,
      clicks: true,
      impressions: true,
      ctr: true,
      position: true,
    },
  });
  const storedByDay = new Map(stored.map(s => [toIsoDay(s.date), s]));

  const missing = days.filter(day => !storedByDay.has(day.date));
  const changed = days.filter(day => {
    const was = storedByDay.get(day.date);
    return (
      was !== undefined &&
      (was.clicks !== day.clicks ||
        was.impressions !== day.impressions ||
        was.ctr !== day.ctr ||
        was.position !== day.position)
    );
  });

  let created = 0;
  if (missing.length > 0) {
    const result = await prisma.gSCSnapshot.createMany({
      data: missing.map(({ date, ...metrics }) => ({
        organizationId,
        siteUrl,
        date: new Date(date),
        ...metrics,
      })),
      skipDuplicates: true,
    });
    created = result.count;
  }

  for (let i = 0; i < changed.length; i += UPDATE_BATCH) {
    await Promise.all(
      changed.slice(i, i + UPDATE_BATCH).map(({ date, ...metrics }) =>
        prisma.gSCSnapshot.update({
          where: {
            organizationId_siteUrl_date: {
              organizationId,
              siteUrl,
              date: new Date(date),
            },
          },
          data: metrics,
        })
      )
    );
  }

  const latest = days[days.length - 1];
  return {
    days,
    created,
    corrected: changed.length,
    latestIsNew: latest !== undefined && !storedByDay.has(latest.date),
  };
}
