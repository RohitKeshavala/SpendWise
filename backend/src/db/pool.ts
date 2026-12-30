import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { env } from '../config/env.js';

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params);
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  targetPool: Pick<Pool, 'connect'> = pool,
): Promise<T> {
  const client = await targetPool.connect();
  let rollbackError: Error | boolean | undefined;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rbErr) {
      // Destroy the pooled client when ROLLBACK fails while preserving the original error
      rollbackError = rbErr instanceof Error ? rbErr : true;
    }
    throw error;
  } finally {
    if (rollbackError !== undefined) {
      client.release(rollbackError);
    } else {
      client.release();
    }
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}
