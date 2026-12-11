/**
 * Engine III (موتور سوم) — map APPROVED EDL text-cleanup proposals to soft-delete token IDs.
 * Silence / breath ops do not imply transcript word deletion.
 */

import type { EditProposal } from './EditDecisionTypes';

const TEXT_DELETION_OPERATIONS = new Set([
  'REMOVE_FILLER',
  'REMOVE_ACCIDENTAL_REPETITION',
  'REMOVE_STUTTER',
  'REMOVE_REPETITION',
  'REVIEW_FALSE_START',
  'REVIEW_SELF_CORRECTION',
]);

export function isEngineIiiTextDeletionOperation(operation: string): boolean {
  return TEXT_DELETION_OPERATIONS.has(operation);
}

export function collectApprovedTextDeletionTokenIds(
  proposals: readonly EditProposal[],
  proposalIds?: ReadonlySet<string> | readonly string[],
): {
  readonly tokenIds: readonly string[];
  readonly proposalIds: readonly string[];
  readonly skippedSilenceOrNonText: number;
} {
  const allow =
    proposalIds === undefined
      ? null
      : proposalIds instanceof Set
        ? proposalIds
        : new Set(proposalIds);

  const tokenIds: string[] = [];
  const appliedProposalIds: string[] = [];
  let skippedSilenceOrNonText = 0;
  const seen = new Set<string>();

  for (const prop of proposals) {
    if (allow && !allow.has(prop.proposalId)) continue;
    if (prop.status !== 'APPROVED') continue;
    if (!isEngineIiiTextDeletionOperation(prop.operation)) {
      skippedSilenceOrNonText += 1;
      continue;
    }
    if (prop.relatedTokenIds.length === 0) {
      skippedSilenceOrNonText += 1;
      continue;
    }
    appliedProposalIds.push(prop.proposalId);
    for (const id of prop.relatedTokenIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      tokenIds.push(id);
    }
  }

  return {
    tokenIds,
    proposalIds: appliedProposalIds,
    skippedSilenceOrNonText,
  };
}

/** Side-by-side preview: original excerpt vs cleaned (tokens removed). */
export function buildEngineIiiCleanedPreview(params: {
  readonly tokens: readonly { readonly id: string; readonly displayText: string }[];
  readonly relatedTokenIds: readonly string[];
  readonly relatedText?: string;
}): { readonly original: string; readonly cleaned: string } {
  const remove = new Set(params.relatedTokenIds);
  if (params.tokens.length === 0) {
    const original = params.relatedText?.trim() ?? '';
    return { original, cleaned: '' };
  }

  // Prefer a small window around related tokens for context.
  const indexes = params.tokens
    .map((t, i) => (remove.has(t.id) ? i : -1))
    .filter((i) => i >= 0);
  if (indexes.length === 0) {
    const original = params.relatedText?.trim() ?? '';
    return { original, cleaned: original };
  }

  const start = Math.max(0, Math.min(...indexes) - 2);
  const end = Math.min(params.tokens.length - 1, Math.max(...indexes) + 2);
  const window = params.tokens.slice(start, end + 1);
  const original = window.map((t) => t.displayText).join(' ').trim();
  const cleaned = window
    .filter((t) => !remove.has(t.id))
    .map((t) => t.displayText)
    .join(' ')
    .trim();
  return { original, cleaned };
}

export function confidenceBucketLabel(
  classification: EditProposal['confidenceClassification'],
  isFa: boolean,
): string {
  switch (classification) {
    case 'CALIBRATED_HIGH':
    case 'HIGH_HEURISTIC':
      return isFa ? 'اطمینان بالا' : 'HIGH CONFIDENCE';
    case 'CALIBRATED_MEDIUM':
    case 'MEDIUM_HEURISTIC':
    case 'MODEL_RAW':
      return isFa ? 'اطمینان متوسط' : 'MEDIUM CONFIDENCE';
    case 'CALIBRATED_LOW':
    case 'LOW_HEURISTIC':
    case 'INSUFFICIENT':
    case 'UNSUPPORTED':
      return isFa ? 'اطمینان پایین' : 'LOW CONFIDENCE';
    default:
      return isFa ? 'اطمینان نامشخص' : 'UNKNOWN CONFIDENCE';
  }
}
