/**
 * GSC Monitor Cron
 *
 * GET /api/cron/gsc-monitor
 * Runs daily at 4 AM UTC. Stores every finished day Google holds (about 16
 * months) that is missing or wrong in gsc_snapshots, for each connected property.
 * Detects coverage regressions and creates notifications on errors.
 *
 * ENVIRONMENT VARIABLES:
 * - CRON_SECRET: Vercel cron authorisation (SECRET)
 */

import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { syncSearchConsoleHistory } from '@/lib/google/gsc-history';
import { logger } from '@/lib/logger';
import { verifyCronRequest } from '@/lib/auth/cron-auth';
import { captureServerException } from '@/lib/observability/sentry-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  // Authorisation
  const auth = verifyCronRequest(request, 'GSC_MONITOR');
  if (!auth.ok) return auth.response;

  const startTime = Date.now();

  logger.info('cron:gsc-monitor:start', {
    timestamp: new Date().toISOString(),
  });

  // Find all org connections with GSC properties
  const properties = await prisma.gSCProperty.findMany({
    select: {
      id: true,
      organizationId: true,
      connectionId: true,
      siteUrl: true,
    },
  });

  let snapshotted = 0;
  let daysCreated = 0;
  let daysCorrected = 0;
  let failed = 0;
  let alerts = 0;

  for (const property of properties) {
    try {
      // Google finishes a day two to three days late, so read its whole record
      // and store whatever is missing rather than betting on one date.
      const { days, created, corrected, latestIsNew } =
        await syncSearchConsoleHistory(property);
      snapshotted++;
      daysCreated += created;
      daysCorrected += corrected;

      // Check for regression: compare the newest day with 7 days before it,
      // once, on the run that first stores that day.
      const latest = days[days.length - 1];
      const weekEarlier = new Date(latest.date);
      weekEarlier.setUTCDate(weekEarlier.getUTCDate() - 7);
      const weekEarlierDay = weekEarlier.toISOString().slice(0, 10);
      const previous = days.find(day => day.date === weekEarlierDay);

      if (latestIsNew && previous && latest.clicks > 0) {
        const clickDrop =
          previous.clicks > 0
            ? ((previous.clicks - latest.clicks) / previous.clicks) * 100
            : 0;

        // Alert on >50% click drop
        if (clickDrop > 50) {
          // Find the user who owns this org
          const orgUser = await prisma.user.findFirst({
            where: { organizationId: property.organizationId },
            select: { id: true },
          });

          if (orgUser) {
            await prisma.notification.create({
              data: {
                userId: orgUser.id,
                type: 'gsc_regression',
                title: `Search traffic drop detected for ${property.siteUrl}`,
                message: `Clicks dropped ${clickDrop.toFixed(0)}% compared to last week. Check Google Search Console for coverage issues.`,
                data: {
                  siteUrl: property.siteUrl,
                  currentClicks: latest.clicks,
                  previousClicks: previous.clicks,
                  dropPercentage: clickDrop,
                },
                read: false,
              },
            });
            alerts++;
          }
        }
      }
    } catch (error) {
      logger.error('cron:gsc-monitor:property-error', {
        propertyId: property.id,
        siteUrl: property.siteUrl,
        error: error instanceof Error ? error.message : String(error),
      });
      // Alert on per-property failure — there is no outer try/catch, so without
      // this a property silently stops being snapshotted (no search-traffic
      // regression alerts). DSN-gated no-op; secret-scrubbed. Only opaque ids go
      // out — siteUrl is the (non-secret) GSC property identifier.
      captureServerException(error, {
        level: 'error',
        operation: 'cron/gsc-monitor',
        tags: { cron: 'gsc-monitor' },
        extra: { propertyId: property.id, siteUrl: property.siteUrl },
      });
      failed++;
    }
  }

  const duration = Date.now() - startTime;

  logger.info('cron:gsc-monitor:complete', {
    duration,
    total: properties.length,
    snapshotted,
    daysCreated,
    daysCorrected,
    failed,
    alerts,
  });

  return NextResponse.json({
    success: true,
    duration,
    total: properties.length,
    snapshotted,
    daysCreated,
    daysCorrected,
    failed,
    alerts,
  });
}
