import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAriaMenuKeyDown, queryMenuItems } from './ariaMenuKeyboard';

test('AC-04-004: Escape closes menu and returns focus', () => {
  const items: HTMLElement[] = [];
  const menu = {
    querySelectorAll: () => items,
  } as unknown as ParentNode;
  let closed = false;
  let returned = false;
  const handled = handleAriaMenuKeyDown({
    event: { key: 'Escape', preventDefault() {} },
    menu,
    onClose: () => {
      closed = true;
    },
    returnFocus: () => {
      returned = true;
    },
  });
  assert.equal(handled, true);
  assert.equal(closed, true);
  assert.equal(returned, true);
});

test('AC-04-004: ArrowDown cycles focus across menuitems', () => {
  const focusLog: string[] = [];
  const makeItem = (id: string) =>
    ({
      id,
      focus() {
        focusLog.push(id);
        (globalThis as { __active?: HTMLElement }).__active = this as unknown as HTMLElement;
      },
      click() {},
    }) as unknown as HTMLElement;

  const a = makeItem('a');
  const b = makeItem('b');
  const c = makeItem('c');
  const items = [a, b, c];
  const menu = {
    querySelectorAll: () => items,
  } as unknown as ParentNode;

  const originalDoc = globalThis.document;
  (globalThis as { document?: { activeElement: HTMLElement | null } }).document = {
    activeElement: a,
  };

  try {
    assert.equal(queryMenuItems(menu).length, 3);
    handleAriaMenuKeyDown({
      event: { key: 'ArrowDown', preventDefault() {} },
      menu,
      onClose: () => {},
    });
    assert.deepEqual(focusLog, ['b']);
    (globalThis as { document: { activeElement: HTMLElement | null } }).document.activeElement = b;
    handleAriaMenuKeyDown({
      event: { key: 'ArrowDown', preventDefault() {} },
      menu,
      onClose: () => {},
    });
    assert.deepEqual(focusLog, ['b', 'c']);
    (globalThis as { document: { activeElement: HTMLElement | null } }).document.activeElement = c;
    handleAriaMenuKeyDown({
      event: { key: 'Home', preventDefault() {} },
      menu,
      onClose: () => {},
    });
    assert.deepEqual(focusLog, ['b', 'c', 'a']);
  } finally {
    if (originalDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document: unknown }).document = originalDoc;
    }
  }
});
