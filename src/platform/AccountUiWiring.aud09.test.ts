import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('AC-09-010: App + shell wire PlatformApiClient/session; projects stay local', () => {
  const app = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  const main = fs.readFileSync(path.join(process.cwd(), 'src/main.tsx'), 'utf8');
  const shell = fs.readFileSync(path.join(process.cwd(), 'src/platform/PlatformAuthShell.tsx'), 'utf8');
  const ctx = fs.readFileSync(path.join(process.cwd(), 'src/platform/PlatformAccountContext.tsx'), 'utf8');

  assert.match(main, /PlatformAuthShell/);
  assert.match(shell, /PlatformAccountProvider|PlatformAccountContext/);
  assert.match(ctx, /new PlatformApiClient/);
  assert.match(app, /PlatformApiClient/);
  assert.match(app, /PlatformSessionStore/);
  assert.match(app, /assertNoUserContentEgress|assertOwnerMayClaim|readUsageOptOut/);

  // No cloud project sync helpers
  assert.doesNotMatch(app, /syncProjectToCloud|uploadProjectToD1|putAudioToR2/);
});
