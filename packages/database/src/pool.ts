import pg, { type Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { loadConfig } from '@crawlscope/config';

const { Pool: PgPool } = pg;

export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<R>>;
}

export interface TransactionPool extends Queryable {
  connect(): Promise<PoolClient>;
}

export function createPgPool(): Pool {
  const config = loadConfig();
  const pool = new PgPool({
    host: config.postgres.host,
    port: config.postgres.port,
    database: config.postgres.database,
    user: config.postgres.user,
    password: config.postgres.password,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 3000,
  });
  pool.on('error', (err) => {
    console.error('[CrawlScope DB] PostgreSQL pool error:', err.message);
  });
  return pool;
}

export async function withTransaction<T>(
  pool: TransactionPool,
  fn: (client: Queryable) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
