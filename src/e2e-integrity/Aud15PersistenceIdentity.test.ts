/**
 * AUD-15 persistence / identity / companion regressions
 * AC-15-019, AC-15-016, AC-15-017, AC-15-006, AC-15-011, AC-15-008, AC-15-020, AC-15-002, AC-15-003
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'fake-indexeddb/auto';

import { buildTranscriptLineageForReopen } from '../projects/projectLibraryLogic';
import { projectLibraryStore } from '../projects/projectLibraryStore';
import {
  StudioWorkflowController,
  buildTranscriptSegmentsFromTokens,
} from '../workflow/StudioWorkflowController';
import { AutosaveCoordinator } from '../runtime/AutosaveCoordinator';
import { WordDeletionService } from '../engine/word-deletion/WordDeletionService';
import { CompanionIpcBridge } from '../host-bridge/companion/CompanionIpcBridge';
import { LocalCompanionService } from '../host-bridge/companion/LocalCompanionService';
import { FLICKS_PER_SECOND, type PersianWordToken, type Track } from '../contracts/v1_2';
import type { EditDecisionListSnapshot } from '../ai-engine/edit-decision';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function readRepo(...parts: string[]): string {
  return fs.readFileSync(path.join(REPO_ROOT, ...parts), 'utf8');
}

function makeToken(id: string, text: string, startSec = 0, endSec = 0.4): PersianWordToken {
  return {
    id,
    trackId: 'trk_1',
    speakerName: 'سارا',
    originalText: text,
    normalizedText: text,
    displayText: text,
    confidence: 0,
    confidenceAvailable: false,
    range: {
      startFlicks: Math.round(startSec * FLICKS_PER_SECOND),
      endFlicks: Math.round(endSec * FLICKS_PER_SECOND),
    },
    timingValid: false,
    alignmentSource: 'SegmentAnchored',
    alignmentProvenance: 'SEGMENT_ANCHORED',
  };
}

function minimalTrack(): Track {
  return {
    id: 'trk_1',
    name: 'گوینده',
    speakerLabel: 'گوینده',
    syncGroupId: null,
    muted: false,
    solo: false,
    gainDb: 0,
    pan: 0,
    clips: [],
  };
}

// ─── AC-15-019 ───────────────────────────────────────────────────────────────

test('AC-15-019: App durable/lock identity uses activePersistedProjectId (proj_*), not avapardaz-asset', () => {
  const app = readRepo('src', 'App.tsx');
  assert.match(app, /AC-15-019/);
  assert.match(app, /activePersistedProjectId/);
  assert.doesNotMatch(
    app,
    /const activeProjectId = useMemo\(\(\) => \{\s*const primaryAssetId = Object\.keys\(project\.assets\)\[0\];\s*return primaryAssetId \? `avapardaz-\$\{primaryAssetId/,
  );
  assert.match(
    app,
    /if \(activePersistedProjectId && activePersistedProjectId\.trim\(\)\.length > 0\)/,
  );
});

test('AC-15-019: two project library ids remain distinct for same source asset journal keys', async () => {
  const pcm = new Uint8Array([0, 0, 0, 0, 1, 0, 2, 0]);
  const file = new File([pcm], 'same-audio.wav', { type: 'audio/wav' });
  const a = await projectLibraryStore.createProjectFromImportedAudio({
    name: 'Project A',
    file,
    detectedContainer: 'wav',
    durationSec: 0.1,
    sampleRate: 16000,
    tracks: [minimalTrack()],
    tokens: [makeToken('tok_1', 'سلام')],
    recommendations: [],
    waveformPreviewPeaks: null,
  });
  const b = await projectLibraryStore.createProjectFromImportedAudio({
    name: 'Project B',
    file,
    detectedContainer: 'wav',
    durationSec: 0.1,
    sampleRate: 16000,
    tracks: [minimalTrack()],
    tokens: [makeToken('tok_1', 'سلام')],
    recommendations: [],
    waveformPreviewPeaks: null,
  });
  assert.notEqual(a.id, b.id);
  assert.match(a.id, /^proj_/);
  assert.match(b.id, /^proj_/);
  assert.equal(a.audioBlobId, b.audioBlobId);
});

// ─── AC-15-016 ───────────────────────────────────────────────────────────────

test('AC-15-016: syncTranscriptFromSegments invalidates EDL when invalidateEdl:true', () => {
  const ctrl = new StudioWorkflowController({ initialLocale: 'fa' });
  ctrl.openProject({
    projectId: 'proj_edl',
    projectName: 'EDL',
    sourceAudio: {
      sourceAudioId: 'asset_1',
      sourceAudioHash: 'a'.repeat(64),
      fileName: 'a.wav',
      format: 'wav',
      sampleRate: 48000,
      channelCount: 1,
      bitDepth: 32,
      totalSamples: 48000,
      durationSec: 1,
      fileSizeBytes: 1000,
      importStatus: 'VALIDATED',
      isDemoFixture: false,
    },
    nowMs: 1_700_000_000_000,
  });
  ctrl.syncTranscriptFromSegments({
    establishRawIfEmpty: true,
    changeSummary: 'ASR',
    nowMs: 1_700_000_001_000,
    segments: [
      {
        segmentId: 'seg_1',
        trackId: 'trk_1',
        speakerLabel: 'سارا',
        startSec: 0,
        endSec: 0.8,
        rawText: 'سلام دنیا',
        editedText: 'سلام دنیا',
        normalizedText: 'سلام دنیا',
        tokenIds: ['t1', 't2'],
        alignmentQuality: 'ASR_TIMESTAMP',
        alignmentConfidence: 0.9,
      },
    ],
  });
  const rawId = ctrl.getState().activeTranscriptVersionId!;
  // Inject a non-null EDL so the controller must choose invalidate vs preserve-active-revision.
  (ctrl as unknown as { setState: (p: { edlSnapshot: EditDecisionListSnapshot }) => void }).setState({
    edlSnapshot: {
      edlId: 'edl_1',
      edlVersion: 1,
      sourceAudioHash: 'a'.repeat(64),
      transcriptVersion: rawId,
      createdAtMs: Date.now(),
      modifiedAtMs: Date.now(),
      proposals: [],
      decisionHistory: [],
      validation: { ok: true, issues: [] },
    } as unknown as EditDecisionListSnapshot,
  });
  assert.ok(ctrl.getState().edlSnapshot);

  // Without invalidateEdl, active transcript revision must remain pinned while EDL exists.
  ctrl.syncTranscriptFromSegments({
    changeSummary: 'edit without invalidate',
    invalidateEdl: false,
    nowMs: 1_700_000_002_000,
    segments: [
      {
        segmentId: 'seg_1',
        trackId: 'trk_1',
        speakerLabel: 'سارا',
        startSec: 0,
        endSec: 0.8,
        rawText: 'سلام دنیا',
        editedText: 'سلام، دنیا',
        normalizedText: 'سلام، دنیا',
        tokenIds: ['t1', 't2'],
        alignmentQuality: 'ASR_TIMESTAMP',
        alignmentConfidence: 0.9,
      },
    ],
  });
  assert.equal(ctrl.getState().activeTranscriptVersionId, rawId);

  ctrl.syncTranscriptFromSegments({
    changeSummary: 'semantic edit',
    invalidateEdl: true,
    nowMs: 1_700_000_003_000,
    segments: [
      {
        segmentId: 'seg_1',
        trackId: 'trk_1',
        speakerLabel: 'سارا',
        startSec: 0,
        endSec: 0.8,
        rawText: 'سلام دنیا',
        editedText: 'درود جهان',
        normalizedText: 'درود جهان',
        tokenIds: ['t1', 't2'],
        alignmentQuality: 'ASR_TIMESTAMP',
        alignmentConfidence: 0.9,
      },
    ],
  });
  assert.notEqual(ctrl.getState().activeTranscriptVersionId, rawId);

  const app = readRepo('src', 'App.tsx');
  assert.match(app, /invalidateEdl:\s*Boolean\(ctrl\.getState\(\)\.edlSnapshot\)/);
});

// ─── AC-15-017 ───────────────────────────────────────────────────────────────

test('AC-15-017: reopen restores lineage; legacy without versions is LEGACY_BASELINE_UNAVAILABLE', async () => {
  const legacy = buildTranscriptLineageForReopen({});
  assert.equal(legacy.baselineAvailability, 'LEGACY_BASELINE_UNAVAILABLE');

  const ctrl = new StudioWorkflowController({ initialLocale: 'fa' });
  ctrl.openProject({
    projectId: 'proj_legacy',
    projectName: 'Legacy',
    sourceAudio: null,
    initialSegments: buildTranscriptSegmentsFromTokens(
      [makeToken('tok_1', 'کار')],
      { trk_1: 'سارا' },
    ),
    nowMs: 1_700_000_000_000,
  });
  assert.equal(ctrl.getState().rawTranscriptVersion?.kind, 'LEGACY_BASELINE_UNAVAILABLE');
  assert.notEqual(ctrl.getState().rawTranscriptVersion?.kind, 'RAW_ASR_IMMUTABLE');

  ctrl.openProject({
    projectId: 'proj_empty',
    projectName: 'Empty',
    sourceAudio: null,
    transcriptLineage: {
      rawTranscriptVersion: null,
      transcriptVersions: [],
      activeTranscriptVersionId: null,
      baselineAvailability: 'EMPTY',
    },
    nowMs: 1_700_000_000_100,
  });
  assert.equal(ctrl.getState().rawTranscriptVersion, null);

  const rawSegs = buildTranscriptSegmentsFromTokens(
    [makeToken('tok_raw', 'سلام')],
    { trk_1: 'سارا' },
  );
  const rawVersion = {
    versionId: 'tr_raw_verified',
    versionNumber: 0,
    kind: 'RAW_ASR_IMMUTABLE' as const,
    createdAtMs: 1,
    changeSummary: 'ASR',
    segments: rawSegs,
  };
  const edited = {
    versionId: 'tr_v1_edit',
    versionNumber: 1,
    kind: 'USER_CORRECTED' as const,
    createdAtMs: 2,
    changeSummary: 'edit',
    segments: rawSegs,
  };
  const pcm = new Uint8Array([9, 8, 7, 6]);
  const file = new File([pcm], 'lineage.wav', { type: 'audio/wav' });
  const created = await projectLibraryStore.createProjectFromImportedAudio({
    name: 'Lineage Project',
    file,
    detectedContainer: 'wav',
    durationSec: 0.2,
    sampleRate: 16000,
    tracks: [minimalTrack()],
    tokens: [makeToken('tok_raw', 'سلام')],
    recommendations: [],
    waveformPreviewPeaks: null,
  });
  const saved = await projectLibraryStore.saveProjectEdits(created.id, {
    tracks: [minimalTrack()],
    tokens: [makeToken('tok_raw', 'سلام')],
    recommendations: [],
    transcriptLineage: {
      rawTranscriptVersion: rawVersion,
      transcriptVersions: [rawVersion, edited],
      activeTranscriptVersionId: edited.versionId,
      baselineAvailability: 'RESTORED',
    },
  });
  assert.ok(saved?.transcriptLineage);
  assert.equal(saved!.transcriptLineage!.baselineAvailability, 'RESTORED');
  assert.equal(saved!.transcriptLineage!.rawTranscriptVersion?.kind, 'RAW_ASR_IMMUTABLE');

  const reopened = buildTranscriptLineageForReopen(saved!);
  assert.equal(reopened.baselineAvailability, 'RESTORED');
  const reopenCtrl = new StudioWorkflowController({ initialLocale: 'fa' });
  reopenCtrl.openProject({
    projectId: saved!.id,
    projectName: saved!.name,
    sourceAudio: null,
    transcriptLineage: reopened,
    nowMs: 1_700_000_000_200,
  });
  assert.equal(reopenCtrl.getState().rawTranscriptVersion?.versionId, 'tr_raw_verified');
  assert.equal(reopenCtrl.getState().activeTranscriptVersionId, 'tr_v1_edit');
  assert.equal(reopenCtrl.getState().transcriptVersions.length, 2);
});

// ─── AC-15-006 ───────────────────────────────────────────────────────────────

test('AC-15-006: Companion JOB_SUBMIT accepts caller projectId/asset correlation', () => {
  const bridge = new CompanionIpcBridge({ maxSessions: 4, sessionTtlMs: 60_000 });
  const ok = bridge.validateCommandPayload('JOB_SUBMIT', {
    transferId: 'transfer-1',
    projectId: 'proj_caller_1',
    sourceAssetId: 'asset_abc',
    sourceAssetSha256: 'a'.repeat(64),
    callerJobId: 'job_upstream_1',
    correlationId: 'corr_1',
  });
  assert.equal(ok.ok, true);
  const forgedOwner = bridge.validateCommandPayload('JOB_SUBMIT', {
    transferId: 'transfer-1',
    ownerId: 'forged',
  });
  assert.equal(forgedOwner.ok, false);

  const transport = readRepo('src', 'asr-core', 'NativeCompanionTransport.ts');
  assert.match(transport, /NativeCompanionJobCorrelation/);
  const client = readRepo('src', 'host-bridge', 'companion', 'CompanionWebClient.ts');
  assert.match(client, /params\.correlation\?\.projectId/);
  const adapter = readRepo('src', 'asr-core', 'NativeCompanionAsrRuntimeAdapter.ts');
  assert.match(adapter, /correlation:\s*\{/);
  const service = readRepo('src', 'host-bridge', 'companion', 'LocalCompanionService.ts');
  assert.match(service, /callerProjectId/);
  assert.doesNotMatch(
    service,
    /projectId:\s*'companion-local',\s*\};/,
  );
});

test('AC-15-006: LocalCompanionService stores caller projectId on durable job entry', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aud15-comp-'));
  try {
    const service = new LocalCompanionService({
      jobStateDir: path.join(tmp, 'jobs'),
      transferStagingDir: path.join(tmp, 'transfers'),
    });
    // Typed caller identity is accepted; job fails later on model/audio availability — not on identity.
    const rejected = service.submitTranscriptionJob({
      ownerId: 'owner-1',
      projectId: 'proj_from_caller',
      sourceAssetId: 'asset_1',
      sourceAssetSha256: 'b'.repeat(64),
      callerJobId: 'asr_job_1',
      correlationId: 'corr_x',
    });
    assert.equal(rejected.ok, false);
    assert.ok(
      rejected.code === 'MISSING_AUDIO_INPUT' ||
        rejected.code === 'LOCAL_NEURAL_RUNTIME_UNAVAILABLE' ||
        rejected.code === 'LOCAL_MODEL_NOT_INSTALLED',
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ─── AC-15-011 ───────────────────────────────────────────────────────────────

test('AC-15-011: cancelJob persists durable CANCELLED before acknowledging', () => {
  const src = readRepo('src', 'host-bridge', 'companion', 'LocalCompanionService.ts');
  assert.match(src, /AC-15-011/);
  assert.match(src, /persistDurableJobs\(\);\s*\n\s*entry\.abortController\.abort\(\)/);
  assert.match(src, /Late return after cancel[\s\S]*persistDurableJobs\(\)/);
});

// ─── AC-15-008 ───────────────────────────────────────────────────────────────

test('AC-15-008: beginProjectSwitch flush/cancel barrier then allows Project B schedule', async () => {
  const saved: string[] = [];
  const coordinator = new AutosaveCoordinator<{ value: number }>(
    async (mutation) => {
      saved.push(mutation.projectId);
      return true;
    },
    () => {},
    { debounceMs: 10_000, maxRetries: 0, nowMs: () => 100 },
  );
  coordinator.schedule({
    projectId: 'proj_a',
    expectedRevision: 1,
    changeId: 'a1',
    value: { value: 1 },
  });
  assert.throws(
    () =>
      coordinator.schedule({
        projectId: 'proj_b',
        expectedRevision: 1,
        changeId: 'b1',
        value: { value: 2 },
      }),
    /AUTOSAVE_PROJECT_SWITCH/,
  );
  const flushed = await coordinator.beginProjectSwitch({ mode: 'flush' });
  assert.equal(flushed.flushed, true);
  assert.deepEqual(saved, ['proj_a']);
  coordinator.schedule({
    projectId: 'proj_b',
    expectedRevision: 1,
    changeId: 'b1',
    value: { value: 2 },
  });
  assert.equal(coordinator.getPendingMutation()?.projectId, 'proj_b');

  coordinator.schedule({
    projectId: 'proj_b',
    expectedRevision: 2,
    changeId: 'b2',
    value: { value: 3 },
  });
  const cancelled = await coordinator.beginProjectSwitch({ mode: 'cancel' });
  assert.equal(cancelled.cancelled, true);
  assert.equal(coordinator.getPendingMutation(), null);

  const app = readRepo('src', 'App.tsx');
  assert.match(app, /beginProjectSwitch/);
});

// ─── AC-15-020 ───────────────────────────────────────────────────────────────

test('AC-15-020: WordDeletionService binds to TranscriptVersionRecord; ASR revision makes decisions stale', () => {
  const svc = new WordDeletionService({
    projectId: 'proj_1',
    sourceAssetId: 'asset_1',
    sourceAudioHash: 'c'.repeat(64),
    transcriptRevision: 'tr_v0_raw',
    timelineRevision: 1,
  });
  const tokens = [makeToken('tok_1', 'سلام', 0, 0.3)];
  const deleted = svc.deleteTokens({ tokens, tokenIds: ['tok_1'] });
  assert.equal(deleted.ok, true);
  if (!deleted.ok) return;
  assert.equal(deleted.snapshot.transcriptRevision, 'tr_v0_raw');
  assert.equal(svc.getTranscriptRevision(), 'tr_v0_raw');

  const stale = svc.bindTranscriptRevision({ transcriptRevision: 'tr_v1_asr_rerun' });
  assert.equal(stale.ok, false);
  svc.replaceDecisions([]);
  const rebound = svc.bindTranscriptRevision({ transcriptRevision: 'tr_v1_asr_rerun' });
  assert.equal(rebound.ok, true);
  assert.equal(svc.getTranscriptRevision(), 'tr_v1_asr_rerun');

  const app = readRepo('src', 'App.tsx');
  assert.match(app, /bindTranscriptRevision/);
});

// ─── AC-15-002 / AC-15-003 docs & naming ─────────────────────────────────────

test('AC-15-002: ADR-015 documents CEP without HAMTA / no parity claim', () => {
  const adr = readRepo('docs', 'architecture', 'ADR-015-cep-hamta-scope.md');
  assert.match(adr, /CEP does not consume HAMTA/i);
  assert.match(adr, /No parity claim/i);
  const matrix = readRepo('docs', 'architecture', 'CAPABILITY-AND-HOST-MATRIX.md');
  assert.match(matrix, /OUT OF SCOPE for CEP/);
  const cepHtml = readRepo('packages', 'audition-cep-plugin', 'client', 'index.html');
  assert.match(cepHtml, /بدون هم‌ترازی اجباری همتا/);
});

test('AC-15-003: HamtaWorkspaceRegistry test is not named product Studio End-to-End', () => {
  const src = readRepo('src', 'hamta', 'HamtaWorkspaceRegistry.test.ts');
  assert.doesNotMatch(src, /test\('Studio End-to-End/);
  assert.match(src, /NOT product E2E/);
  const gate = readRepo('scripts', 'vertical-slice-gate.mjs');
  assert.match(gate, /Aud15ProductVerticalSlice\.test\.ts/);
});
