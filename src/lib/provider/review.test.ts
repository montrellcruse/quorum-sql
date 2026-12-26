import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRestAdapter } from './restAdapter';
import { createSupabaseAdapter } from './supabaseAdapter';

const { rpc, http } = vi.hoisted(() => ({ rpc: vi.fn(), http: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'reviewer' } } }) },
    rpc,
  },
}));
vi.mock('@/lib/http', () => ({ http }));

afterEach(() => vi.resetAllMocks());

describe.each([
  ['approve', 'approve_query_with_quota', '_approver_user_id'],
  ['reject', 'reject_query_with_authorization', '_rejecter_user_id'],
] as const)('%s a pending revision', (action, procedure, actor) => {
  const supabase = createSupabaseAdapter().queries;
  const rest = createRestAdapter().queries;

  it('requires an explicit successful Supabase result', async () => {
    rpc.mockResolvedValueOnce({ data: { success: true, approved: false }, error: null });
    await expect(supabase[action]('query', 'revision')).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledExactlyOnceWith(procedure, {
      _query_id: 'query',
      _query_history_id: 'revision',
      [actor]: 'reviewer',
    });

    rpc.mockResolvedValueOnce({ data: { success: false, error: 'Review declined' }, error: null });
    await expect(supabase[action]('query', 'revision')).rejects.toThrow('Review declined');
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(supabase[action]('query', 'revision')).rejects.toThrow();
    rpc.mockResolvedValueOnce({ data: null, error: new Error('RPC unavailable') });
    await expect(supabase[action]('query', 'revision')).rejects.toThrow('RPC unavailable');
  });

  it('sends the same query and revision through REST and propagates failures', async () => {
    http.mockResolvedValueOnce({ ok: true });
    await expect(rest[action]('query', 'revision')).resolves.toBeUndefined();
    expect(http).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(new RegExp('/queries/query/' + action + '$')),
      { method: 'POST', body: JSON.stringify({ historyId: 'revision' }) },
      expect.any(Object)
    );
    http.mockRejectedValueOnce(new Error('Review declined'));
    await expect(rest[action]('query', 'revision')).rejects.toThrow('Review declined');
  });
});
