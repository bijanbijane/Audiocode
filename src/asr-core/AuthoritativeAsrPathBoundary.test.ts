import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ASR_PATH_OWNER_REGISTRY,
  classifyAuthoritativeAsrPath,
  isStudioAuthoritativeAsrOwner,
  resolveStudioAsrLogicalOrigin,
} from './AuthoritativeAsrPathBoundary.ts';

test('AC-02-001: FastConformer browser path may auto-handoff frame evidence', () => {
  const c = classifyAuthoritativeAsrPath({
    architecture: 'FASTCONFORMER_CTC',
    runtimeTarget: 'BROWSER_ONNX_WASM',
  });
  assert.equal(c.evidenceCapability, 'FRAME_LOGPROBS');
  assert.equal(c.mayAutoHandoffToHamta, true);
});

test('AC-02-001: Native Sherpa / Shahab paths are token-scalars only (fail closed)', () => {
  const native = classifyAuthoritativeAsrPath({
    runtimeTarget: 'NATIVE_COMPANION_CPU',
    modelId: 'sherpa-onnx-zipformer',
  });
  assert.equal(native.evidenceCapability, 'TOKEN_SCALARS_ONLY');
  assert.equal(native.mayAutoHandoffToHamta, false);

  const shahab = classifyAuthoritativeAsrPath({
    modelId: 'shahab-fa-lite',
    runtimeTarget: 'SHAHAB_LOCAL',
  });
  assert.equal(shahab.mayAutoHandoffToHamta, false);
});

test('AC-02-001: Whisper never fabricates CTC frames', () => {
  const c = classifyAuthoritativeAsrPath({ architecture: 'WHISPER_SEQ2SEQ' });
  assert.equal(c.evidenceCapability, 'NONE');
  assert.equal(c.mayAutoHandoffToHamta, false);
});

test('AC-02-001: Studio owner is UnifiedLocalAsrWorkflow; parallel paths are non-authoritative', () => {
  assert.equal(isStudioAuthoritativeAsrOwner('STUDIO_UI'), true);
  assert.equal(isStudioAuthoritativeAsrOwner('SHAHAB_HTTP'), false);
  assert.equal(isStudioAuthoritativeAsrOwner('PLATFORM_DATA_PLANE'), false);
  assert.match(ASR_PATH_OWNER_REGISTRY.STUDIO_UI.ownerModule, /UnifiedLocalAsrWorkflowService/);
  assert.equal(
    resolveStudioAsrLogicalOrigin({ runtimeTarget: 'BROWSER_WASM_CPU' }),
    'BROWSER_LOCAL_ASR',
  );
  assert.equal(
    resolveStudioAsrLogicalOrigin({ runtimeTarget: 'NATIVE_COMPANION_CPU' }),
    'NATIVE_LOCAL_ASR',
  );
  assert.equal(resolveStudioAsrLogicalOrigin({ preferenceHint: 'SHAHAB' }), 'SHAHAB_ASR');
});
