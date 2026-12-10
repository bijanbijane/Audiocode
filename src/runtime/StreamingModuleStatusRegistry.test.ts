import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertNoUnconnectedModuleClaimedProduction,
  listUnconnectedOrExperimentalModules,
  STREAMING_MODULE_STATUS_REGISTRY,
} from './StreamingModuleStatusRegistry.ts';

test('AC-02-009: streaming registry quarantines non-production modules', () => {
  assertNoUnconnectedModuleClaimedProduction();
  const nonDefault = listUnconnectedOrExperimentalModules();
  assert.ok(nonDefault.some((m) => m.moduleId === 'streaming-live-persian-asr'));
  assert.ok(
    STREAMING_MODULE_STATUS_REGISTRY.every(
      (m) => !(m.maturity === 'unconnected' && m.studioDefault),
    ),
  );
});
