import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DIARIZATION_QUALITY_CLAIM,
  mayPublishGeneralDiarizationQuality,
} from './DiarizationQualityClaim.ts';

test('AC-03-014: fixture diarization metrics are not general quality claims', () => {
  assert.equal(DIARIZATION_QUALITY_CLAIM.evidenceClass, 'CONTROLLED_FIXTURE_ONLY');
  assert.equal(DIARIZATION_QUALITY_CLAIM.generalizesToNaturalSpeech, false);
  assert.equal(mayPublishGeneralDiarizationQuality('CONTROLLED_FIXTURE_ONLY'), false);
  assert.equal(mayPublishGeneralDiarizationQuality('NATURAL_SPEECH_CORPUS_APPROVED'), true);
});
