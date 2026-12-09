/**
 * AC-02-003 multi-window CTC stitch policy.
 *
 * Product limit (honest): Studio auto-handoff of FastConformer CTC frames to HAMTA
 * is SINGLE_WINDOW_ONLY. Overlapping chunked windows are not stitched into a
 * track-length posterior matrix — that would invent coverage or double-count
 * overlap frames. Multi-window jobs therefore refuse auto-handoff (no fabrication).
 */

export const BROWSER_CTC_HANDOFF_POLICY = {
  findingId: 'AC-02-003',
  status: 'CLOSED_WITH_LIMIT' as const,
  mode: 'SINGLE_WINDOW_ONLY' as const,
  multiWindowStitchSupported: false,
  rationale:
    'Overlapping FastConformer windows cannot be naively concatenated without inventing frame coverage; auto-handoff requires lastTotalChunks === 1.',
};

export function shouldAutoHandoffBrowserCtcEvidence(windowCount: number): boolean {
  if (!Number.isFinite(windowCount) || windowCount <= 0) return false;
  if (!BROWSER_CTC_HANDOFF_POLICY.multiWindowStitchSupported) {
    return Math.trunc(windowCount) === 1;
  }
  return true;
}
