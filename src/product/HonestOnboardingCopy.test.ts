import test from 'node:test';
import assert from 'node:assert/strict';
import { SHAHAB_FA_LITE_MANIFEST } from '../asr-core/ShahabModelManifest';
import {
  assertHonestOnboardingCopy,
  buildHubTranscribeStepDesc,
  buildHubWelcomeBody,
} from './HonestOnboardingCopy';

test('AC-04-009: hub copy stays conditional when supportsWordTimestamps=false', () => {
  assert.equal(SHAHAB_FA_LITE_MANIFEST.supportsWordTimestamps, false);
  const fa = buildHubWelcomeBody(true);
  const en = buildHubWelcomeBody(false);
  const stepFa = buildHubTranscribeStepDesc(true);
  const stepEn = buildHubTranscribeStepDesc(false);
  assert.doesNotThrow(() => assertHonestOnboardingCopy(fa));
  assert.doesNotThrow(() => assertHonestOnboardingCopy(en));
  assert.doesNotThrow(() => assertHonestOnboardingCopy(stepFa));
  assert.doesNotThrow(() => assertHonestOnboardingCopy(stepEn));
  assert.match(fa, /بازنگری|بازبینی|تأیید/);
  assert.match(en, /review|approval/i);
  assert.match(stepFa, /بخشی|مشروط/);
  assert.match(stepEn, /segment|conditional/i);
});
