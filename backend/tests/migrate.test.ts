import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MIGRATIONS_DIR,
  runMigrations,
  type MigrationClient,
  type MigrationPool,
} from '../src/db/migrate.js';

const emptyQueryResult = { rows: [], rowCount: 0, command: '', oid: 0, fields: [] };

function createMockPool(appliedNames: string[] = []) {
  const poolQuery = vi.fn(async (text: string) => {
    if (text.includes('SELECT name FROM schema_migrations')) {
      return { rows: appliedNames.map((name) => ({ name })), rowCount: appliedNames.length, command: 'SELECT', oid: 0, fields: [] };
    }
    return { rows: [], rowCount: 0, command: 'CREATE', oid: 0, fields: [] };
  });

  const clientCalls: Array<{ text: string; params?: unknown[] }> = [];
  const clientQuery = vi.fn(async (text: string, params?: unknown[]) => {
    clientCalls.push(params !== undefined ? { text, params } : { text });
    return { rows: [], rowCount: 0, command: '', oid: 0, fields: [] };
  });
  const clientRelease = vi.fn();
  const client: MigrationClient = {
    query: clientQuery as unknown as MigrationClient['query'],
    release: clientRelease,
  };

  const connect = vi.fn(async () => client);
  const pool: MigrationPool = {
    query: poolQuery as unknown as MigrationPool['query'],
    connect,
  };

  return { pool, poolQuery, connect, clientQuery, clientRelease, clientCalls };
}

