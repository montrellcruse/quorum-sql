import type { DraftAction, DraftOutcome } from './types';

export function requireDraftOutcome(action: DraftAction, outcome: unknown): DraftOutcome {
  if (action.action === 'discard') {
    if (outcome === 'approved' || outcome === 'deleted') return outcome;
  } else if (outcome === 'draft') {
    return outcome;
  }
  throw new Error('Draft change could not be confirmed');
}
