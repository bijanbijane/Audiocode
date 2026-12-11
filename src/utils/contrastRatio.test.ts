import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { contrastRatio } from './contrastRatio';

const cssPath = join(dirname(fileURLToPath(import.meta.url)), '../index.css');

function lightThemeFaintToken(css: string): string {
  const match = css.match(
    /:root\s*\{[\s\S]*?--avp-text-faint:\s*(#[0-9A-Fa-f]{6})/,
  );
  assert.ok(match, 'light theme --avp-text-faint token missing');
  return match![1];
}

test('AC-04-008: light --avp-text-faint meets AA 4.5:1 on white and #F5F6F8', () => {
  const css = readFileSync(cssPath, 'utf8');
  const faint = lightThemeFaintToken(css);
  const onWhite = contrastRatio(faint, '#FFFFFF');
  const onBg = contrastRatio(faint, '#F5F6F8');
  assert.ok(
    onWhite >= 4.5,
    `expected ${faint} on #FFFFFF >= 4.5, got ${onWhite.toFixed(3)}`,
  );
  assert.ok(
    onBg >= 4.5,
    `expected ${faint} on #F5F6F8 >= 4.5, got ${onBg.toFixed(3)}`,
  );
  // High Contrast must not be the only path — light default already passes.
  assert.notEqual(faint.toLowerCase(), '#6d7986');
});
