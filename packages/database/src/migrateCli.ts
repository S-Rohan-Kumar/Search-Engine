import { createPgPool } from './pool.js';
import { runMigrations } from './migrator.js';

async function main() {
  const pool = createPgPool();
  try {
    const applied = await runMigrations(pool);
    console.log(JSON.stringify({ appliedMigrations: applied }));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[CrawlScope Migrate] Fatal error:', err);
  process.exit(1);
});
