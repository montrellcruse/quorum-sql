import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import approvalRoutes from './approvals.js';

const queryId = '10000000-0000-4000-8000-000000000001';
const historyId = '10000000-0000-4000-8000-000000000002';
const reviewerId = '10000000-0000-4000-8000-000000000003';
vi.mock('../middleware/auth.js', () => ({
  isValidUUID: (value: string) => value === queryId,
  requireAuthenticatedUser: async (req: FastifyRequest) => {
    req.user = { id: reviewerId, source: 'session' };
  },
}));

describe.each([
  ['approve', 'approve_query_with_quota'],
  ['reject', 'reject_query_with_authorization'],
])('POST /queries/:id/%s', (action, procedure) => {
  let app: FastifyInstance;
  const query = vi.fn();
  const decide = () => app.inject({
    method: 'POST',
    url: `/queries/${queryId}/${action}`,
    payload: { historyId },
  });

  beforeEach(async () => {
    query.mockReset();
    app = Fastify();
    app.decorate('withClient', async (userId, work) => {
      expect(userId).toBe(reviewerId);
      return work({ query } as unknown as PoolClient);
    });
    await app.register(approvalRoutes);
  });

  afterEach(async () => { await app.close(); });

  it('binds the query, history and session actor to the UUID overload', async () => {
    query.mockResolvedValue({ rows: [{ result: { success: true } }] });
    const response = await decide();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(query).toHaveBeenCalledExactlyOnceWith(
      `select public.${procedure}($1::uuid, $2::uuid, $3::uuid) as result`,
      [queryId, historyId, reviewerId],
    );
  });

  it('propagates a refused decision without reporting success', async () => {
    query.mockResolvedValue({ rows: [{ result: { success: false, error: 'Review declined' } }] });
    const response = await decide();
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: 'Review declined' });
  });

  it('returns forbidden for an unauthorized review', async () => {
    query.mockResolvedValue({ rows: [{ result: { success: false, code: 'forbidden', error: 'Query unavailable' } }] });
    expect((await decide()).statusCode).toBe(403);
  });

  it('fails closed on an unexpected database response', async () => {
    query.mockResolvedValue({ rows: [{ result: null }] });
    expect((await decide()).statusCode).toBe(500);
  });
});
