import { runBfsCrawl } from './bfsCrawler.js';

async function main() {
  const args = process.argv.slice(2);
  const seedUrl = args[0];

  if (!seedUrl) {
    console.error('Usage: npm run --workspace=@crawlscope/crawler crawl -- <seedUrl> [maxDepth] [maxPages]');
    process.exit(1);
  }

  let parsedSeed: URL;
  try {
    parsedSeed = new URL(seedUrl);
  } catch {
    console.error(`Invalid seed URL: ${seedUrl}`);
    process.exit(1);
  }

  const maxDepth = Number.parseInt(args[1] ?? '2', 10);
  const maxPages = Number.parseInt(args[2] ?? '20', 10);

  console.log(`[CrawlScope BFS] Starting crawl`);
  console.log(`  Seed: ${parsedSeed.toString()}`);
  console.log(`  Allowed domain: ${parsedSeed.hostname}`);
  console.log(`  Limits: maxDepth=${maxDepth}, maxPages=${maxPages}`);

  const report = await runBfsCrawl({
    seedUrls: [parsedSeed.toString()],
    allowedDomains: [parsedSeed.hostname],
    maxDepth: Number.isNaN(maxDepth) ? 2 : maxDepth,
    maxPages: Number.isNaN(maxPages) ? 20 : maxPages,
    delayMs: 250,
  });

  console.log(`\n[CrawlScope BFS] Completed in ${report.durationMs}ms`);
  console.log(`  Pages crawled: ${report.pages.length}`);
  console.log(`  Failures: ${report.failures.length}`);
  console.log(`  Unique URLs discovered: ${report.discoveredCount}`);

  for (const page of report.pages) {
    console.log(`  [depth=${page.depth}] (${page.status}) ${page.finalUrl} - "${page.title}" (${page.links.length} links)`);
  }

  for (const failure of report.failures) {
    console.log(`  [FAIL depth=${failure.depth}] ${failure.url}: ${failure.reason} - ${failure.error}`);
  }
}

main().catch((err) => {
  console.error('[CrawlScope BFS] Fatal error:', err);
  process.exit(1);
});
