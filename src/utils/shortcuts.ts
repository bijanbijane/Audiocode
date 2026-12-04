export function matchesShortcutBinding(e: KeyboardEvent, binding: string): boolean {
  if (!binding) return false;
  const parts = binding
    .split('+')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) return false;

  const keyPart = parts[parts.length - 1];
  const needsCtrlOrMeta = parts.includes('ctrl') || parts.includes('cmd') || parts.includes('mod');
  const needsShift = parts.includes('shift');
  const needsAlt = parts.includes('alt');

  const hasCtrlOrMeta = e.ctrlKey || e.metaKey;
  if (needsCtrlOrMeta !== hasCtrlOrMeta) return false;
  if (needsShift !== e.shiftKey) return false;
  if (needsAlt !== e.altKey) return false;

  const eventKey = e.key === ' ' ? 'space' : e.key.toLowerCase();
  const eventCode = e.code.toLowerCase();
  return eventKey === keyPart || eventCode === keyPart || eventCode === `key${keyPart}`;
}
