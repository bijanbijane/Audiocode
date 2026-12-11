import test from 'node:test';
import assert from 'node:assert/strict';
import type { AudioAsset, PersianWordToken, Track } from '../../contracts/v1_2';
import { FLICKS_PER_SECOND } from '../../contracts/timebase.contract';
import { redactSelectedTokensInAudioAndTranscript } from '../persianAsrTranscriber';
import { projectTokensAfterCut } from '../timeline';
import { WordDeletionService } from './WordDeletionService';
import {
  assertSoftDeleteSurvivesWorkingPcmDsp,
  preserveImportSourceIdentityOnAsset,
  softDeleteDecisionsBoundToImportHash,
} from './SoftDeleteSourceIntegrity';

const FPS = FLICKS_PER_SECOND;

function token(
  id: string,
  trackId: string,
  startSec: number,
  endSec: number,
): PersianWordToken {
  return {
    id,
    trackId,
    speakerName: 'گوینده',
    originalText: id,
    normalizedText: id,
    displayText: id,
    range: {
      startFlicks: Math.round(startSec * FPS),
      endFlicks: Math.round(endSec * FPS),
    },
    confidence: 0.95,
    alignmentSource: 'ForcedAlignment',
  };
}

function makeAsset(hash = 'sha256:import-original'): AudioAsset {
  return {
    id: 'asset-1',
    name: 'demo.wav',
    contentHash: hash,
    partialFingerprint: `${hash}:partial`,
    contentVersion: 1,
    fileSizeBytes: 1024,
    container: 'wav',
    codec: 'pcm_f32le',
    nativeSampleRate: 10,
    channelLayout: 'mono',
    exactSampleCount: 60,
    durationFlicks: Math.round(6 * FPS),
    importTimestamp: 1,
    validationStatus: 'verified',
    seekTable: [],
    peakPyramid: {
      assetId: 'asset-1',
      sampleRate: 10,
      totalSamples: 60,
      levels: [],
    },
    acousticProfile: {
      assetId: 'asset-1',
      noiseFloorDbfs: -60,
      roomToneRms: 0.01,
      roomToneSample: new Float32Array(1024),
      sampleRate: 10,
    },
  };
}

function makeTrack(): Track {
  return {
    id: 't1',
    name: 'Track 1',
    speakerLabel: 'گوینده',
    syncGroupId: null,
    muted: false,
    solo: false,
    gainDb: 0,
    pan: 0,
    clips: [
      {
        id: 'c1',
        assetId: 'asset-1',
        trackId: 't1',
        kind: 'speech',
        timelineRange: { startFlicks: 0, endFlicks: Math.round(6 * FPS) },
        sourceStartFlicks: 0,
        fadeInMs: 0,
        fadeOutMs: 0,
        gainDb: 0,
        muted: false,
      },
    ],
  };
}

test('preserveImportSourceIdentityOnAsset keeps hash identity while allowing peak pyramid updates', () => {
  const before = makeAsset();
  const after = preserveImportSourceIdentityOnAsset(before, {
    peakPyramid: {
      assetId: 'asset-1',
      sampleRate: 10,
      totalSamples: 60,
      levels: [
        {
          samplesPerBin: 1,
          min: new Float32Array([0]),
          max: new Float32Array([1]),
          rms: new Float32Array([0.5]),
        },
      ],
    },
    contentHash: 'sha256:should-not-stick',
    partialFingerprint: 'tampered',
    contentVersion: 99,
    id: 'other-id',
  });
  assert.equal(after.contentHash, before.contentHash);
  assert.equal(after.partialFingerprint, before.partialFingerprint);
  assert.equal(after.contentVersion, before.contentVersion);
  assert.equal(after.id, before.id);
  assert.equal(after.peakPyramid.levels.length, 1);
});

test('soft-delete survives working-PCM DSP when import hash is preserved', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 2, 2.4)];
  const service = new WordDeletionService({
    projectId: 'p1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:import-original',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const before = makeAsset();
  const after = preserveImportSourceIdentityOnAsset(before, {
    peakPyramid: before.peakPyramid,
  });
  const check = assertSoftDeleteSurvivesWorkingPcmDsp({
    beforeAsset: before,
    afterAsset: after,
    decisions: service.getDecisions(),
  });
  assert.equal(check.ok, true);
  assert.equal(
    softDeleteDecisionsBoundToImportHash({
      decisions: service.getDecisions(),
      importContentHash: after.contentHash,
    }),
    true,
  );
  assert.doesNotThrow(() => service.buildProjection(tokens));
});

test('rebinding contentHash after DSP breaks soft-delete integrity check', () => {
  const tokens = [token('w1', 't1', 1, 1.5)];
  const service = new WordDeletionService({
    projectId: 'p1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:import-original',
    transcriptRevision: 'tr-1',
    timelineRevision: 1,
  });
  assert.equal(service.deleteTokens({ tokens, tokenIds: ['w1'] }).ok, true);
  const before = makeAsset();
  const after = {
    ...before,
    contentHash: 'sha256:rehashed-working-pcm',
  };
  const check = assertSoftDeleteSurvivesWorkingPcmDsp({
    beforeAsset: before,
    afterAsset: after,
    decisions: service.getDecisions(),
  });
  assert.equal(check.ok, false);
  if (!check.ok) {
    assert.equal(check.reason, 'CONTENT_HASH_REBOUND');
  }
});

test('redact masks sourceRange after ripple cut, not shifted timeline range', () => {
  const tokens = [token('w1', 't1', 1, 1.5), token('w2', 't1', 3, 3.5)];
  const projected = projectTokensAfterCut(
    tokens,
    [makeTrack()],
    't1',
    {
      startFlicks: Math.round(1.8 * FPS),
      endFlicks: Math.round(2.8 * FPS),
    },
    'sync-locked-ripple-cut',
    'track',
  );
  const w2 = projected.find((t) => t.id === 'w2')!;
  assert.ok(w2.sourceRange);

  const sampleRate = 10;
  const pcm = new Float32Array(60);
  for (let i = 0; i < pcm.length; i++) pcm[i] = 0.5;

  const res = redactSelectedTokensInAudioAndTranscript({
    pcm,
    roomToneSample: new Float32Array(1024),
    sampleRate,
    tokens: projected,
    selectedTokenIds: ['w2'],
    mode: 'ROOM_TONE_SILENT_MASK',
  });

  // Source window 3.0s..3.5s → interior samples change; timeline 2.0s..2.5s (20..25) stays.
  // Edge samples may keep original energy due to the redactor's cosine fade.
  assert.ok(Math.abs(res.redactedPcm[22]! - 0.5) < 1e-5);
  assert.ok(Math.abs(res.redactedPcm[32]!) < 1e-3);
  assert.equal(res.redactedCount, 1);
});

test('App DSP handlers preserve import identity helper usage', async () => {
  const { readFile } = await import('node:fs/promises');
  const appSrc = await readFile(new URL('../../App.tsx', import.meta.url), 'utf8');
  assert.equal(appSrc.includes('preserveImportSourceIdentityOnAsset'), true);
  const redactBody = appSrc.slice(
    appSrc.indexOf('const handleRedactSelectedWords'),
    appSrc.indexOf('const handleApplySpectralWienerDenoise'),
  );
  assert.equal(redactBody.includes('preserveImportSourceIdentityOnAsset'), true);
  const denoiseBody = appSrc.slice(
    appSrc.indexOf('const handleApplySpectralWienerDenoise'),
    appSrc.indexOf('const prosodyAndChaptersReport'),
  );
  assert.equal(denoiseBody.includes('preserveImportSourceIdentityOnAsset'), true);
});
