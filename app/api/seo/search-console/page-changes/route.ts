/**
 * GET /api/seo/search-console/page-changes
 *
 * Which pages of one connected site lost Google clicks or impressions between
 * two periods of equal length. Read-only: live from Google, nothing stored.
 *
 * Auth: session via withOrg. The site must be a Search Console property of the
 * caller's organisation.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { defineOrgRoute } from '@/lib/api/define-route';
import { comparePages, type PageChanges } from '@/lib/google/gsc-page-changes';
import { logger } from '@/lib/logger';
import prisma from '@/lib/prisma';

export const runtime = 'nodejs';
export const maxDuration = 60;

const days = (start: string, end: string) =>
  (Date.parse(end) - Date.parse(start)) / 86_400_000;

const querySchema = z
  .object({
    siteUrl: z.string().min(1).max(2048),
    beforeStart: z.iso.date(),
    beforeEnd: z.iso.date(),
    afterStart: z.iso.date(),
    afterEnd: z.iso.date(),
  })
  .refine(q => q.beforeStart <= q.beforeEnd && q.afterStart <= q.afterEnd, {
    path: ['afterEnd'],
    message: 'Each period must end on or after the day it starts',
  })
  .refine(q => q.beforeEnd < q.afterStart, {
    path: ['afterStart'],
    message: 'The first period must finish before the second one starts',
  })
  .refine(
    q => days(q.beforeStart, q.beforeEnd) === days(q.afterStart, q.afterEnd),
    {
      path: ['afterEnd'],
      message: 'Both periods must be the same number of days',
    }
  );

export const GET = defineOrgRoute(
  {
    query: querySchema,
    onError: e => logger.error('gsc page changes failed', { error: e }),
  },
  async ({ query }, { org }) => {
    const property = await prisma.gSCProperty.findUnique({
      where: {
        organizationId_siteUrl: {
          organizationId: org.id,
          siteUrl: query.siteUrl,
        },
      },
      select: { siteUrl: true, connectionId: true },
    });
    if (!property) {
      return NextResponse.json(
        { error: 'This site is not connected to Search Console here' },
        { status: 404 }
      );
    }

    let changes: PageChanges;
    try {
      changes = await comparePages(
        property,
        { startDate: query.beforeStart, endDate: query.beforeEnd },
        { startDate: query.afterStart, endDate: query.afterEnd }
      );
    } catch (error) {
      logger.error('gsc page changes unavailable', {
        siteUrl: property.siteUrl,
        error: error instanceof Error ? error.message : String(error),
      });
      return NextResponse.json(
        {
          error:
            'Google returned no page figures for one of these periods, or refused access to this site',
        },
        { status: 502 }
      );
    }
    return NextResponse.json({ success: true, ...changes });
  }
);
