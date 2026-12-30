import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockQuery = vi.fn();
const mockConnect = vi.fn();
const mockEnd = vi.fn();
const mockOn = vi.fn();

vi.mock('pg', () => ({
  Pool: vi.fn(() => ({
    query: mockQuery,
    connect: mockConnect,
    end: mockEnd,
    on: mockOn,
  })),
}));

const { query, withTransaction, closePool } = await import('../src/db/pool.js');

describe('db pool helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('executes parameterized SQL via query helper', async () => {
    const fakeResult = { rows: [{ id: '1' }], rowCount: 1 };
    mockQuery.mockResolvedValueOnce(fakeResult);

    const res = await query<{ id: string }>('SELECT id FROM users WHERE id = $1', ['user-1']);

    expect(mockQuery).toHaveBeenCalledWith('SELECT id FROM users WHERE id = $1', ['user-1']);
    expect(res).toBe(fakeResult);
  });

  it('commits transaction on success and always releases the client', async () => {
    const clientQuery = vi.fn().mockResolvedValue({ rows: [] });
    const clientRelease = vi.fn();
    mockConnect.mockResolvedValueOnce({
      query: clientQuery,
      release: clientRelease,
    });

    const result = await withTransaction(async (client) => {
      await client.query('INSERT INTO accounts (id) VALUES ($1)', ['acc-1']);
      return 'done';
    });

    expect(result).toBe('done');
    expect(clientQuery).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(clientQuery).toHaveBeenNthCalledWith(2, 'INSERT INTO accounts (id) VALUES ($1)', ['acc-1']);
    expect(clientQuery).toHaveBeenNthCalledWith(3, 'COMMIT');
    expect(clientQuery).not.toHaveBeenCalledWith('ROLLBACK');
    expect(clientRelease).toHaveBeenCalledTimes(1);
  });

  it('rolls back transaction on thrown error, rethrows, and always releases the client', async () => {
    const clientQuery = vi.fn().mockResolvedValue({ rows: [] });
    const clientRelease = vi.fn();
    mockConnect.mockResolvedValueOnce({
      query: clientQuery,
      release: clientRelease,
    });

    const boom = new Error('Constraint violation');

    await expect(
      withTransaction(async () => {
        throw boom;
      }),
    ).rejects.toThrow(boom);

    expect(clientQuery).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(clientQuery).toHaveBeenNthCalledWith(2, 'ROLLBACK');
    expect(clientQuery).not.toHaveBeenCalledWith('COMMIT');
    expect(clientRelease).toHaveBeenCalledTimes(1);
    expect(clientRelease).toHaveBeenCalledWith();
  });

  it('destroys the client and preserves original error if ROLLBACK fails', async () => {
    const rollbackError = new Error('Rollback connection lost');
    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockRejectedValueOnce(rollbackError); // ROLLBACK
    const clientRelease = vi.fn();
    mockConnect.mockResolvedValueOnce({
      query: clientQuery,
      release: clientRelease,
    });

    const originalError = new Error('Original query failure');

    await expect(
      withTransaction(async () => {
        throw originalError;
      }),
    ).rejects.toThrow(originalError);

    expect(clientRelease).toHaveBeenCalledTimes(1);
    expect(clientRelease).toHaveBeenCalledWith(rollbackError);
  });

  it('destroys the client with true if ROLLBACK rejects with a non-Error value', async () => {
    const clientQuery = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockRejectedValueOnce('socket closed'); // ROLLBACK
    const clientRelease = vi.fn();
    mockConnect.mockResolvedValueOnce({
      query: clientQuery,
      release: clientRelease,
    });

    const originalError = new Error('Original query failure');

    await expect(
      withTransaction(async () => {
        throw originalError;
      }),
    ).rejects.toThrow(originalError);

    expect(clientRelease).toHaveBeenCalledTimes(1);
    expect(clientRelease).toHaveBeenCalledWith(true);
  });

  it('closes the pool cleanly via closePool', async () => {
    mockEnd.mockResolvedValueOnce(undefined);
    await closePool();
    expect(mockEnd).toHaveBeenCalledTimes(1);
  });
});
