import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEngineIiiCleanedPreview,
  collectApprovedTextDeletionTokenIds,
  confidenceBucketLabel,
  isEngineIiiTextDeletionOperation,
} from './EngineIiiTranscriptApply';
import type { EditProposal } from './EditDecisionTypes';

function stubProposal(
  overrides: Partial<EditProposal> &
    Pick<EditProposal, 'proposalId' | 'operation' | 'status' | 'relatedTokenIds'>,
): EditProposal {
  return {
    proposalVersion: 1,
    projectId: 'p1',
    trackId: 't1',
    sourceAudioId: 'a1',
    sourceAudioHash: 'h1',
    transcriptVersion: 'tv1',
    speechEventSourceIds: [],
    eventDetectorVersion: '1',
    modelVersions: {},
    lexiconVersion: '1',
    timebaseFlicksPerSecond: 705_600_000,
    sampleRate: 16000,
    originalRange: null,
    proposedRange: null,
    eventCategory: 'FILLER',
    eventSubtype: 'VOCAL_FILLED_PAUSE',
    candidateEligibility: 'SAFE_EDIT_CANDIDATE',
    evidenceReferences: [],
    confidenceClassification: 'HIGH_HEURISTIC',
    eventConfidenceScore: 0.9,
    scoreCalibrationStatus: 'UNCALIBRATED_HEURISTIC',
    calibratedProbability: null,
    boundary: {
      valid: true,
      originalInterval: null,
      proposedInterval: null,
      measurementBasis: 'ESTIMATED_ASR_TOKEN',
      boundaryConfidence: 'MEDIUM',
      boundaryConfidenceScore: 0.5,
      boundaryScoreCalibrationStatus: 'UNCALIBRATED_HEURISTIC',
      refinementMethod: 'none',
      leftSafetyMarginSamples: 0,
      rightSafetyMarginSamples: 0,
      phonemeBoundariesAvailable: false,
      appliedEvidence: [],
      warnings: [],
    },
    risk: {
      overallLevel: 'LOW',
      dimensions: [],
      heuristicRankingScore: 0.8,
      scoreCalibrationStatus: 'UNCALIBRATED_HEURISTIC',
      automaticApprovalEligible: false,
      approvalPermitted: true,
      mandatoryHumanReview: true,
      blockingReasons: [],
    },
    requiresHumanReview: true,
    protectedEvent: false,
    createdAtMs: 1,
    validationStatus: 'VALID',
    validationIssues: [],
    provenance: {
      projectId: 'p1',
      sourceAudioId: 'a1',
      sourceAudioHash: 'h1',
      transcriptVersion: 'tv1',
      speechEventSourceIds: [],
      eventDetectorVersion: '1',
      decisionEngineVersion: '1',
      modelVersions: {},
      lexiconVersion: '1',
      thresholdConfigVersion: '1',
    },
    explanationFa: 'test',
    conflictIds: [],
    relatedText: 'امم',
    ...overrides,
  } as EditProposal;
}

test('text deletion ops are distinguished from silence', () => {
  assert.equal(isEngineIiiTextDeletionOperation('REMOVE_FILLER'), true);
  assert.equal(isEngineIiiTextDeletionOperation('REMOVE_ACCIDENTAL_REPETITION'), true);
  assert.equal(isEngineIiiTextDeletionOperation('SHORTEN_SILENCE'), false);
  assert.equal(isEngineIiiTextDeletionOperation('REMOVE_SILENCE'), false);
});

test('collectApprovedTextDeletionTokenIds only returns APPROVED text ops', () => {
  const proposals = [
    stubProposal({
      proposalId: 'p-filler',
      operation: 'REMOVE_FILLER',
      status: 'APPROVED',
      relatedTokenIds: ['w1', 'w2'],
    }),
    stubProposal({
      proposalId: 'p-pending',
      operation: 'REMOVE_FILLER',
      status: 'PROPOSED',
      relatedTokenIds: ['w9'],
    }),
    stubProposal({
      proposalId: 'p-silence',
      operation: 'SHORTEN_SILENCE',
      status: 'APPROVED',
      relatedTokenIds: [],
      eventCategory: 'SILENCE',
      eventSubtype: 'LONG_UNNECESSARY_SILENCE',
    }),
  ];

  const plan = collectApprovedTextDeletionTokenIds(proposals);
  assert.deepEqual([...plan.tokenIds], ['w1', 'w2']);
  assert.deepEqual([...plan.proposalIds], ['p-filler']);
  assert.equal(plan.skippedSilenceOrNonText, 1);
});

test('cleaned preview removes related tokens while preserving neighbors', () => {
  const preview = buildEngineIiiCleanedPreview({
    tokens: [
      { id: 'a', displayText: 'من' },
      { id: 'b', displayText: 'امم' },
      { id: 'c', displayText: 'فکر' },
      { id: 'd', displayText: 'می‌کنم' },
    ],
    relatedTokenIds: ['b'],
  });
  assert.match(preview.original, /امم/);
  assert.equal(preview.cleaned.includes('امم'), false);
  assert.match(preview.cleaned, /من/);
  assert.match(preview.cleaned, /فکر/);
});

test('confidence labels map to HIGH/MEDIUM/LOW buckets', () => {
  assert.match(confidenceBucketLabel('HIGH_HEURISTIC', false), /HIGH/);
  assert.match(confidenceBucketLabel('MEDIUM_HEURISTIC', false), /MEDIUM/);
  assert.match(confidenceBucketLabel('LOW_HEURISTIC', false), /LOW/);
  assert.match(confidenceBucketLabel('CALIBRATED_HIGH', true), /بالا/);
});
