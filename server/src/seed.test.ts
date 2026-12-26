import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { bootstrapFirstUser, parseSeedRequest } from './seed.js';

vi.mock('./middleware/auth.js', () => ({
  hashPassword: vi.fn(async () => 'synthetic-hash'),
}));

const env = {
  NODE_ENV: 'production',
  ADMIN_EMAIL: ' First@Example.invalid ',
  ADMIN_PASSWORD: 'Synthetic-1!',
  ADMIN_NAME: ' First User ',
};

describe('migration options', () => {
  it('leaves ordinary boots alone even with legacy seed settings', () => {
    expect(parseSeedRequest([], {})).toBeUndefined();
    expect(parseSeedRequest([], { ...env, APPLY_SEED: 'true' })).toBeUndefined();
  });

  it('only permits explicit development or test fixtures', () => {
    for (const NODE_ENV of ['test', 'development']) {
      expect(parseSeedRequest(['--seed'], { NODE_ENV })).toEqual({ kind: 'fixtures' });
      expect(() => parseSeedRequest(['--bootstrap', '--seed'], { NODE_ENV })).toThrow();
    }
    expect(() => parseSeedRequest(['--seed'], env)).toThrow();
    expect(() => parseSeedRequest(['--seed'], {})).toThrow();
  });

  it.each([
    { ADMIN_EMAIL: undefined },
    { ADMIN_EMAIL: 'invalid' },
    { ADMIN_PASSWORD: undefined },
    { ADMIN_PASSWORD: 'weak' },
    { ADMIN_PASSWORD: 'A1!' + 'é'.repeat(35) },
  ])('rejects invalid bootstrap inputs before database work (case %#)', (overrides) => {
    expect(() => parseSeedRequest(['--bootstrap'], { ...env, ...overrides }))
      .toThrow(/Bootstrap requires ADMIN_EMAIL.*ADMIN_PASSWORD/);
  });
});

describe('first local account', () => {
  it('inserts once and leaves an existing account alone even when inputs change', async () => {
    const request = parseSeedRequest(['--bootstrap'], env);
    if (request?.kind !== 'bootstrap') throw new Error('Expected a bootstrap request');
    const users: unknown[][] = [];
    const query = vi.fn(async (sql: string, values: unknown[]) => {
      if (sql.startsWith('INSERT')) {
        expect(sql).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM auth\.users\)/i);
        expect(sql).toMatch(/ON CONFLICT DO NOTHING/i);
        if (users.length) return { rowCount: 0 };
        users.push(values);
        return { rowCount: 1 };
      }
      return { rowCount: null };
    });
    const release = vi.fn();
    const pool = { connect: async () => ({ query, release }) } as unknown as Pool;

    await expect(bootstrapFirstUser(pool, request.user)).resolves.toBe(true);
    await expect(bootstrapFirstUser(pool, {
      ...request.user, password: 'Different-2!', fullName: 'Changed',
    })).resolves.toBe(false);
    await expect(bootstrapFirstUser(pool, {
      ...request.user, email: 'another@example.invalid',
    })).resolves.toBe(false);

    expect(users).toEqual([
      ['first@example.invalid', 'First User', 'synthetic-hash', '{"full_name":"First User"}'],
    ]);
    const transaction = [
      'BEGIN',
      'LOCK TABLE auth.users IN SHARE ROW EXCLUSIVE MODE',
      expect.stringMatching(/^INSERT INTO auth\.users/),
      'COMMIT',
    ];
    expect(query.mock.calls.map(([sql]) => sql)).toEqual([...transaction, ...transaction, ...transaction]);
    expect(release).toHaveBeenCalledTimes(3);
  });
});
