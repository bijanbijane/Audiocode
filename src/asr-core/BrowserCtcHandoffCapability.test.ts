import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BROWSER_CTC_HANDOFF_POLICY,
  shouldAutoHandoffBrowserCtcEvidence,
} from './BrowserCtcHandoffCapability.ts';
import { rejectYsLogProbsAsCtcFrames } from '../hamta/AsrToHamtaEvidenceHandoff.ts';

test('AC-02-003 LIMIT: only single-window jobs may auto-handoff CTC', () => {
  assert.equal(BROWSER_CTC_HANDOFF_POLICY.multiWindowStitchSupported, false);
  assert.equal(shouldAutoHandoffBrowserCtcEvidence(1), true);
  assert.equal(shouldAutoHandoffBrowserCtcEvidence(2), false);
  assert.equal(shouldAutoHandoffBrowserCtcEvidence(12), false);
});

test('AC-02-003/004: Shahab/Sherpa ysLogProbs never become CTC frames', () => {
  assert.throws(
    () => rejectYsLogProbsAsCtcFrames({ ysLogProbs: [-0.1, -0.2], tokenCount: 2 }),
    (err: Error & { code?: string }) => err.code === 'YS_LOGPROBS_ARE_NOT_FRAME_EVIDENCE',
  );
});
