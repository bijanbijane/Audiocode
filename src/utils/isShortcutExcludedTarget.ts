/**
 * AC-04-001: targets that must not receive global Studio shortcuts
 * (Space play/pause, Arrow seek, etc.).
 */
export interface ShortcutTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => ShortcutTargetLike | null;
  matches?: (selector: string) => boolean;
}

const INTERACTIVE_SELECTOR = [
  'input',
  'textarea',
  'select',
  'option',
  'button',
  'a[href]',
  'summary',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[contenteditable="plaintext-only"]',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="combobox"]',
  '[role="searchbox"]',
  '[role="textbox"]',
  '[data-ignore-global-shortcuts]',
].join(',');

const INTERACTIVE_CONTAINER_SELECTOR = '[role="menu"], [role="listbox"], [role="dialog"]';

function tagIsExcluded(tag: string | undefined): boolean {
  if (!tag) return false;
  const upper = tag.toUpperCase();
  return (
    upper === 'INPUT' ||
    upper === 'TEXTAREA' ||
    upper === 'SELECT' ||
    upper === 'OPTION' ||
    upper === 'BUTTON' ||
    upper === 'SUMMARY'
  );
}

export function isShortcutExcludedTarget(target: ShortcutTargetLike | EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as ShortcutTargetLike;

  if (tagIsExcluded(el.tagName)) return true;

  const editable = el.isContentEditable === true || el.getAttribute?.('contenteditable');
  if (
    editable === true ||
    editable === '' ||
    editable === 'true' ||
    editable === 'plaintext-only'
  ) {
    return true;
  }

  if (el.tagName?.toUpperCase() === 'A' && el.getAttribute?.('href') != null) {
    return true;
  }

  if (typeof el.matches === 'function') {
    try {
      if (el.matches(INTERACTIVE_SELECTOR)) return true;
    } catch {
      /* ignore invalid selector engines in mocks */
    }
  }

  if (typeof el.closest === 'function') {
    try {
      if (el.closest('[data-ignore-global-shortcuts]')) return true;
      const inInteractiveContainer = el.closest(INTERACTIVE_CONTAINER_SELECTOR);
      if (inInteractiveContainer && typeof el.matches === 'function') {
        if (
          el.matches(
            'button, a[href], input, textarea, select, [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="button"], [tabindex]',
          )
        ) {
          return true;
        }
      }
      if (el.closest(INTERACTIVE_SELECTOR)) return true;
    } catch {
      /* ignore */
    }
  }

  const role = el.getAttribute?.('role');
  if (
    role &&
    [
      'button',
      'menuitem',
      'menuitemcheckbox',
      'menuitemradio',
      'tab',
      'option',
      'switch',
      'checkbox',
      'radio',
      'slider',
      'spinbutton',
      'combobox',
      'searchbox',
      'textbox',
    ].includes(role)
  ) {
    return true;
  }

  return false;
}

export function shouldIgnoreGlobalStudioShortcut(event: {
  defaultPrevented?: boolean;
  target?: ShortcutTargetLike | EventTarget | null;
}): boolean {
  if (event.defaultPrevented) return true;
  return isShortcutExcludedTarget(event.target ?? null);
}
