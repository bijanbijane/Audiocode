/**
 * AUDIT-008 — Desktop/Mobile experimental shells must remain archived:
 * they are not imported from the production SPA entry (`main.tsx`) or `App.tsx`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');

const ARCHIVED_IMPORT_PATTERNS = [
  /DesktopAudioStudioApp/,
  /MobileCompanionWorkspace/,
  /ui\/desktop\/DesktopAudioStudioApp/,
  /ui\/mobile\/MobileCompanionWorkspace/,
  /useV12DesktopShell/,
];

function assertNoArchivedImports(relativePath: string): void {
  const source = readFileSync(join(root, relativePath), 'utf8');
  for (const pattern of ARCHIVED_IMPORT_PATTERNS) {
    assert.equal(
      pattern.test(source),
      false,
      `${relativePath} must not reference archived shell matching ${pattern}`,
    );
  }
}

test('AUDIT-008: main.tsx does not mount Desktop/Mobile archive shells', () => {
  assertNoArchivedImports('main.tsx');
});

test('AUDIT-008: App.tsx does not import Desktop/Mobile archive shells', () => {
  assertNoArchivedImports('App.tsx');
});

test('AUDIT-008: archived shells keep ARCHIVE marker headers', () => {
  const desktop = readFileSync(
    join(root, 'ui/desktop/DesktopAudioStudioApp.tsx'),
    'utf8',
  );
  const mobile = readFileSync(
    join(root, 'ui/mobile/MobileCompanionWorkspace.tsx'),
    'utf8',
  );
  assert.match(desktop, /ARCHIVE \(AUDIT-008/);
  assert.match(mobile, /ARCHIVE \(AUDIT-008/);
});
