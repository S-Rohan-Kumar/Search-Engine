import { Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { RedisUrlFrontier } from '../frontier/index.js';

export type CrawlJobPayload =
  | {
      type: 'SEED_CRAWL';
      seedUrls: string[];
      allowedDomains?: string[];
      includeSubdomains?: boolean;
      maxRetries?: number;
    }
  | {
      type: 'RECOVER_LEASES';
      limit?: number;
    };

export interface CrawlJobResult {
  type: CrawlJobPayload['type'];
  addedCount?: number;
  duplicateCount?: number;
  recoveredCount?: number;
}

export class CrawlJobQueue {
  readonly queue: Queue<CrawlJobPayload, CrawlJobResult>;
  readonly worker: Worker<CrawlJobPayload, CrawlJobResult>;

  constructor(
    connection: Redis,
    private readonly frontier: RedisUrlFrontier,
    queueName = 'crawlscope-jobs'
  ) {
    this.queue = new Queue<CrawlJobPayload, CrawlJobResult>(queueName, {
      connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    });

    this.worker = new Worker<CrawlJobPayload, CrawlJobResult>(
      queueName,
      async (job: Job<CrawlJobPayload, CrawlJobResult>) => this.processJob(job),
      { connection }
    );
  }

  async enqueueSeed(
    payload: Extract<CrawlJobPayload, { type: 'SEED_CRAWL' }>
  ): Promise<Job<CrawlJobPayload, CrawlJobResult>> {
    return this.queue.add('seed-crawl', payload);
  }

  async enqueueLeaseRecovery(limit = 100): Promise<Job<CrawlJobPayload, CrawlJobResult>> {
    return this.queue.add('recover-leases', { type: 'RECOVER_LEASES', limit });
  }

  private async processJob(job: Job<CrawlJobPayload, CrawlJobResult>): Promise<CrawlJobResult> {
    if (job.data.type === 'SEED_CRAWL') {
      const payload = job.data;
      const results = await this.frontier.discoverMany(
        payload.seedUrls.map((url) => ({
          url,
          depth: 0,
          priority: 0,
          allowedDomains: payload.allowedDomains,
          includeSubdomains: payload.includeSubdomains,
          maxRetries: payload.maxRetries,
        }))
      );
      const addedCount = results.filter((r) => r.outcome === 'ADDED').length;
      const duplicateCount = results.filter((r) => r.outcome === 'DUPLICATE').length;
      return { type: 'SEED_CRAWL', addedCount, duplicateCount };
    }

    const recovered = await this.frontier.recoverExpiredLeases(Date.now(), job.data.limit ?? 100);
    return { type: 'RECOVER_LEASES', recoveredCount: recovered.length };
  }

  async close(): Promise<void> {
    await this.worker.close();
    await this.queue.close();
  }
}
