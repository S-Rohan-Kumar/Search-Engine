import { Redis } from 'ioredis';
import { loadConfig } from '@crawlscope/config';
import { RedisUrlFrontier } from './frontier/index.js';

async function main() {
  const args = process.argv.slice(2);
  const command = args[0] ?? 'stats';
  const config = loadConfig();

  const redis = new Redis({
    host: config.redis.host,
    port: config.redis.port,
    maxRetriesPerRequest: 3,
  });

  const frontier = new RedisUrlFrontier(redis, {
    prefix: process.env.FRONTIER_PREFIX || 'frontier',
  });

  try {
    if (command === 'seed') {
      const urls = args.slice(1);
      if (urls.length === 0) {
        console.error('Usage: npm run --workspace=@crawlscope/crawler frontier -- seed <url1> [url2...]');
        process.exitCode = 1;
        return;
      }
      const results = await frontier.discoverMany(
        urls.map((url) => ({ url, depth: 0 }))
      );
      console.log(JSON.stringify(results, null, 2));
      return;
    }

    if (command === 'recover') {
      const recovered = await frontier.recoverExpiredLeases();
      console.log(JSON.stringify({ recovered }, null, 2));
      return;
    }

    if (command === 'clear') {
      await frontier.clear();
      console.log(JSON.stringify({ cleared: true }, null, 2));
      return;
    }

    const stats = await frontier.getStats();
    console.log(JSON.stringify({ keys: frontier.getKeys(), stats }, null, 2));
  } finally {
    await redis.quit();
  }
}

main().catch((err) => {
  console.error('[CrawlScope Frontier CLI] Fatal error:', err);
  process.exit(1);
});
