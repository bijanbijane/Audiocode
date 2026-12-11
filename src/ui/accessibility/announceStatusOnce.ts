/**
 * AC-04-007: announce async status/error only on transition into a new message.
 */
export function shouldAnnounceStatusOnce(
  previousMessage: string | null | undefined,
  nextMessage: string | null | undefined,
): boolean {
  const prev = previousMessage?.trim() || '';
  const next = nextMessage?.trim() || '';
  if (!next) return false;
  return prev !== next;
}
