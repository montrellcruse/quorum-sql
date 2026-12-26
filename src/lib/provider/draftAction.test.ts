import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRestAdapter } from './restAdapter';
import { createSupabaseAdapter } from './supabaseAdapter';

const { rpc, http } = vi.hoisted(() => ({ rpc: vi.fn(), http: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
vi.mock('@/lib/http', () => ({ http }));
afterEach(() => vi.resetAllMocks());

const rest = createRestAdapter().queries;
const supabase = createSupabaseAdapter().queries;

describe.each([
  [{ action: 'start' }, 'draft'],
  [{ action: 'discard' }, 'approved'],
  [{ action: 'discard' }, 'deleted'],
  [{ action: 'revert', historyId: 'revision' }, 'draft'],
] as const)('draft operation %j', (request, outcome) => {
  it('sends only the action and revision reference and returns the stored outcome', async () => {
    rpc.mockResolvedValueOnce({ data: outcome, error: null });
    http.mockResolvedValueOnce({ outcome });
    await expect(supabase.changeDraft('query', request)).resolves.toBe(outcome);
    await expect(rest.changeDraft('query', request)).resolves.toBe(outcome);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('change_query_draft', {
      _query_id: 'query',
      _action: request.action,
      _history_id: request.action === 'revert' ? request.historyId : null,
    });
    expect(http).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/\/queries\/query\/draft$/),
      { method: 'POST', body: JSON.stringify(request) },
      expect.any(Object)
    );
  });
});

it('rejects missing or unexpected outcomes and propagates provider errors', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: null });
  http.mockResolvedValueOnce({ outcome: 'deleted' });
  for (const provider of [rest, supabase]) {
    await expect(provider.changeDraft('query', { action: 'start' })).rejects.toThrow('could not be confirmed');
  }
  rpc.mockResolvedValueOnce({ data: null, error: new Error('Pending review') });
  http.mockRejectedValueOnce(new Error('Pending review'));
  for (const provider of [rest, supabase]) {
    await expect(provider.changeDraft('query', { action: 'discard' })).rejects.toThrow('Pending review');
  }
});
