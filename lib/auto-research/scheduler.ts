/**
 * Auto-Research Scheduler
 *
 * BullMQ-based scheduler for autonomous research runs.
 * Queue: auto-research
 * Daily job: 3:00 AM UTC (daily_trends)
 * Weekly job: Sunday 2:00 AM UTC (weekly_deep)
 *
 * FAILURE MODE: enqueue fails closed when Redis/BullMQ is unreachable —
 * never fabricates a research run or returns a fake job id.
 */
import { Queue, type Job } from 'bullmq';
import { logger } from '@/lib/logger';
import { runDailyTrends, runWeeklyDeep } from './orchestrator';

const QUEUE_NAME = 'auto-research';
const REDIS_PING_TIMEOUT_MS = 2_000;

/** Thrown when Redis/BullMQ cannot accept a research job (map to HTTP 503). */
export class ResearchQueueUnavailableError extends Error {
  constructor(message = 'Research queue unavailable (Redis/BullMQ down)') {
    super(message);
    this.name = 'ResearchQueueUnavailableError';
  }
}

function isConnectionFailure(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|Connection is closed|Redis|timed?\s*out|NOAUTH|WRONGPASS/i.test(
    msg
  );
}

// Redis connection config — uses REDIS_URL or local fallback
function getRedisConnection() {
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    // Parse redis://username:password@host:port or rediss:// (TLS)
    const url = new URL(redisUrl);
    return {
      host: url.hostname,
      port: parseInt(url.port || '6379', 10),
      username: url.username || undefined,
      password: url.password || undefined,
      tls: url.protocol === 'rediss:' ? {} : undefined,
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
    };
  }
  // Default local Redis
  return {
    host: 'localhost',
    port: 6379,
    maxRetriesPerRequest: 1,
    enableReadyCheck: true,
  };
}

let researchQueue: Queue | null = null;

export function getResearchQueue(): Queue {
  if (!researchQueue) {
    researchQueue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: 100, // keep last 100 completed jobs
        removeOnFail: 50,
      },
    });
  }
  return researchQueue;
}

/** The repeating jobs, each under the one id its schedule is stored by. */
const SCHEDULES = {
  daily_trends: '0 3 * * *', // 3:00 AM UTC every day
  weekly_deep: '0 2 * * 0', // Sunday 2:00 AM UTC
} as const;

/**
 * Drop schedules SCHEDULES does not name. That includes those saved by earlier
 * versions, which bullmq keyed by a hash instead of an id.
 */
async function dropOtherSchedules(): Promise<void> {
  const queue = getResearchQueue();
  for (const schedule of await queue.getJobSchedulers()) {
    // Undefined when another worker removed it between bullmq's two reads.
    if (schedule && !(schedule.key in SCHEDULES)) {
      await queue.removeJobScheduler(schedule.key);
    }
  }
}

/**
 * Register the recurring scheduled jobs.
 * Call this once at application startup (from the worker process).
 *
 * Upserting by id replaces a schedule rather than adding another, so a restart,
 * or two workers starting together, cannot double a job.
 */
export async function registerScheduledJobs(): Promise<void> {
  await dropOtherSchedules();

  const queue = getResearchQueue();
  for (const [type, pattern] of Object.entries(SCHEDULES)) {
    await queue.upsertJobScheduler(
      type,
      { pattern },
      { name: type, data: { type } }
    );
  }

  logger.info('AutoResearch: scheduled jobs registered', SCHEDULES);
}

/**
 * Run one job from the queue.
 *
 * A repeating job whose schedule is not in SCHEDULES is not run, and its
 * schedule is dropped: a worker of an earlier version can add one after
 * registerScheduledJobs has cleaned up, and each run costs money.
 */
export async function processResearchJob(job: Job) {
  const { type, orgId } = job.data as {
    type: 'daily_trends' | 'weekly_deep';
    orgId?: string;
  };

  if (job.repeatJobKey && !(job.repeatJobKey in SCHEDULES)) {
    logger.warn('AutoResearch: skipped a run from a schedule we do not own', {
      jobId: job.id,
      type,
    });
    await dropOtherSchedules();
    return null;
  }

  logger.info('AutoResearch worker: processing job', {
    jobId: job.id,
    type,
    orgId,
  });

  if (type === 'daily_trends') {
    return runDailyTrends(orgId);
  } else if (type === 'weekly_deep') {
    return runWeeklyDeep(orgId);
  } else {
    throw new Error(`Unknown job type: ${type}`);
  }
}

/**
 * Enqueue a manual one-off research run.
 * Bounded enqueue with a stable jobId — on timeout, best-effort remove so a
 * late Redis reply cannot leave an orphan job after we already 503'd.
 * @throws {ResearchQueueUnavailableError} when Redis/BullMQ is unreachable
 */
export async function enqueueManualRun(
  type: 'daily_trends' | 'weekly_deep',
  orgId?: string
): Promise<string> {
  const queue = getResearchQueue();
  const jobId = `manual-${type}-${orgId ?? 'global'}-${Date.now()}`;
  const addPromise = queue.add(type, { type, orgId }, { jobId });

  try {
    const job = await Promise.race([
      addPromise,
      new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject(
              new ResearchQueueUnavailableError('Redis enqueue timed out')
            ),
          REDIS_PING_TIMEOUT_MS
        )
      ),
    ]);
    if (!job.id) {
      throw new ResearchQueueUnavailableError(
        'BullMQ accepted the job but returned no id'
      );
    }
    logger.info('AutoResearch: manual run enqueued', {
      jobId: job.id,
      type,
      orgId,
    });
    return job.id;
  } catch (err) {
    // If Redis replies late after we already fail-closed, remove the orphan job.
    void addPromise
      .then(async job => {
        try {
          if (job) await job.remove();
        } catch {
          // best-effort
        }
      })
      .catch(() => undefined);

    try {
      const late = await queue.getJob(jobId);
      if (late) await late.remove();
    } catch {
      // best-effort cleanup only
    }

    if (err instanceof ResearchQueueUnavailableError) {
      logger.warn('AutoResearch: queue unavailable — fail closed', {
        type,
        orgId,
        error: err.message,
      });
      throw err;
    }
    if (isConnectionFailure(err)) {
      logger.warn('AutoResearch: Redis connection failure — fail closed', {
        type,
        orgId,
        error: err instanceof Error ? err.message : String(err),
      });
      throw new ResearchQueueUnavailableError(
        err instanceof Error ? err.message : 'Redis/BullMQ unreachable'
      );
    }
    throw err;
  }
}
