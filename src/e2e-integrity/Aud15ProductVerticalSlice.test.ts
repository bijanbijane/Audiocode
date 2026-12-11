/**
 * AC-15-003 — Product-composition vertical slice (honest naming).
 *
 * Exercises: fixture PCM import → stub ASR adapter seam → HAMTA (segment-level without
 * fabricated CTC sold as word-level product proof) → timeline edit → ProjectLibrary
 * save/reload → export.
 *
 * This is NOT a model-backed accuracy claim (Path B / alignment-release-gate).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'fake-indexeddb/auto';

import { decodeAudioBufferToMonoPcm } from '../hamta/HamtaCtcEvidenceProvider.ts';
import {
  StudioWorkflowController,
  buildTranscriptSegmentsFromTokens,
  exportTranscriptContent,
} from '../workflow/StudioWorkflowController.ts';
import { TimelineHistoryManager } from '../engine/timeline.ts';
import { buildCompanionTranscriptTokens } from '../utils/transcriptDisplay.ts';
import { assessTranscriptTokensForExport } from '../utils/exportProjection.ts';
import { exportTranscriptToSrt } from '../engine/persianAsrTranscriber.ts';
import { projectLibraryStore } from '../projects/projectLibraryStore.ts';
import { buildTranscriptLineageForReopen } from '../projects/projectLibraryLogic.ts';
import { reconcileUserEditedTokensPreservingAcousticTiming } from '../hamta/HamtaStudioAdapter.ts';
import type { PersianWordToken, Track } from '../contracts/v1_2.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function encodePcm16MonoWav(sampleRateHz: number, samples: Float32Array): Uint8Array {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeAscii = (off: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(off + i, text.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRateHz, true);
  view.setUint32(28, sampleRateHz * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(o, (s * 32767) | 0, true);
    o += 2;
  }
  return new Uint8Array(buf);
}

function stubAsrTokensFromFixtureText(params: {
  readonly trackId: string;
  readonly speakerName: string;
  readonly text: string;
  readonly durationSec: number;
}): PersianWordToken[] {
  // Stub ASR adapter seam: models may be absent; produce segment-granularity tokens only.
  const words = params.text.trim().split(/\s+/).filter(Boolean);
  return buildCompanionTranscriptTokens({
    trackId: params.trackId,
    speakerName: params.speakerName,
    segments: [
      {
        id: 'seg_stub_0',
        index: 0,
        startSec: 0,
        endSec: params.durationSec,
        text: params.text,
        language: 'fa',
        timestampGranularity: 'SEGMENT',
        words: words.map((w, i) => ({
          word: w,
          startSec: (i / Math.max(1, words.length)) * params.durationSec,
          endSec: ((i + 1) / Math.max(1, words.length)) * params.durationSec,
        })),
      },
    ],
  });
}

test('Aud15 product vertical slice: import→stub ASR→HAMTA→timeline edit→ProjectLibrary save/reload→export', async () => {
  const fleursPath = path.join(REPO_ROOT, 'e2e/fixtures/shahab-fleurs-fa-ir-test.wav');
  assert.equal(fs.existsSync(fleursPath), true, 'fixture WAV must exist');
  const fleursBytes = new Uint8Array(fs.readFileSync(fleursPath));
  const decoded = decodeAudioBufferToMonoPcm(fleursBytes);
  const durationSec = decoded.samples.length / decoded.sampleRateHz;
  const trackId = 'trk_product_slice_1';
  const script = 'کشتی گیران همکار نیز به لونا ادای احترام کردند';

  // 1) Import seam — fixture PCM packaged as WAV File into Project Library
  const wavBytes = encodePcm16MonoWav(decoded.sampleRateHz, decoded.samples.subarray(0, Math.min(decoded.samples.length, decoded.sampleRateHz * 2)));
  const audioFile = new File(
    [Uint8Array.from(wavBytes).buffer],
    'aud15-vertical-slice.wav',
    { type: 'audio/wav' },
  );
  const emptyTrack: Track = {
    id: trackId,
    name: 'گوینده فارسی',
    speakerLabel: 'گوینده فارسی',
    syncGroupId: null,
    muted: false,
    solo: false,
    gainDb: 0,
    pan: 0,
    clips: [],
  };

  // 2) Stub ASR adapter seam (no installed models required)
  const asrTokens = stubAsrTokensFromFixtureText({
    trackId,
    speakerName: 'گوینده فارسی',
    text: script,
    durationSec: Math.min(2, durationSec),
  });
  assert.ok(asrTokens.length >= 3);
  assert.ok(asrTokens.every((t) => t.alignmentSource !== 'ForcedAlignment' || t.timingValid === false));

  // 3) HAMTA — real controller path; fixture without CTC remains SEGMENT_LEVEL (honest)
  const ctrl = new StudioWorkflowController({ initialLocale: 'fa' });
  const hamta = await ctrl.alignTrackWithHamta({
    trackId,
    speakerName: 'گوینده فارسی',
    request: {
      audioId: 'aud15_slice_asset',
      audioSamples: decoded.samples.subarray(0, Math.min(decoded.samples.length, decoded.sampleRateHz * 3)),
      sampleRateHz: decoded.sampleRateHz,
      originalSampleRateHz: decoded.sampleRateHz,
      transcriptText: script,
      transcriptRevisionId: 'slice_rev_1',
      transcriptLayer: 'VERBATIM',
      transcriptOrigin: 'NATIVE_LOCAL_ASR',
    },
  });
  assert.equal(hamta.ok, true);
  assert.equal(hamta.result?.effectiveGranularity, 'SEGMENT_LEVEL');
  assert.ok(hamta.tokens.length > 0);

  // 4) Timeline edit + history (populated token timeline, not empty tracks-only)
  const history = new TimelineHistoryManager();
  const ortho = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: hamta.tokens,
    updatedTokens: hamta.tokens.map((t, i) =>
      i === 0 ? { ...t, displayText: `${t.displayText}‌`, normalizedText: `${t.normalizedText}‌` } : t,
    ),
    reason: 'orthographic_polish',
  });
  history.commitTransaction({
    coalescingKey: '',
    type: 'dsp-parameter-change',
    description: 'ویرایش املایی واژه',
    beforeTracks: [emptyTrack],
    afterTracks: [emptyTrack],
    beforeTokens: hamta.tokens,
    afterTokens: ortho.tokens,
    beforeRecommendations: [],
    afterRecommendations: [],
  });
  assert.equal(history.canUndo(), true);

  ctrl.syncTranscriptFromSegments({
    establishRawIfEmpty: true,
    changeSummary: 'stub ASR baseline',
    segments: buildTranscriptSegmentsFromTokens(hamta.tokens, { [trackId]: 'گوینده فارسی' }),
  });
  ctrl.syncTranscriptFromSegments({
    changeSummary: 'orthographic polish',
    invalidateEdl: Boolean(ctrl.getState().edlSnapshot),
    segments: buildTranscriptSegmentsFromTokens(ortho.tokens, { [trackId]: 'گوینده فارسی' }),
  });
  assert.equal(ctrl.getState().rawTranscriptVersion?.kind, 'RAW_ASR_IMMUTABLE');
  assert.ok((ctrl.getState().transcriptVersions.length ?? 0) >= 2);

  // 5) ProjectLibrary save / reload (real store + IndexedDB polyfill — not a disposable Map)
  const created = await projectLibraryStore.createProjectFromImportedAudio({
    name: 'AUD15 Vertical Slice',
    file: audioFile,
    detectedContainer: 'wav',
    durationSec: Math.min(2, durationSec),
    sampleRate: decoded.sampleRateHz,
    tracks: [emptyTrack],
    tokens: ortho.tokens,
    recommendations: [],
    waveformPreviewPeaks: null,
  });
  assert.match(created.id, /^proj_/);

  const wf = ctrl.getState();
  const saved = await projectLibraryStore.saveProjectEdits(created.id, {
    tracks: [emptyTrack],
    tokens: ortho.tokens,
    recommendations: [],
    transcriptLineage: {
      rawTranscriptVersion: wf.rawTranscriptVersion,
      transcriptVersions: [...wf.transcriptVersions],
      activeTranscriptVersionId: wf.activeTranscriptVersionId,
      baselineAvailability: 'RESTORED',
    },
  });
  assert.ok(saved);
  assert.equal(saved!.transcriptLineage?.baselineAvailability, 'RESTORED');
  assert.equal(saved!.tokens.length, ortho.tokens.length);

  const lineage = buildTranscriptLineageForReopen(saved!);
  const reopen = new StudioWorkflowController({ initialLocale: 'fa' });
  reopen.openProject({
    projectId: saved!.id,
    projectName: saved!.name,
    sourceAudio: null,
    transcriptLineage: lineage,
  });
  assert.equal(reopen.getState().rawTranscriptVersion?.kind, 'RAW_ASR_IMMUTABLE');
  assert.equal(
    reopen.getState().activeTranscriptVersionId,
    saved!.transcriptLineage!.activeTranscriptVersionId,
  );

  // 6) Export from reloaded working tokens (segment-level → approximate subtitle path)
  const assess = assessTranscriptTokensForExport(saved!.tokens, Math.min(2, durationSec));
  assert.equal(assess.canExportPraatWordTier, false);
  const srt = exportTranscriptToSrt(saved!.tokens, { allowApproximateSubtitles: true });
  assert.ok(srt.includes('-->'));
  const jsonExport = exportTranscriptContent({
    version: reopen.getActiveTranscriptVersion()!,
    layer: 'user_corrected',
    format: 'json',
    projectName: saved!.name,
  });
  assert.equal(jsonExport.content.includes(reopen.getState().activeTranscriptVersionId!), true);
});
