import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import type { QueryResult, QueryResultRow } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, 'migrations');

const CREATE_MIGRATIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

export interface MigrationClient {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
  release(err?: Error | boolean): void;
}

export interface MigrationPool {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
  connect(): Promise<MigrationClient>;
}

export interface RunMigrationsOptions {
  pool: MigrationPool;
  migrationsDir?: string;
  logger?: Pick<Console, 'log'>;
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export async function runMigrations({
  pool,
  migrationsDir = DEFAULT_MIGRATIONS_DIR,
  logger = console,
}: RunMigrationsOptions): Promise<MigrationResult> {
  await pool.query(CREATE_MIGRATIONS_TABLE_SQL);

  const existing = await pool.query<{ name: string }>(
    'SELECT name FROM schema_migrations ORDER BY name ASC',
  );
  const appliedSet = new Set(existing.rows.map((row) => row.name));

  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  const migrationFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const file of migrationFiles) {
    if (appliedSet.has(file)) {
      skipped.push(file);
      continue;
    }

    const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    const client = await pool.connect();
    let rollbackError: Error | boolean | undefined;

    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      applied.push(file);
      logger.log(`Applied migration: ${file}`);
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

  return { applied, skipped };
}

async function main(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
  const { pool, closePool } = await import('./pool.js');
  try {
    const result = await runMigrations({ pool });
    console.log(
      `Migrations complete: ${result.applied.length} applied, ${result.skipped.length} skipped.`,
    );
  } finally {
    await closePool();
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  main().catch((error: unknown) => {
    console.error('Migration failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
