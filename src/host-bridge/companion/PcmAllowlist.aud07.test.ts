import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('AC-07-006 Path A: .pcm removed from LocalCompanion allowlist', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/host-bridge/companion/LocalCompanionService.ts'),
    'utf8',
  );
  const block = src.slice(src.indexOf('ALLOWED_AUDIO_EXTENSIONS'), src.indexOf('ALLOWED_AUDIO_EXTENSIONS') + 400);
  assert.match(block, /ALLOWED_AUDIO_EXTENSIONS/);
  assert.doesNotMatch(block, /'\.pcm'/);
  assert.match(block, /AC-07-006 Path A/);
});
