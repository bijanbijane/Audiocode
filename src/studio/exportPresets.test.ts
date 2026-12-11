import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_EXPORT_PRESET_ID,
  EXPORT_PRESETS,
  getExportPreset,
} from './exportPresets';

test('R2: default export preset is broadcast WAV 16-bit', () => {
  assert.equal(DEFAULT_EXPORT_PRESET_ID, 'broadcast_wav16');
  const preset = getExportPreset(DEFAULT_EXPORT_PRESET_ID);
  assert.equal(preset.encoding, 'pcm16');
  assert.equal(preset.container, 'wav');
});

test('R2: export preset catalog covers mastering and archive paths', () => {
  assert.ok(EXPORT_PRESETS.length >= 3);
  assert.ok(EXPORT_PRESETS.some((p) => p.id === 'master_wav24'));
  assert.ok(EXPORT_PRESETS.some((p) => p.id === 'archive_float32'));
});
