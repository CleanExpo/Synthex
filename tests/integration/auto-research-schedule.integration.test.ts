/**
 * The auto-research schedule on a real Redis (SYN-1495): however often it is
 * registered, and whatever an earlier version left behind, each repeating job
 * is scheduled once.
 */

import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { assertSandboxRedisUrl } from './setup/sandbox-guard';
import {
  getResearchQueue,
  registerScheduledJobs,
} from '@/lib/auto-research/scheduler';

const redisUrl = assertSandboxRedisUrl(process.env.REDIS_URL);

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
    // What bullmq 5.76.8 stored for `add(name, data, { repeat })`. Written by
    // hand because bullmq 6 no longer has that option.
    const redis = new IORedis(redisUrl);
    const next = Date.now() + 3_600_000;
    for (const [name, pattern, hash] of [
      ['daily_trends', '0 3 * * *', '0096175758f6f4f11024194bf046c424'],
      ['weekly_deep', '0 2 * * 0', '1196175758f6f4f11024194bf046c424'],
    ]) {
      const schedule = `bull:${queue.name}:repeat`;
      const jobId = `repeat:${hash}:${next}`;
      await redis.zadd(schedule, next, hash);
      await redis.hset(`${schedule}:${hash}`, { name, pattern });
      await redis.hset(`bull:${queue.name}:${jobId}`, {
        name,
        data: JSON.stringify({ type: name }),
        opts: JSON.stringify({ jobId, repeat: { pattern, count: 1 } }),
        timestamp: Date.now(),
        delay: 3_600_000,
        priority: 0,
        rjk: hash,
      });
      await redis.zadd(`bull:${queue.name}:delayed`, next * 0x1000, jobId);
    }
    await redis.quit();
    expect(await queue.getDelayedCount()).toBe(2);

    await registerScheduledJobs();
    await expectOneOfEach();
  });

  it('leaves a manual run that is waiting alone', async () => {
    await queue.add('daily_trends', { type: 'daily_trends' }, { jobId: 'm1' });
    await registerScheduledJobs();
    expect(await queue.getJob('m1')).toBeDefined();
  });
});
