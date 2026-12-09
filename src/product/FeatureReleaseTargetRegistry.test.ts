import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isLabSurfaceVisible,
  PRODUCT_FEATURE_REGISTRY,
  visibleEditorTabs,
} from './FeatureReleaseTargetRegistry.ts';

test('AC-03-007/008: v1 editor hides lab tabs until opt-in', () => {
  assert.deepEqual(visibleEditorTabs(false), ['studio']);
  assert.ok(visibleEditorTabs(true).includes('hamta-benchmark'));
  assert.equal(isLabSurfaceVisible('lab.hamta_benchmark', false), false);
  assert.equal(isLabSurfaceVisible('lab.security_sandbox', false), false);
  assert.equal(isLabSurfaceVisible('lab.hamta_benchmark', true), true);
  assert.equal(isLabSurfaceVisible('cloud.asr', true), false);
  assert.ok(PRODUCT_FEATURE_REGISTRY.some((f) => f.featureId === 'studio.timeline' && f.releaseTarget === 'v1_audition'));
});
