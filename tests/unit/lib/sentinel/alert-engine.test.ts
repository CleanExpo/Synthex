/**
 * @jest-environment node
 */
/** Algorithm-update alerts fire only for a real drop during a real rollout. */

const mockPrisma = { sentinelAlert: { createMany: jest.fn() } };
jest.mock('@/lib/prisma', () => ({ prisma: mockPrisma }));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { runAlertEngine } from '@/lib/sentinel/alert-engine';

type Args = Parameters<typeof runAlertEngine>;
const DAY = 24 * 60 * 60 * 1000;
const fromNow = (days: number) => new Date(Date.now() + days * DAY);

const snapshot = (totalClicks: number) =>
  ({
    userId: 'u',
    orgId: 'o',
    siteUrl: 'https://example.com.au',
    avgPosition: 5,
    totalClicks,
    coverageErrors: 0,
    coreWebVitals: null,
  }) as unknown as Args[0];

const core = (rolloutStart: Date | null, rolloutEnd: Date | null = null) =>
  [
    {
      id: 'x',
      name: 'January 2027 core update',
      impactLevel: 'high',
      announcedAt: fromNow(-9),
      rolloutStart,
      rolloutEnd,
    },
  ] as unknown as Args[2];

async function algorithmAlerts(clicksNow: number, updates: Args[2]) {
  const alerts = await runAlertEngine(
    snapshot(clicksNow),
    snapshot(1000),
    updates
  );
  return alerts.filter(a => a.alertType === 'algorithm-update');
}

beforeEach(() => mockPrisma.sentinelAlert.createMany.mockResolvedValue({}));

describe('algorithm-update alert', () => {
  it('fires for a drop during a rollout that has started', async () => {
    expect(await algorithmAlerts(400, core(fromNow(-2)))).toHaveLength(1);
  });

  it.each([
    ['only preannounced', core(null)],
    ['not due to start yet', core(fromNow(3))],
    ['already finished', core(fromNow(-9), fromNow(-1))],
  ])('stays quiet when the update is %s', async (_name, updates) => {
    expect(await algorithmAlerts(400, updates)).toEqual([]);
  });

  it('does not call a rise in clicks a drop', async () => {
    expect(await algorithmAlerts(2000, core(fromNow(-2)))).toEqual([]);
  });
});
