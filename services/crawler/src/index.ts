import { Redis } from 'ioredis';
import dotenv from 'dotenv';
import path from 'path';
import crypto from 'crypto';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const workerId = `worker-${crypto.randomBytes(3).toString('hex')}`;
console.log(`[CrawlScope Worker] Initializing worker: ${workerId}`);

const redis = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  maxRetriesPerRequest: 3,
});

async function main() {
  try {
    const pong = await redis.ping();
    console.log(`[CrawlScope Worker] Connected to Redis. Ping response: ${pong}`);
    console.log(`[CrawlScope Worker] Worker ${workerId} is standing by for Phase 1 crawler jobs.`);
  } catch (error) {
    console.error(`[CrawlScope Worker] Failed to connect to Redis:`, error);
    process.exit(1);
  }
}

async function shutdown(signal: string) {
  console.log(`\n[CrawlScope Worker] Received ${signal}. Gracefully shutting down ${workerId}...`);
  try {
    await redis.quit();
    console.log(`[CrawlScope Worker] Redis connection closed cleanly.`);
    process.exit(0);
  } catch (err) {
    console.error(`[CrawlScope Worker] Error during shutdown:`, err);
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

main();
