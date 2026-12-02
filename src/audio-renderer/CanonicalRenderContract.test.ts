import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCanonicalRenderContract } from './CanonicalRenderContract';
import type { ChunkedPcmSource } from './ChunkedPcmSource';
import type { EditDecisionListSnapshot } from '../ai-engine/edit-decision/EditDecisionTypes';
import type { WordDeletionSnapshot } from '../engine/word-deletion/WordDeletionSnapshot';
import { createWordDeletionSnapshot } from '../engine/word-deletion/WordDeletionSnapshot';

function makeSource(): ChunkedPcmSource {
  const pcm = new Float32Array(48_000);
  return {
    sourceAudioId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    sampleRate: 48_000,
    channelCount: 1,
    totalSamples: 48_000,
    readPlanarRange: async (startSample: number, length: number) =>
      [pcm.subarray(startSample, startSample + length)],
  };
}

function makeEdl(): EditDecisionListSnapshot {
  return {
    edlId: 'edl-1',
    edlSchemaVersion: '1.0.0',
    edlVersion: 3,
    projectId: 'project-1',
    sourceAudioId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    transcriptVersion: 'tr-1',
    timebaseFlicksPerSecond: 705_600_000,
    sampleRate: 48_000,
    channelLayout: 'mono',
    totalSourceSamples: 48_000,
    eventSourceVersions: {
      eventDetectorVersion: 'test',
      decisionEngineVersion: 'test',
      lexiconVersion: 'test',
      thresholdConfigVersion: 'test',
      modelVersions: {},
    },
    proposals: [],
    conflicts: [],
    validation: {
      isValid: true,
      status: 'VALID',
      errorCount: 0,
      warningCount: 0,
      failures: [],
    },
    decisionHistory: [],
    createdAtMs: 100,
    modifiedAtMs: 100,
    cancelled: false,
    processedEventCount: 0,
    totalInputEventCount: 0,
    persistenceStatus: 'IN_MEMORY_ONLY',
    persistenceNote: 'test',
  };
}

function makeSnapshot(overrides?: Partial<WordDeletionSnapshot>): WordDeletionSnapshot {
  const projection = {
    projectionRevision: 3,
    transcriptRevision: 'tr-1',
    timelineRevision: 3,
    segments: [] as const,
    deletedTokenIds: [] as const,
    projectionHash: 'projection',
  };
  const base = createWordDeletionSnapshot({
    projectId: 'project-1',
    sourceAssetId: 'asset-1',
    sourceAudioHash: 'sha256:asset',
    transcriptRevision: 'tr-1',
    timelineRevision: 3,
    deletionDecisionRevision: 3,
    restorationHistoryRevision: 0,
    decisions: [],
    projection,
    qualityAssessments: [],
    qualityAssessmentRevision: 0,
    createdAtMs: 100,
  });
  return { ...base, ...overrides };
}

test('canonical render contract rejects wrong source identity', () => {
  const result = buildCanonicalRenderContract({
    projectId: 'project-1',
    source: makeSource(),
    edl: makeEdl(),
    snapshot: makeSnapshot({ sourceAssetId: 'asset-2' }),
    committedEditRevision: 3,
    acousticQualityRevision: 1,
    config: { encoding: 'pcm16', container: 'wav' },
  });
  assert.equal(result.ok, false);
  if (result.ok) throw new Error('expected failure');
  assert.equal(result.error, 'INVALID_SOURCE');
});

test('canonical render contract rejects stale snapshot revisions', () => {
  const result = buildCanonicalRenderContract({
    projectId: 'project-1',
    source: makeSource(),
    edl: makeEdl(),
    snapshot: makeSnapshot(),
    committedEditRevision: 3,
    acousticQualityRevision: 1,
    config: { encoding: 'pcm16', container: 'wav' },
    activeRevision: 2,
  });
  assert.equal(result.ok, false);
  if (result.ok) throw new Error('expected failure');
  assert.equal(result.error, 'STALE_REVISION');
});

test('canonical render contract produces deterministic cache identity', () => {
  const params = {
    projectId: 'project-1',
    source: makeSource(),
    edl: makeEdl(),
    snapshot: makeSnapshot(),
    committedEditRevision: 3,
    acousticQualityRevision: 1,
    config: { encoding: 'pcm16' as const, container: 'wav' as const },
  };
  const first = buildCanonicalRenderContract(params);
  const second = buildCanonicalRenderContract(params);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (!first.ok || !second.ok) throw new Error('expected success');
  assert.equal(first.contract.cacheKey, second.contract.cacheKey);
});

test('malformed snapshot digest is rejected', () => {
  const result = buildCanonicalRenderContract({
    projectId: 'project-1',
    source: makeSource(),
    edl: makeEdl(),
    snapshot: makeSnapshot({ integrityDigest: 'not-a-digest' }),
    committedEditRevision: 3,
    acousticQualityRevision: 1,
    config: { encoding: 'pcm16', container: 'wav' },
  });
  assert.equal(result.ok, false);
  if (result.ok) throw new Error('expected failure');
  assert.equal(result.error, 'INVALID_SNAPSHOT');
});