describe('runMigrations', () => {
  const tempDirs: string[] = [];

  async function makeTempMigrationsDir(files: Record<string, string>): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spendwise-migrate-'));
    tempDirs.push(dir);
    for (const [name, content] of Object.entries(files)) {
      await fs.writeFile(path.join(dir, name), content, 'utf8');
    }
    return dir;
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await fs.rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('skips already-applied migrations and runs pending SQL files in sorted order inside transactions', async () => {
    const dir = await makeTempMigrationsDir({
      '010_third.sql': 'CREATE TABLE third (id UUID PRIMARY KEY);',
      '002_second.sql': 'CREATE TABLE second (id UUID PRIMARY KEY);',
      '001_first.sql': 'CREATE TABLE first (id UUID PRIMARY KEY);',
      'README.txt': 'not a migration',
    });

    const mock = createMockPool(['001_first.sql']);
    const logger = { log: vi.fn() };

    const result = await runMigrations({ pool: mock.pool, migrationsDir: dir, logger });

    expect(result).toEqual({
      applied: ['002_second.sql', '010_third.sql'],
      skipped: ['001_first.sql'],
    });

    expect(mock.poolQuery).toHaveBeenCalledTimes(2);
    expect(mock.poolQuery.mock.calls[0][0]).toContain('CREATE TABLE IF NOT EXISTS schema_migrations');
    expect(mock.poolQuery.mock.calls[0][0]).toContain('TIMESTAMPTZ');
    expect(mock.poolQuery.mock.calls[1][0]).toContain('SELECT name FROM schema_migrations');

    expect(mock.connect).toHaveBeenCalledTimes(2);
    expect(mock.clientCalls).toEqual([
      { text: 'BEGIN' },
      { text: 'CREATE TABLE second (id UUID PRIMARY KEY);' },
      { text: 'INSERT INTO schema_migrations (name) VALUES ($1)', params: ['002_second.sql'] },
      { text: 'COMMIT' },
      { text: 'BEGIN' },
      { text: 'CREATE TABLE third (id UUID PRIMARY KEY);' },
      { text: 'INSERT INTO schema_migrations (name) VALUES ($1)', params: ['010_third.sql'] },
      { text: 'COMMIT' },
    ]);
    expect(mock.clientRelease).toHaveBeenCalledTimes(2);
    expect(mock.clientRelease).toHaveBeenNthCalledWith(1);
    expect(mock.clientRelease).toHaveBeenNthCalledWith(2);
  });

  it('does not start a transaction when all migrations are already applied', async () => {
    const dir = await makeTempMigrationsDir({
      '001_first.sql': 'CREATE TABLE first (id UUID PRIMARY KEY);',
    });
    const mock = createMockPool(['001_first.sql']);

    const result = await runMigrations({
      pool: mock.pool,
      migrationsDir: dir,
      logger: { log: vi.fn() },
    });

    expect(result).toEqual({ applied: [], skipped: ['001_first.sql'] });
    expect(mock.connect).not.toHaveBeenCalled();
  });

  it('rolls back, rethrows, and releases client when a pending migration fails', async () => {
    const dir = await makeTempMigrationsDir({
      '001_fail.sql': 'INVALID SQL;',
      '002_never_run.sql': 'CREATE TABLE never_run (id UUID PRIMARY KEY);',
    });
    const mock = createMockPool();
    const boom = new Error('syntax error');

    mock.clientQuery
      .mockResolvedValueOnce(emptyQueryResult) // BEGIN
      .mockRejectedValueOnce(boom) // migration SQL
      .mockResolvedValueOnce(emptyQueryResult); // ROLLBACK

    await expect(
      runMigrations({ pool: mock.pool, migrationsDir: dir, logger: { log: vi.fn() } }),
    ).rejects.toThrow(boom);

    expect(mock.connect).toHaveBeenCalledTimes(1);
    expect(mock.clientQuery).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(mock.clientQuery).toHaveBeenNthCalledWith(2, 'INVALID SQL;');
    expect(mock.clientQuery).toHaveBeenNthCalledWith(3, 'ROLLBACK');
    expect(mock.clientQuery).not.toHaveBeenCalledWith('COMMIT');
    expect(mock.clientRelease).toHaveBeenCalledTimes(1);
    expect(mock.clientRelease).toHaveBeenCalledWith();
  });

  it('destroys client and preserves original error if ROLLBACK fails', async () => {
    const dir = await makeTempMigrationsDir({
      '001_fail.sql': 'INVALID SQL;',
    });
    const mock = createMockPool();
    const originalError = new Error('syntax error');
    const rollbackError = new Error('connection lost');

    mock.clientQuery
      .mockResolvedValueOnce(emptyQueryResult) // BEGIN
      .mockRejectedValueOnce(originalError) // migration SQL
      .mockRejectedValueOnce(rollbackError); // ROLLBACK

    await expect(
      runMigrations({ pool: mock.pool, migrationsDir: dir, logger: { log: vi.fn() } }),
    ).rejects.toThrow(originalError);

    expect(mock.clientRelease).toHaveBeenCalledTimes(1);
    expect(mock.clientRelease).toHaveBeenCalledWith(rollbackError);
  });

  it('loads repository migrations in sorted order with required schema conventions', async () => {
    const mock = createMockPool();

    const result = await runMigrations({
      pool: mock.pool,
      migrationsDir: DEFAULT_MIGRATIONS_DIR,
      logger: { log: vi.fn() },
    });

    expect(result.applied).toEqual([
      '001_auth_and_users.sql',
      '002_accounts_categories.sql',
      '003_core_tracking_and_planning.sql',
    ]);
    expect(result.skipped).toEqual([]);

    const authSql = mock.clientCalls[1].text;
    const financeSql = mock.clientCalls[5].text;
    const coreTrackingSql = mock.clientCalls[9].text;
    const allSql = `${authSql}\n${financeSql}\n${coreTrackingSql}`;

    expect(authSql).toContain('CREATE TABLE users');
    expect(authSql).toMatch(/email\s+TEXT\s+NOT NULL\s+UNIQUE\s+CHECK\s*\(email\s*=\s*LOWER\(email\)\)/);
    expect(authSql).toMatch(/currency\s+VARCHAR\(3\)\s+NOT NULL\s+DEFAULT\s+'USD'/);
    expect(authSql).toContain('CREATE TABLE refresh_tokens');
    expect(authSql).toContain('CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens (user_id)');
    expect(authSql).toContain('CREATE TABLE password_reset_tokens');
    expect(authSql).toContain(
      'CREATE INDEX idx_password_reset_tokens_user_id ON password_reset_tokens (user_id)',
    );

    expect(financeSql).toContain('CREATE TABLE accounts');
    expect(financeSql).toContain("CHECK (type IN ('cash', 'bank', 'card', 'wallet'))");
    expect(financeSql).toMatch(/opening_balance_cents\s+BIGINT\s+NOT NULL\s+DEFAULT\s+0/);
    expect(financeSql).toContain('CREATE INDEX idx_accounts_user_id ON accounts (user_id)');
    expect(financeSql).toContain('CREATE TABLE categories');
    expect(financeSql).toMatch(/user_id\s+UUID\s+REFERENCES\s+users\(id\)/);
    expect(financeSql).toContain("CHECK (type IN ('income', 'expense'))");
    expect(financeSql).toContain('CREATE INDEX idx_categories_user_id ON categories (user_id)');

    expect(coreTrackingSql).toContain('CREATE TABLE transactions');
    expect(coreTrackingSql).toContain("CHECK (type IN ('income', 'expense', 'transfer'))");
    expect(coreTrackingSql).toContain('CHECK (amount_cents > 0)');
    expect(coreTrackingSql).toContain('CREATE INDEX idx_transactions_user_id_occurred_on ON transactions (user_id, occurred_on DESC)');
    expect(coreTrackingSql).toContain('CREATE INDEX idx_transactions_user_id_account_id ON transactions (user_id, account_id)');

    expect(coreTrackingSql).toContain('CREATE TABLE budgets');
    expect(coreTrackingSql).toContain('CHECK (limit_cents > 0)');
    expect(coreTrackingSql).toContain('UNIQUE (user_id, category_id, month)');

    expect(coreTrackingSql).toContain('CREATE TABLE recurring_rules');
    expect(coreTrackingSql).toContain("CHECK (frequency IN ('daily', 'weekly', 'monthly'))");
    expect(coreTrackingSql).toContain('CHECK (amount_cents > 0)');

    expect(coreTrackingSql).toContain('CREATE TABLE savings_goals');
    expect(coreTrackingSql).toContain('CHECK (target_cents > 0)');
    expect(coreTrackingSql).toContain('CHECK (current_cents >= 0)');

    // Every PK uses UUID and no floating-point / numeric money types are used
    expect(allSql.match(/id UUID PRIMARY KEY DEFAULT gen_random_uuid\(\)/g)).toHaveLength(9);
    expect(allSql).not.toMatch(/\b(FLOAT|DOUBLE|REAL|DECIMAL|NUMERIC)\b/i);
    // All timestamp columns use TIMESTAMPTZ (no bare TIMESTAMP)
    expect(allSql).not.toMatch(/\bTIMESTAMP\b(?!TZ)/i);
  });
});
