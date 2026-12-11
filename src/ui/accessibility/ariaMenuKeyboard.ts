/**
 * AC-04-004: shared ARIA menu keyboard pattern (Arrow/Home/End/Escape + focus return).
 */

export function queryMenuItems(menu: ParentNode): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'));
}

export function handleAriaMenuKeyDown(params: {
  event: { key: string; preventDefault: () => void; stopPropagation?: () => void };
  menu: ParentNode;
  onClose: () => void;
  returnFocus?: (() => void) | null;
}): boolean {
  const { event, menu, onClose, returnFocus } = params;
  const items = queryMenuItems(menu);
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation?.();
    onClose();
    returnFocus?.();
    return true;
  }
  if (!items.length) return false;

  const active = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
  const idx = active ? items.indexOf(active) : -1;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    const next = items[(idx + 1 + items.length) % items.length] ?? items[0];
    next.focus();
    return true;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    const next = items[(idx - 1 + items.length) % items.length] ?? items[items.length - 1];
    next.focus();
    return true;
  }
  if (event.key === 'Home') {
    event.preventDefault();
    items[0]?.focus();
    return true;
  }
  if (event.key === 'End') {
    event.preventDefault();
    items[items.length - 1]?.focus();
    return true;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    if (active && items.includes(active)) {
      event.preventDefault();
      active.click();
      return true;
    }
  }
  return false;
}

export function focusFirstMenuItem(menu: ParentNode): void {
  queryMenuItems(menu)[0]?.focus();
}
