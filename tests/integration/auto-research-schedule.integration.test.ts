/**
 * The auto-research schedule on a real Redis (SYN-1495): however often it is
 * registered, and whatever an earlier version left behind, each repeating job
 * is scheduled once.
 */

import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { assertSandboxRedisUrl } from './setup/sandbox-guard';
import {
  getResearchQueue,
  processResearchJob,
  registerScheduledJobs,
} from '@/lib/auto-research/scheduler';
import { runDailyTrends } from '@/lib/auto-research/orchestrator';

// A run scrapes and calls AI: never for real here.
jest.mock('@/lib/auto-research/orchestrator', () => ({
  runDailyTrends: jest.fn(),
  runWeeklyDeep: jest.fn(),
}));

// The scheduler reads only these two from the address, so the fixtures do too.
const { hostname: host, port } = new URL(
  assertSandboxRedisUrl(process.env.REDIS_URL)
);
const connection = { host, port: Number(port) };

/**
 * What bullmq 5.76.8 stored for `add(name, data, { repeat })`. Written by hand
 * because bullmq 6 no longer has that option.
 */
async function addOldSchedule(
  name: string,
  pattern: string,
  hash: string,
  next = Date.now() + 3_600_000
) {
  const redis = new IORedis(connection);
  const key = (rest: string) => `bull:auto-research:${rest}`;
  const jobId = `repeat:${hash}:${next}`;
  await redis.zadd(key('repeat'), next, hash);
  await redis.hset(key(`repeat:${hash}`), { name, pattern });
  await redis.hset(key(jobId), {
    name,
    data: JSON.stringify({ type: name }),
    opts: JSON.stringify({ jobId, repeat: { pattern, count: 1 } }),
    timestamp: Date.now(),
    delay: 0,
    priority: 0,
    rjk: hash,
  });
  await redis.zadd(key('delayed'), next * 0x1000, jobId);
  await redis.quit();
}

const OLD_DAILY = [
  'daily_trends',
  '0 3 * * *',
  '0096175758f6f4f11024194bf046c424',
] as const;
const OLD_WEEKLY = [
  'weekly_deep',
  '0 2 * * 0',
  '1196175758f6f4f11024194bf046c424',
] as const;

describe('auto-research schedule', () => {
  let queue: Queue;

  beforeEach(async () => {
    queue = getResearchQueue();
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await queue.close();
  });

  const expectOneOfEach = async () => {
    const schedules = await queue.getJobSchedulers();
    expect(schedules.map(s => [s.key, s.pattern]).sort()).toEqual([
      ['daily_trends', '0 3 * * *'],
      ['weekly_deep', '0 2 * * 0'],
    ]);
    const waiting = await queue.getDelayed();
    expect(waiting.map(job => [job.name, job.data.type]).sort()).toEqual([
      ['daily_trends', 'daily_trends'],
      ['weekly_deep', 'weekly_deep'],
    ]);
  };

  it('is one of each after a first start', async () => {
    await registerScheduledJobs();
    await expectOneOfEach();
  });

  it('is still one of each after a restart', async () => {
    await registerScheduledJobs();
    await registerScheduledJobs();
    await expectOneOfEach();
  });

  it('is still one of each when two workers start together', async () => {
    await Promise.all([registerScheduledJobs(), registerScheduledJobs()]);
    await expectOneOfEach();
  });

  it('replaces the repeating jobs an earlier version saved', async () => {
    await addOldSchedule(...OLD_DAILY);
    await addOldSchedule(...OLD_WEEKLY);
    expect(await queue.getDelayedCount()).toBe(2);
    await registerScheduledJobs();
    await expectOneOfEach();
  });

  it('carries on when another worker removes a schedule first', async () => {
    // bullmq lists a schedule removed between its two reads as undefined.
    jest
      .spyOn(queue, 'getJobSchedulers')
      .mockResolvedValueOnce([undefined as never]);
    await registerScheduledJobs();
    await expectOneOfEach();
  });

  describe('with a worker running', () => {
    const work = async (jobs: number) => {
      let left = jobs;
      const worker = new Worker(queue.name, processResearchJob, { connection });
      try {
        await new Promise<void>((resolve, reject) => {
          worker.on('completed', () => --left === 0 && resolve());
          worker.on('failed', (_job, error) => reject(error));
        });
      } finally {
        await worker.close();
      }
    };

    it('never runs a schedule an old worker adds after the clean-up', async () => {
      await registerScheduledJobs();
      await addOldSchedule(...OLD_DAILY, Date.now());
      await work(1);
      expect(runDailyTrends).not.toHaveBeenCalled();
      await expectOneOfEach();
    });

    it('runs its own schedule and a manual run', async () => {
      await registerScheduledJobs();
      const own = (await queue.getDelayed()).find(
        job => job.name === 'daily_trends'
      );
      await own?.promote();
      await queue.add('daily_trends', { type: 'daily_trends', orgId: 'o1' });
      await work(2);
      expect(jest.mocked(runDailyTrends).mock.calls.flat().sort()).toEqual([
        'o1',
        undefined,
      ]);
      await expectOneOfEach();
    });
  });

  it('leaves a manual run that is waiting alone', async () => {
    await queue.add('daily_trends', { type: 'daily_trends' }, { jobId: 'm1' });
    await registerScheduledJobs();
    expect(await queue.getJob('m1')).toBeDefined();
  });
});
