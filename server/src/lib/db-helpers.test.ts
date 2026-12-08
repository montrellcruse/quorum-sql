import type { Pool, PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createWithClient, createWithReadClient } from './db-helpers.js';

// The pool/client boundary is fake; transaction and RLS scoping logic stays real.
describe.each([
  ['write', createWithClient, 'BEGIN'],
  ['read', createWithReadClient, 'BEGIN READ ONLY'],
] as const)('%s transaction boundary', (_name, create, begin) => {
  function setup() {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const release = vi.fn();
    const client = { query, release } as unknown as PoolClient;
    const connect = vi.fn().mockResolvedValue(client);
    return { query, release, client, connect, run: create({ connect } as unknown as Pool) };
  }

  it('scopes authenticated RLS settings to a committed transaction and returns the result', async () => {
    const { run, query, release, client } = setup();
    const result = await run('user-123', async (connected) => {
      expect(connected).toBe(client);
      // The callback must not execute before its RLS context has been established.
      expect(query.mock.calls).toEqual([
        [begin], ["select set_config('app.user_id', $1, true)", ['user-123']],
        ["select set_config('app.role', 'authenticated', true)"],
      ]);
      return { id: 42 };
    });
    expect(result).toEqual({ id: 42 });
    expect(query.mock.calls.at(-1)).toEqual(['COMMIT']);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('does not assign authenticated identity to anonymous work', async () => {
    const { run, query, release } = setup();
    await expect(run(null, async () => 'ready')).resolves.toBe('ready');
    expect(query.mock.calls).toEqual([[begin], ['COMMIT']]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rolls back callback failures and preserves the original error even if rollback fails', async () => {
    const { run, query, release } = setup();
    const failure = new Error('operation rejected');
    query.mockImplementation(async (sql: string) => {
      if (sql === 'ROLLBACK') throw new Error('connection lost');
      return { rows: [] };
    });
    await expect(run('user-123', async () => { throw failure; })).rejects.toBe(failure);
    expect(query.mock.calls.at(-1)).toEqual(['ROLLBACK']);
    expect(query.mock.calls.some(([sql]) => sql === 'COMMIT')).toBe(false);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('does not run application work when request context fails', async () => {
    const { run, query, release } = setup();
    const failure = new Error('context denied');
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("set_config('app.user_id'")) throw failure;
      return { rows: [] };
    });
    const callback = vi.fn();
    await expect(run('user-123', callback)).rejects.toBe(failure);
    expect(callback).not.toHaveBeenCalled();
    expect(query.mock.calls.at(-1)).toEqual(['ROLLBACK']);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rolls back a failed commit and releases the acquired connection', async () => {
    const { run, query, release } = setup();
    const failure = new Error('commit failed');
    query.mockImplementation(async (sql: string) => {
      if (sql === 'COMMIT') throw failure;
      return { rows: [] };
    });
    await expect(run(null, async () => 1)).rejects.toBe(failure);
    expect(query.mock.calls).toEqual([[begin], ['COMMIT'], ['ROLLBACK']]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('surfaces pool acquisition failures without running the callback', async () => {
    const { run, connect, release } = setup();
    const failure = new Error('pool exhausted');
    connect.mockRejectedValue(failure);
    const callback = vi.fn();
    await expect(run(null, callback)).rejects.toBe(failure);
    expect(callback).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });
});
