import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  evaluateCloudAsrCapability,
  shouldAdvertiseCloudReady,
} from './CloudAsrCapabilityHonesty.ts';
import { shouldRenderCloudModeToggle } from '../studio/layoutUtils.ts';

test('AC-02-015: cloudAsrConfigured=false never advertises READY/AVAILABLE', () => {
  const snap = evaluateCloudAsrCapability({
    cloudAsrConfigured: false,
    endpointUrl: null,
    adapterReportsReady: true,
  });
  assert.equal(snap.availability, 'UNAVAILABLE');
  assert.equal(shouldAdvertiseCloudReady(snap), false);
  assert.equal(shouldRenderCloudModeToggle(false), false);
});

test('AC-02-015: adapter without endpoint stays unavailable even if it claims ready', () => {
  const snap = evaluateCloudAsrCapability({
    cloudAsrConfigured: true,
    endpointUrl: '',
    adapterReportsReady: true,
  });
  assert.equal(snap.availability, 'UNAVAILABLE');
});
