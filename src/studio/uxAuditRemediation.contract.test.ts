/**
 * Contract guards for UX-audit remediation (source-level acceptance).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { enginePhasesForWorkflowStage } from './enginePhaseUnderStage.ts';
import { labelsForStudioNextStepPhase } from './studioNextStepProgression.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

test('UX-001: engine phases nest under transcribe/review only', () => {
  assert.deepEqual(enginePhasesForWorkflowStage('transcribe'), ['SHAHAB_ASR']);
  assert.ok(enginePhasesForWorkflowStage('review').includes('HAMTA_ALIGN'));
  assert.equal(enginePhasesForWorkflowStage('export').length, 0);
});

test('UX-004: HAMTA helpers refuse absolute word-level promises without CTC', () => {
  const labels = labelsForStudioNextStepPhase('HAMTA_ALIGN');
  assert.match(labels.helperEn, /CTC|segment/i);
  assert.doesNotMatch(labels.helperEn, /^Transcript is ready; next step is word-level alignment with HAMTA\.?$/i);
});

test('UX-002/003: RuntimeIdentityChrome mounts ShahabLiveStatusWidget', () => {
  const src = read('src/studio/components/RuntimeIdentityChrome.tsx');
  assert.match(src, /ShahabLiveStatusWidget/);
  assert.match(src, /asr-runtime-label/);
  assert.match(src, /Browser ONNX\/WASM/);
});

test('UX-006: export encoding controls live under Advanced toggle', () => {
  const src = read('src/components/RenderExportModal.tsx');
  const advancedIdx = src.indexOf('btn-export-advanced-toggle');
  const encodingIdx = src.indexOf('select-export-format');
  assert.ok(advancedIdx > 0 && encodingIdx > advancedIdx);
  assert.match(src, /export-preset-picker/);
});

test('UX-007/012: speech timeline legend + collapsed secondary tools', () => {
  const src = read('src/components/WaveformCanvas.tsx');
  assert.match(src, /waveform-alignment-legend/);
  assert.match(src, /Speech timeline|خط زمان گفتار/);
  assert.match(src, /showSecondaryTools/);
  assert.doesNotMatch(src, /0\.0 dB/);
});

test('UX-009/DS: lab button variant and chrome budget docs exist', () => {
  assert.match(read('src/index.css'), /\.avp-btn-lab\s*\{/);
  assert.match(read('src/index.css'), /\.avp-btn-runtime\s*\{/);
  assert.ok(fs.existsSync(path.join(root, 'src/design-system/CHROME_LAYERS.md')));
});

test('UX-005: inspector defaults to suggestions; selection advanced disclosure', () => {
  assert.match(
    read('src/components/UnifiedEditorialInspector.tsx'),
    /useState<EditorialInspectorFocus>\('suggestions'\)/,
  );
  assert.match(read('src/components/UnifiedSelectionActionBar.tsx'), /btn-toggle-selection-advanced/);
});

test('UX-018/ACCT: EN-only matrix badge + shahab-local boundary copy', () => {
  assert.match(read('src/components/SettingsCenterModal.tsx'), /capability-matrix-en-only-badge/);
  assert.match(read('src/panels/PanelAppRoot.tsx'), /not the Studio engine console|نه کنسول استودیو/);
});
