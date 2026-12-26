/** @jest-environment node */
import {
  historyWindow,
  syncSearchConsoleHistory,
} from '@/lib/google/gsc-history';
import { getSearchAnalytics } from '@/lib/google/search-console-oauth';
import { GET as monitor } from '@/app/api/cron/gsc-monitor/route';
import prisma from '@/lib/prisma';
import { NextRequest } from 'next/server';

jest.mock('@/lib/google/search-console-oauth', () => ({
  getSearchAnalytics: jest.fn(),
}));
jest.mock('@/lib/auth/cron-auth', () => ({
  verifyCronRequest: () => ({ ok: true }),
}));
jest.mock('@/lib/observability/sentry-server', () => ({
  captureServerException: jest.fn(),
}));
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    gSCProperty: { findMany: jest.fn() },
    gSCSnapshot: {
      findMany: jest.fn(),
      createMany: jest.fn(),
      update: jest.fn(),
    },
    user: { findFirst: jest.fn() },
    notification: { create: jest.fn() },
  },
}));

const property = { organizationId: 'org', connectionId: 'conn', siteUrl: 's' };
const metrics = (clicks: number) => ({
  clicks,
  impressions: 100,
  ctr: clicks / 100,
  position: 5,
});
const google = (days: Record<string, number>) =>
  jest.mocked(getSearchAnalytics).mockResolvedValue({
    rows: Object.entries(days).map(([date, clicks]) => ({
      keys: [date],
      ...metrics(clicks),
    })),
    totals: metrics(0),
  });
const stored = (days: Record<string, number>) =>
  jest.mocked(prisma.gSCSnapshot.findMany).mockResolvedValue(
    Object.entries(days).map(([date, clicks]) => ({
      date: new Date(date),
      ...metrics(clicks),
    })) as never
  );

beforeEach(() => {
  jest.mocked(prisma.gSCSnapshot.createMany).mockImplementation((async (args: {
    data: unknown[];
  }) => ({
    count: args.data.length,
  })) as never);
  jest
    .mocked(prisma.gSCProperty.findMany)
    .mockResolvedValue([property] as never);
  jest.mocked(prisma.user.findFirst).mockResolvedValue({ id: 'u' } as never);
});

describe('historyWindow', () => {
  it.each([
    ['2026-12-26T04:00:00Z', '2025-08-26', '2026-12-26'],
    // 30 June 2027 minus 16 months has no 30 February to land on.
    ['2027-06-30T04:00:00Z', '2026-02-28', '2027-06-30'],
  ])('%s covers %s to %s', (now, startDate, endDate) => {
    expect(historyWindow(new Date(now))).toEqual({ startDate, endDate });
  });
});

describe('syncSearchConsoleHistory', () => {
  it('stores missing days, corrects a false zero and leaves the rest alone', async () => {
    google({ '2026-12-03': 9, '2026-12-01': 4, '2026-12-02': 7 });
    stored({ '2026-11-30': 0, '2026-12-01': 4, '2026-12-02': 0 });

    const result = await syncSearchConsoleHistory(property);

    expect(result).toMatchObject({
      created: 1,
      corrected: 1,
      latestIsNew: true,
    });
    expect(result.days.map(d => d.date)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
    ]);
    expect(prisma.gSCSnapshot.createMany).toHaveBeenCalledWith({
      data: [
        {
          organizationId: 'org',
          siteUrl: 's',
          date: new Date('2026-12-03'),
          ...metrics(9),
        },
      ],
      skipDuplicates: true,
    });
    // 30/11 was not returned by Google, so its stored row is not touched.
    expect(prisma.gSCSnapshot.update).toHaveBeenCalledTimes(1);
    expect(prisma.gSCSnapshot.update).toHaveBeenCalledWith({
      where: {
        organizationId_siteUrl_date: {
          organizationId: 'org',
          siteUrl: 's',
          date: new Date('2026-12-02'),
        },
      },
      data: metrics(7),
    });
  });

  it('writes nothing when every day is already right', async () => {
    google({ '2026-12-01': 4 });
    stored({ '2026-12-01': 4 });
    expect(await syncSearchConsoleHistory(property)).toMatchObject({
      created: 0,
      corrected: 0,
      latestIsNew: false,
    });
    expect(prisma.gSCSnapshot.createMany).not.toHaveBeenCalled();
    expect(prisma.gSCSnapshot.update).not.toHaveBeenCalled();
  });

  it('refuses a row with no usable date', async () => {
    google({ nonsense: 4 });
    stored({});
    await expect(syncSearchConsoleHistory(property)).rejects.toThrow(
      'without a valid date'
    );
    expect(prisma.gSCSnapshot.createMany).not.toHaveBeenCalled();
  });
});

describe('gsc-monitor traffic-drop alert', () => {
  const run = async () =>
    (await monitor(new NextRequest('http://localhost/api'))).json();

  it('alerts once, on the run that first stores the newest day', async () => {
    google({ '2026-12-01': 10, '2026-12-08': 2 });
    stored({ '2026-12-01': 10 });
    expect(await run()).toMatchObject({ alerts: 1, daysCreated: 1 });
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);

    stored({ '2026-12-01': 10, '2026-12-08': 2 });
    expect(await run()).toMatchObject({ alerts: 0, daysCreated: 0 });
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
  });

  it('counts a failed read as failed, never as stored days', async () => {
    jest.mocked(getSearchAnalytics).mockRejectedValue(new Error('403'));
    expect(await run()).toMatchObject({
      snapshotted: 0,
      failed: 1,
      daysCreated: 0,
    });
    expect(prisma.gSCSnapshot.createMany).not.toHaveBeenCalled();
  });
});
