/** AC-04-002: keyboard-resizable center split sash bounds and stepping. */

export const STUDIO_SPLIT_SASH_MIN_PX = 46;
export const STUDIO_SPLIT_SASH_MAX_PX = 180;
export const STUDIO_SPLIT_SASH_DEFAULT_PX = 82;
export const STUDIO_SPLIT_SASH_STEP_PX = 8;

export function clampStudioSplitHeight(px: number): number {
  return Math.max(
    STUDIO_SPLIT_SASH_MIN_PX,
    Math.min(STUDIO_SPLIT_SASH_MAX_PX, Math.round(px)),
  );
}

export function nextStudioSplitHeightFromKey(
  currentPx: number,
  key: string,
): number | null {
  if (key === 'ArrowUp' || key === 'ArrowLeft') {
    return clampStudioSplitHeight(currentPx - STUDIO_SPLIT_SASH_STEP_PX);
  }
  if (key === 'ArrowDown' || key === 'ArrowRight') {
    return clampStudioSplitHeight(currentPx + STUDIO_SPLIT_SASH_STEP_PX);
  }
  if (key === 'Home') return STUDIO_SPLIT_SASH_MIN_PX;
  if (key === 'End') return STUDIO_SPLIT_SASH_MAX_PX;
  return null;
}

export function studioSplitValueText(px: number, isFa: boolean): string {
  return isFa ? `ارتفاع تایملاین ${px} پیکسل` : `Timeline height ${px} pixels`;
}
