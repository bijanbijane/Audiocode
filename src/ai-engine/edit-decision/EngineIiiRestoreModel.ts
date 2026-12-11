/**
 * Engine III — single restore story for transcript soft-delete + EDL text apply.
 *
 * Soft-delete remains the only transcript mutation. When Confirm-and-Apply from
 * EdlReviewPanel soft-deletes related tokens, we record proposal→token origins so
 * restore can reopen those EDL proposals (request review) instead of leaving
 * stale APPROVED items that look ready to re-apply.
 */

export type EngineIiiSoftDeleteOriginMap = Readonly<Record<string, readonly string[]>>;

/** Merge EDL confirm-apply token→proposal links into an origin index. */
export function recordEdlTextApplyOrigins(
  previous: EngineIiiSoftDeleteOriginMap,
  params: {
    readonly tokenIds: readonly string[];
    readonly proposalIds: readonly string[];
  },
): EngineIiiSoftDeleteOriginMap {
  if (params.tokenIds.length === 0 || params.proposalIds.length === 0) {
    return previous;
  }
  const next: Record<string, string[]> = {};
  for (const [tokenId, props] of Object.entries(previous)) {
    next[tokenId] = [...props];
  }
  for (const tokenId of params.tokenIds) {
    const set = new Set(next[tokenId] ?? []);
    for (const proposalId of params.proposalIds) set.add(proposalId);
    next[tokenId] = Array.from(set);
  }
  return next;
}

/** Drop origin entries for restored tokens; return proposal IDs that should reopen. */
export function takeOriginsOnRestore(
  previous: EngineIiiSoftDeleteOriginMap,
  restoredTokenIds: readonly string[],
): {
  readonly nextOrigins: EngineIiiSoftDeleteOriginMap;
  readonly proposalIdsToReopen: readonly string[];
} {
  if (restoredTokenIds.length === 0) {
    return { nextOrigins: previous, proposalIdsToReopen: [] };
  }
  const restoreSet = new Set(restoredTokenIds);
  const proposalIds = new Set<string>();
  const next: Record<string, readonly string[]> = {};
  for (const [tokenId, props] of Object.entries(previous)) {
    if (restoreSet.has(tokenId)) {
      for (const id of props) proposalIds.add(id);
      continue;
    }
    next[tokenId] = props;
  }
  return {
    nextOrigins: next,
    proposalIdsToReopen: Array.from(proposalIds),
  };
}

export function softDeleteOriginKind(
  origins: EngineIiiSoftDeleteOriginMap,
  tokenId: string,
): 'ENGINE_III_EDL' | 'MANUAL' {
  const props = origins[tokenId];
  return props && props.length > 0 ? 'ENGINE_III_EDL' : 'MANUAL';
}
