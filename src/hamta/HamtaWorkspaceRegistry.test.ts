import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  HamtaWorkspaceRegistry,
  createHamtaBenchmarkHttpRouter,
} from './HamtaWorkspaceRegistry.ts';
import { HamtaAlignmentEngine, FLICKS_PER_SECOND, type CtcLogProbEvidence } from './HamtaAlignmentEngine.ts';
import { HamtaBenchmarkSuite } from './HamtaBenchmarkSuite.ts';
import { buildStudioTokensFromHamtaResult, reconcileUserEditedTokensPreservingAcousticTiming } from './HamtaStudioAdapter.ts';
import {
  decodeAudioBufferToMonoPcm,
  HamtaOnnxCtcEvidenceProvider,
} from './HamtaCtcEvidenceProvider.ts';
import { StudioWorkflowController, exportTranscriptContent } from '../workflow/StudioWorkflowController.ts';
import { TimelineHistoryManager } from '../engine/timeline.ts';
import { AutosaveCoordinator } from '../runtime/AutosaveCoordinator.ts';
import {
  exportTranscriptToSrt,
  exportTranscriptToVtt,
  exportTranscriptToPraatTextGrid,
  exportTranscriptToNistCtm,
} from '../engine/persianAsrTranscriber.ts';
import { assessTranscriptTokensForExport } from '../utils/exportProjection.ts';
import { HamtaBenchmarkView } from '../components/hamta/HamtaBenchmarkView.tsx';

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
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return new Uint8Array(buf);
}

function buildVoicedTestPcm(sampleRateHz: number, spansSec: readonly [number, number][], totalSec: number): Float32Array {
  const pcm = new Float32Array(Math.floor(totalSec * sampleRateHz));
  for (const [startSec, endSec] of spansSec) {
    const s = Math.max(0, Math.floor(startSec * sampleRateHz));
    const e = Math.min(pcm.length, Math.floor(endSec * sampleRateHz));
    for (let i = s; i < e; i++) {
      const env = Math.min(1, (i - s) / 160) * Math.min(1, (e - i) / 160);
      const t = i / sampleRateHz;
      pcm[i] = env * (0.35 * Math.sin(2 * Math.PI * 190 * t) + 0.15 * Math.sin(2 * Math.PI * 380 * t));
    }
  }
  return pcm;
}

function buildControlledCtcEvidence(
  wordSpans: readonly { readonly word: string; readonly startSec: number; readonly endSec: number }[],
  totalSec: number,
): CtcLogProbEvidence {
  const frameStrideSec = 0.02;
  const numFrames = Math.ceil(totalSec / frameStrideSec);
  const blankId = 0;
  const charToVocabId = new Map<string, number>();
  let nextId = 1;
  for (const ws of wordSpans) {
    for (const ch of ws.word) {
      if (!charToVocabId.has(ch)) {
        charToVocabId.set(ch, nextId++);
      }
    }
  }
  const vocabSize = nextId;
  const logProbsPerFrame: Float32Array[] = Array.from({ length: numFrames }, () => {
    const frame = new Float32Array(vocabSize).fill(-12.0);
    frame[blankId] = -0.05;
    return frame;
  });

  for (const ws of wordSpans) {
    const chars = Array.from(ws.word);
    const startFrame = Math.max(0, Math.floor(ws.startSec / frameStrideSec));
    const endFrame = Math.min(
      numFrames - 1,
      Math.max(startFrame + chars.length, Math.floor(ws.endSec / frameStrideSec)),
    );
    const spanFrames = Math.max(1, endFrame - startFrame);
    for (let i = 0; i < chars.length; i++) {
      const frameIdx = Math.min(
        numFrames - 1,
        startFrame + Math.floor((i * spanFrames) / chars.length),
      );
      const id = charToVocabId.get(chars[i]) ?? blankId;
      logProbsPerFrame[frameIdx][blankId] = -6.0;
      logProbsPerFrame[frameIdx][id] = -0.02;
    }
  }

  return {
    logProbsPerFrame,
    frameStrideSec,
    blankId,
    charToVocabId,
    modelId: 'persian-ctc-test-session',
    modelRevision: '1.0.0',
  };
}

test('HamtaWorkspaceRegistry: discovers real licensed FLEURS WAV, excludes synthetic renders, and reports honest model status', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-reg-discover-'));
  try {
    const registry = new HamtaWorkspaceRegistry({
      workspaceRoot: process.cwd(),
      corpusDir: tmpRoot,
    });
    const inv = registry.getInventory();

    assert.equal(inv.manifest.samples.length, 1);
    const fleurs = inv.manifest.samples[0];
    assert.equal(fleurs.sampleId, 'ws_fleurs_fa_ir_test_2429365418083437624');
    assert.equal(fleurs.sampleRateHz, 16000);
    assert.equal(fleurs.channelsSource, 1);
    assert.equal(fleurs.bitDepth, 16);
    assert.equal(fleurs.licenseInfo.rightsVerified, true);
    assert.ok(fleurs.transcriptText.includes('کشتی گیران همکار'));

    // Synthetic tone renders in docs/shahab/renders/ must NEVER be promoted into the real corpus
    assert.equal(
      inv.manifest.samples.some((s) => s.audioRelativePath.includes('docs/shahab/renders')),
      false,
    );

    // Zero human Gold annotations exist initially
    assert.equal(Object.keys(inv.annotationsBySampleId).length, 0);

    // Honest model inventory on disk
    assert.equal(inv.models.ctcModel.status, 'NOT_AVAILABLE');
    assert.equal(inv.models.ctcModel.available, false);
    assert.equal(inv.models.transducerModel.status, 'MANIFEST_ONLY_NOT_EXECUTABLE');
    assert.equal(inv.models.transducerModel.manifestPresent, true);
    assert.equal(inv.models.transducerModel.tokensPresent, true);
    assert.equal(inv.models.transducerModel.onnxWeightsPresent, false);
    assert.equal(inv.models.transducerModel.tokenCount, 1024);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('HamtaWorkspaceRegistry: end-to-end WAV ingest, ambiguous annotation, independent Gold approval, multi-strategy run, exports, and Studio adapter', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-reg-e2e-'));
  try {
    const registry = new HamtaWorkspaceRegistry({
      workspaceRoot: process.cwd(),
      corpusDir: tmpRoot,
    });

    // 1. Register two multi-sample-rate WAV files (16kHz & 44.1kHz)
    const wav16k = encodePcm16MonoWav(
      16000,
      buildVoicedTestPcm(16000, [[0.15, 0.45], [0.55, 0.90], [1.0, 1.40]], 1.6),
    );
    const wav44k = encodePcm16MonoWav(
      44100,
      buildVoicedTestPcm(44100, [[0.10, 0.50], [0.65, 1.10]], 1.3),
    );

    const s1 = registry.registerUploadedWav({
      filename: 'persian_clean_16k.wav',
      wavBytes: wav16k,
      title: 'نمونه تست ۱۶ کیلوهرتز',
      category: 'CLEAN_STUDIO',
      speechStyle: 'CLEAN_READ',
      speakerId: 'spk_test_a',
      sessionId: 'sess_test_a',
      transcriptText: 'سلام دنیای صوت',
      transcriptSource: 'HUMAN_TRANSCRIPTION',
      split: 'TEST',
    });

    const s2 = registry.registerUploadedWav({
      filename: 'persian_44k.wav',
      wavBytes: wav44k,
      title: 'نمونه تست ۴۴ کیلوهرتز',
      category: 'FAST_SPEECH',
      speechStyle: 'FAST',
      speakerId: 'spk_test_b',
      sessionId: 'sess_test_b',
      transcriptText: 'صدای فارسی',
      transcriptSource: 'HUMAN_TRANSCRIPTION',
      split: 'TRAIN',
    });

    assert.equal(s1.sampleRateHz, 16000);
    assert.equal(s2.sampleRateHz, 44100);

    // Split leakage guard: moving s2's speaker to spk_test_a while s2 is in TRAIN and s1 is in TEST must fail
    assert.throws(
      () => registry.updateSampleMetadataAndSplit(s2.sampleId, { speakerId: 'spk_test_a' }),
      /HAMTA_BENCHMARK_SPLIT_LEAKAGE_DETECTED/,
    );

    // 2. Load into HamtaBenchmarkSuite, annotate s1 with ambiguous word marker, submit & independent approve
    const suite = registry.loadIntoSuite();
    assert.ok(suite.getSample(s1.sampleId));
    assert.ok(suite.getSample(s2.sampleId));

    suite.setSampleAnnotation({
      sampleId: s1.sampleId,
      source: 'HUMAN_ANNOTATOR',
      annotatorId: 'annotator_mina',
      words: [
        { word: 'سلام', startSec: 0.15, endSec: 0.45 },
        { word: 'دنیای', startSec: 0.55, endSec: 0.90, ambiguous: true, ambiguityNote: 'کوتاه‌شدن مصوت پایانی' },
        { word: 'صوت', startSec: 1.0, endSec: 1.40 },
      ],
    });

    const submitted = suite.submitAnnotationForReview(s1.sampleId, 'annotator_mina');
    assert.equal(submitted.reviewState, 'IN_REVIEW');
    assert.equal(submitted.words[1].ambiguous, true);

    // Self-approval forbidden
    assert.throws(
      () => suite.approveGoldAnnotation({ sampleId: s1.sampleId, reviewerId: 'annotator_mina' }),
      /HAMTA_BENCHMARK_SELF_APPROVAL_FORBIDDEN/,
    );

    // Independent approval succeeds
    const gold = suite.approveGoldAnnotation({
      sampleId: s1.sampleId,
      reviewerId: 'reviewer_sara',
      notes: 'تایید دقیق مرز واژه‌ها',
    });
    assert.equal(gold.reviewState, 'APPROVED_GOLD');
    assert.equal(gold.activeGoldVersion, 1);
    registry.saveAnnotationRecord(gold);

    // 3. Attach real-format CTC log-prob evidence to s1 & run both CTC_VITERBI and VAD_SEGMENT_ANCHORED
    const ctcEvidence = buildControlledCtcEvidence(
      [
        { word: 'سلام', startSec: 0.15, endSec: 0.45 },
        { word: 'دنیای', startSec: 0.55, endSec: 0.90 },
        { word: 'صوت', startSec: 1.0, endSec: 1.40 },
      ],
      1.6,
    );
    suite.attachCtcEvidenceToSample(s1.sampleId, ctcEvidence, 'Test CTC session');

    const snapshot = suite.createDatasetSnapshot({
      name: 'E2E Isolated Test Dataset',
      version: '1.0.0',
      sampleIds: [s1.sampleId],
    });
    assert.equal(snapshot.approvedGoldCount, 1);

    const run = await suite.runBenchmark({
      snapshot,
      sampleIds: [s1.sampleId],
      strategies: ['CTC_VITERBI', 'VAD_SEGMENT_ANCHORED'],
    });
    registry.saveRunSummary(run);

    assert.equal(run.sampleRuns.length, 2);
    const ctcEntry = run.sampleRuns.find((r) => r.strategyId === 'CTC_VITERBI')!;
    const vadEntry = run.sampleRuns.find((r) => r.strategyId === 'VAD_SEGMENT_ANCHORED')!;
    assert.equal(ctcEntry.goldVerified, true);
    assert.equal(ctcEntry.effectiveGranularity, 'WORD_LEVEL');
    assert.equal(ctcEntry.timingClass, 'ACOUSTIC_WORD_LEVEL');
    assert.ok(ctcEntry.report.metrics.boundaryMaeMs !== null && ctcEntry.report.metrics.boundaryMaeMs < 60);
    assert.equal(vadEntry.effectiveGranularity, 'SEGMENT_LEVEL');
    assert.equal(vadEntry.timingClass, 'SEGMENT_LEVEL');

    // Exports (JSON / CSV / Markdown)
    const jsonText = suite.exportReportJson(run);
    const csvText = suite.exportReportCsv(run);
    const mdText = suite.exportReportMarkdown(run);
    assert.ok(JSON.parse(jsonText).run.runId === run.runId);
    assert.ok(csvText.includes('CTC_VITERBI') && csvText.includes('VAD_SEGMENT_ANCHORED'));
    assert.ok(mdText.includes('# HAMTA Persian Alignment Benchmark Report'));

    // Studio adapter honesty check
    const engine = new HamtaAlignmentEngine();
    const loadedS1 = suite.getSample(s1.sampleId)!;
    const ctcRes = await engine.alignAsync({
      requestId: 'studio_check_ctc',
      audioId: loadedS1.sampleId,
      audioSha256: loadedS1.audioSha256,
      audioSamples: loadedS1.samples,
      sampleRateHz: loadedS1.sampleRateHz,
      transcriptText: loadedS1.transcriptText,
      transcriptRevisionId: 'r1',
      transcriptLayer: 'VERBATIM',
      transcriptOrigin: 'INDEPENDENT_SCRIPT',
      ctcEvidence,
    });
    const studioTokens = buildStudioTokensFromHamtaResult({
      hamtaResult: ctcRes,
      trackId: 'trk_1',
      speakerName: 'Speaker 1',
    });
    assert.equal(studioTokens.length, 3);
    assert.ok(studioTokens.every((t) => t.timingValid && t.alignmentSource === 'ForcedAlignment'));
    assert.ok(studioTokens[0].range.startFlicks < Math.round(0.25 * FLICKS_PER_SECOND));

    // Reload from disk into a fresh suite and verify Gold persistence + run count
    const rehydratedInv = registry.getInventory();
    assert.equal(rehydratedInv.runs.length, 1);
    const rehydratedSuite = registry.loadIntoSuite();
    assert.equal(rehydratedSuite.getAnnotation(s1.sampleId)?.reviewState, 'APPROVED_GOLD');
    assert.equal(rehydratedSuite.getAnnotation(s1.sampleId)?.words[1].ambiguous, true);

    // Delete uploaded sample cleans up corpus audio/annotation without touching FLEURS
    assert.equal(registry.deleteUploadedSample(s2.sampleId), true);
    assert.equal(fs.existsSync(path.join(process.cwd(), 'e2e/fixtures/shahab-fleurs-fa-ir-test.wav')), true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('HamtaBenchmark HTTP Router: serves inventory, WAV audio bytes, upload, metadata patch, annotation PUT, run POST, and DELETE', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-reg-http-'));
  const registry = new HamtaWorkspaceRegistry({
    workspaceRoot: process.cwd(),
    corpusDir: tmpRoot,
  });
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use('/api/v1/benchmark/hamta', (req, res, next) => {
    res.locals.avapardazAuth = {
      mode: 'local',
      ownerId: 'local:test',
      sessionId: 'sess_test',
      subject: 'annotator_test',
      scopes: ['hamta:benchmark'],
      expiresAtMs: Date.now() + 60_000,
    };
    next();
  }, createHamtaBenchmarkHttpRouter(registry));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}/api/v1/benchmark/hamta`;

    // 1. GET /inventory
    const invRes = await fetch(`${baseUrl}/inventory`);
    assert.equal(invRes.status, 200);
    const invJson = await invRes.json() as ReturnType<HamtaWorkspaceRegistry['getInventory']>;
    assert.ok(invJson.manifest.samples.some((s) => s.sampleId === 'ws_fleurs_fa_ir_test_2429365418083437624'));
    assert.equal(invJson.models.ctcModel.status, 'NOT_AVAILABLE');

    // 2. GET /audio/:sampleId
    const audioRes = await fetch(`${baseUrl}/audio/ws_fleurs_fa_ir_test_2429365418083437624`);
    assert.equal(audioRes.status, 200);
    assert.ok((audioRes.headers.get('content-type') ?? '').includes('audio/wav'));
    const audioBuf = new Uint8Array(await audioRes.arrayBuffer());
    assert.ok(audioBuf.byteLength > 100_000);

    // 3. POST /samples/upload
    const wav = encodePcm16MonoWav(
      16000,
      buildVoicedTestPcm(16000, [[0.1, 0.45]], 0.8),
    );
    const wavBase64 = Buffer.from(wav).toString('base64');
    const upRes = await fetch(`${baseUrl}/samples/upload`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        filename: 'http_upload_sample.wav',
        wavBase64,
        title: 'آپلود HTTP تست',
        speakerId: 'spk_http_1',
        sessionId: 'sess_http_1',
        transcriptText: 'آزمایش',
      }),
    });
    assert.equal(upRes.status, 201);
    const upJson = await upRes.json() as { sample: { sampleId: string } };
    const uploadedId = upJson.sample.sampleId;

    // 4. PATCH /samples/:sampleId
    const patchRes = await fetch(`${baseUrl}/samples/${uploadedId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transcriptText: 'آزمایش به‌روز', split: 'TEST' }),
    });
    assert.equal(patchRes.status, 200);

    // 5. PUT /annotations/:sampleId (blocks SYNTHETIC_FIXTURE APPROVED_GOLD)
    const badPutRes = await fetch(`${baseUrl}/annotations/${uploadedId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sampleId: uploadedId,
        words: [{ annotationId: 'w1', word: 'آزمایش', startSec: 0.1, endSec: 0.45, annotatorId: 'bot', updatedAtIso: new Date().toISOString() }],
        source: 'SYNTHETIC_FIXTURE',
        reviewState: 'APPROVED_GOLD',
        primaryAnnotatorId: 'bot',
        revisionNumber: 1,
        activeGoldVersion: 1,
        goldHistory: [],
        changeHistory: [],
      }),
    });
    assert.equal(badPutRes.status, 400);

    // Valid human draft annotation
    const suite = new HamtaBenchmarkSuite();
    suite.registerAudioSampleFromWav({
      sampleId: uploadedId,
      title: 'آپلود HTTP تست',
      category: 'CLEAN_STUDIO',
      wavBytes: wav,
      transcriptText: 'آزمایش',
    });
    const rec = suite.setSampleAnnotation({
      sampleId: uploadedId,
      source: 'HUMAN_ANNOTATOR',
      annotatorId: 'annotator_ali',
      words: [{ word: 'آزمایش', startSec: 0.1, endSec: 0.45 }],
    });
    const okPutRes = await fetch(`${baseUrl}/annotations/${uploadedId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(rec),
    });
    assert.equal(okPutRes.status, 200);

    // 6. POST /runs (explicit onlyApprovedGold: false for draft smoke test, and verify default onlyApprovedGold: true excludes DRAFT)
    const emptyGoldRun = await suite.runBenchmark({
      sampleIds: [uploadedId],
      strategies: ['VAD_SEGMENT_ANCHORED'],
    });
    assert.equal(emptyGoldRun.sampleRuns.length, 0);
    assert.equal(emptyGoldRun.excludedSamplesSummary?.draft, 1);

    const run = await suite.runBenchmark({
      sampleIds: [uploadedId],
      onlyApprovedGold: false,
      strategies: ['VAD_SEGMENT_ANCHORED'],
    });
    const runRes = await fetch(`${baseUrl}/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(run),
    });
    assert.equal(runRes.status, 201);

    const invAfter = await (await fetch(`${baseUrl}/inventory`)).json() as ReturnType<HamtaWorkspaceRegistry['getInventory']>;
    assert.equal(invAfter.runs.length, 1);

    // 7. DELETE /samples/:sampleId
    const delRes = await fetch(`${baseUrl}/samples/${uploadedId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('HamtaBenchmarkView: renders cleanly via React SSR in Persian without runtime exceptions', () => {
  const html = renderToStaticMarkup(
    React.createElement(HamtaBenchmarkView, { locale: 'fa', persianDigits: true }),
  );
  assert.ok(html.length > 200);
  assert.ok(html.includes('آزمایشگاه') || html.includes('HAMTA'));
});

test('Studio End-to-End: Audio Import -> Transcript -> HAMTA -> Timeline -> Edit/Undo/Redo -> Autosave/Reload -> Export (SRT/VTT/TextGrid/CTM/JSON)', async () => {
  // 1. Real FLEURS WAV without CTC weights: must remain SEGMENT_LEVEL and block TextGrid/CTM
  const fleursPath = path.join(process.cwd(), 'e2e/fixtures/shahab-fleurs-fa-ir-test.wav');
  const fleursBytes = new Uint8Array(fs.readFileSync(fleursPath));
  const fleursDecoded = decodeAudioBufferToMonoPcm(fleursBytes);
  const fleursDurSec = fleursDecoded.samples.length / fleursDecoded.sampleRateHz;

  const ctrl = new StudioWorkflowController({ initialLocale: 'fa' });
  const trackId = 'trk_studio_1';
  const segOutcome = await ctrl.alignTrackWithHamta({
    trackId,
    speakerName: 'گوینده فارسی',
    request: {
      audioId: 'fleurs_studio_asset',
      audioSamples: fleursDecoded.samples,
      sampleRateHz: fleursDecoded.sampleRateHz,
      originalSampleRateHz: fleursDecoded.sampleRateHz,
      transcriptText: 'کشتی گیران همکار نیز به لونا ادای احترام کردند',
      transcriptRevisionId: 'rev_fleurs_1',
      transcriptLayer: 'INDEPENDENT_SCRIPT',
      transcriptOrigin: 'INDEPENDENT_SCRIPT',
    },
  });

  assert.equal(segOutcome.ok, true);
  assert.equal(segOutcome.result?.effectiveGranularity, 'SEGMENT_LEVEL');
  assert.equal(segOutcome.result?.timingClass, 'SEGMENT_LEVEL');
  assert.equal(segOutcome.tokens.length, 9);
  assert.ok(segOutcome.tokens.every((t) => t.timingValid === false && t.alignmentSource === 'SegmentAnchored'));

  const segAssessment = assessTranscriptTokensForExport(segOutcome.tokens, fleursDurSec);
  assert.equal(segAssessment.canExportPraatWordTier, false);
  assert.equal(segAssessment.requiresApproximateConfirmation, true);
  assert.throws(() => exportTranscriptToPraatTextGrid(segOutcome.tokens, fleursDurSec), /PRAAT_TEXTGRID_REQUIRES_ACOUSTIC_WORD_ALIGNMENT/);
  assert.throws(() => exportTranscriptToNistCtm(segOutcome.tokens, 'fleurs_utt', 1), /NIST_CTM_REQUIRES_ACOUSTIC_WORD_ALIGNMENT/);
  assert.throws(() => exportTranscriptToSrt(segOutcome.tokens), /SUBTITLE_REQUIRES_TIMED_TOKENS_OR_EXPLICIT_CONFIRMATION/);
  const approxSrt = exportTranscriptToSrt(segOutcome.tokens, { allowApproximateSubtitles: true });
  assert.ok(approxSrt.includes('کشتی'));

  // 2. Real-format CTC Log-Prob Word-Level Alignment -> Timeline -> Orthographic & Semantic Edits -> Undo/Redo -> Save/Reload -> All 5 Exports
  const ctcPcm = buildVoicedTestPcm(16000, [[0.15, 0.45], [0.55, 0.90], [1.0, 1.40]], 1.6);
  const ctcEvidence = buildControlledCtcEvidence(
    [
      { word: 'سلام', startSec: 0.15, endSec: 0.45 },
      { word: 'كتابها', startSec: 0.55, endSec: 0.90 },
      { word: 'صوت', startSec: 1.0, endSec: 1.40 },
    ],
    1.6,
  );
  const wordOutcome = await ctrl.alignTrackWithHamta({
    trackId,
    speakerName: 'میزبان',
    request: {
      audioId: 'ctc_studio_asset',
      audioSamples: ctcPcm,
      sampleRateHz: 16000,
      originalSampleRateHz: 16000,
      transcriptText: 'سلام كتابها صوت',
      transcriptRevisionId: 'rev_ctc_1',
      transcriptLayer: 'INDEPENDENT_SCRIPT',
      transcriptOrigin: 'INDEPENDENT_SCRIPT',
      ctcEvidence,
    },
  });

  assert.equal(wordOutcome.ok, true);
  assert.equal(wordOutcome.result?.effectiveGranularity, 'WORD_LEVEL');
  assert.equal(wordOutcome.result?.timingClass, 'ACOUSTIC_WORD_LEVEL');
  assert.equal(wordOutcome.tokens.length, 3);
  assert.ok(wordOutcome.tokens.every((t) => t.timingValid === true && t.alignmentSource === 'ForcedAlignment'));

  // Orthographic edit ('كتابها' -> 'کتاب‌ها' with Persian ک + ZWNJ) preserves valid acoustic timing
  const orthoEditedList = wordOutcome.tokens.map((t, i) =>
    i === 1 ? { ...t, displayText: 'کتاب‌ها', normalizedText: 'کتاب‌ها' } : t,
  );
  const orthoRec = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: wordOutcome.tokens,
    updatedTokens: orthoEditedList,
    reason: 'orthographic_polish',
  });
  assert.equal(orthoRec.tokens[1].timingValid, true);
  assert.equal(orthoRec.tokens[1].displayText, 'کتاب‌ها');
  assert.ok(orthoRec.preservedOrthographicIds.includes(wordOutcome.tokens[1].id));

  // History Undo / Redo across timeline state
  const history = new TimelineHistoryManager();
  history.commitTransaction({
    coalescingKey: '',
    type: 'dsp-parameter-change',
    description: 'ویرایش املایی واژه',
    beforeTracks: [],
    afterTracks: [],
    beforeTokens: wordOutcome.tokens,
    afterTokens: orthoRec.tokens,
    beforeRecommendations: [],
    afterRecommendations: [],
  });
  assert.equal(history.canUndo(), true);
  const undone = history.undo();
  assert.equal(undone?.beforeTokens?.[1]?.displayText, 'كتابها');
  const redone = history.redo();
  assert.equal(redone?.afterTokens?.[1]?.displayText, 'کتاب‌ها');

  // Semantic replacement ('صوت' -> 'تصویر') MUST invalidate stale acoustic timing
  const semanticEditedList = orthoRec.tokens.map((t, i) =>
    i === 2 ? { ...t, displayText: 'تصویر', normalizedText: 'تصویر' } : t,
  );
  const semanticRec = reconcileUserEditedTokensPreservingAcousticTiming({
    previousTokens: orthoRec.tokens,
    updatedTokens: semanticEditedList,
    reason: 'semantic_replacement',
  });
  assert.equal(semanticRec.tokens[2].timingValid, false);
  assert.equal(semanticRec.tokens[2].alignmentProvenance, 'USER_EDITED_NEEDS_REALIGNMENT');

  // AutosaveCoordinator Save + Reload simulation preserving token timing & HAMTA metadata
  const persistedBlobs = new Map<string, string>();
  const autosave = new AutosaveCoordinator<{ readonly tokens: typeof orthoRec.tokens; readonly hamtaBackend: string }>(
    async (mutation) => {
      persistedBlobs.set(mutation.projectId, JSON.stringify(mutation.value));
      return true;
    },
    () => undefined,
    { debounceMs: 10, maxDelayMs: 50 },
  );
  autosave.schedule({
    projectId: 'proj_e2e_1',
    expectedRevision: 1,
    changeId: 'chg_1',
    value: { tokens: orthoRec.tokens, hamtaBackend: wordOutcome.result!.backendMode },
  });
  await new Promise((r) => setTimeout(r, 35));
  const reloaded = JSON.parse(persistedBlobs.get('proj_e2e_1')!) as { tokens: typeof orthoRec.tokens; hamtaBackend: string };
  assert.equal(reloaded.tokens.length, 3);
  assert.equal(reloaded.tokens[1].displayText, 'کتاب‌ها');
  assert.equal(reloaded.tokens[1].timingValid, true);
  assert.equal(reloaded.hamtaBackend, 'CTC_VITERBI_LOGPROBS');

  // Export all 5 formats from reloaded acoustic word-timed tokens: SRT, VTT, Praat TextGrid, NIST CTM, JSON
  const reloadAssess = assessTranscriptTokensForExport(reloaded.tokens, 1.6);
  assert.equal(reloadAssess.canExportPraatWordTier, true);
  assert.equal(reloadAssess.requiresApproximateConfirmation, false);

  const srt = exportTranscriptToSrt(reloaded.tokens);
  const vtt = exportTranscriptToVtt(reloaded.tokens);
  const textGrid = exportTranscriptToPraatTextGrid(reloaded.tokens, 1.6);
  const ctm = exportTranscriptToNistCtm(reloaded.tokens, 'hamta_e2e', 1);
  const jsonExport = exportTranscriptContent({
    version: {
      versionId: 'tr_v1_e2e',
      versionNumber: 1,
      kind: 'USER_CORRECTED',
      createdAtMs: Date.now(),
      changeSummary: 'hamta e2e',
      segments: [
        {
          segmentId: 'seg_1',
          trackId: 'track_e2e_1',
          speakerLabel: 'گوینده ۱',
          startSec: 0.15,
          endSec: 1.4,
          rawText: wordOutcome.tokens.map((t) => t.displayText).join(' '),
          editedText: reloaded.tokens.map((t) => t.displayText).join(' '),
          normalizedText: reloaded.tokens.map((t) => t.normalizedText).join(' '),
          tokenIds: reloaded.tokens.map((t) => t.id),
          alignmentQuality: 'FORCED_ALIGNED',
          alignmentConfidence: 0.92,
        },
      ],
    },
    layer: 'user_corrected',
    format: 'json',
    projectName: 'hamta-e2e',
  });

  assert.ok(srt.includes('کتاب‌ها') && srt.includes('-->'));
  assert.ok(vtt.startsWith('WEBVTT') && vtt.includes('کتاب‌ها'));
  assert.ok(textGrid.includes('ooTextFile') && textGrid.includes('کتاب‌ها'));
  assert.ok(ctm.includes('hamta_e2e 1') && ctm.includes('کتاب‌ها'));
  const parsedJson = JSON.parse(jsonExport.content);
  assert.equal(parsedJson.versionId, 'tr_v1_e2e');
  assert.equal(parsedJson.segments[0].alignmentQuality, 'FORCED_ALIGNED');
  assert.equal(parsedJson.segments[0].timingReliable, true);
  assert.equal(parsedJson.segments[0].tokenIds.length, 3);
});

test('HamtaOnnxCtcEvidenceProvider: supports Blob/File zero-copy handle, exposes contractSummary & guards static vocab mismatch', async () => {
  const modelBlob = new Blob([new Uint8Array([0x08, 0x07, 0x12, 0x05])], {
    type: 'application/octet-stream',
  });
  const tokensText = '<blk> 0\nک 1\nش 2\nت 3\nی 4\n';

  const provider = await HamtaOnnxCtcEvidenceProvider.create({
    modelFile: modelBlob,
    tokensText,
    modelId: 'blob-ctc-test',
    modelRevision: 'v1',
    sessionFactory: async (bytes) => {
      assert.equal(bytes.byteLength, 4);
      return {
        inputNames: ['audio_signal', 'length'],
        outputNames: ['logprobs'],
        inputMetadata: [{ name: 'audio_signal', dimensions: [1, 80, 'T'] }],
        outputMetadata: [{ name: 'logprobs', dimensions: [1, 'T', 5] }],
        run: async () => ({
          logprobs: {
            dims: [1, 4, 5],
            data: new Float32Array(4 * 5).fill(-1),
          },
        }),
      };
    },
  });

  assert.equal(provider.contractSummary.inputLayout, 'MEL_80_T');
  assert.equal(provider.contractSummary.vocabSize, 5);
  assert.equal(provider.contractSummary.blankId, 0);
  assert.equal(provider.contractSummary.modelSizeBytes, 4);
  assert.equal(provider.contractSummary.memoryOptimizationMode, 'STREAMED_FILE_SESSION');
  await provider.dispose();

  await assert.rejects(
    () =>
      HamtaOnnxCtcEvidenceProvider.create({
        modelFile: modelBlob,
        tokensText,
        modelId: 'bad-vocab-ctc',
        modelRevision: 'v1',
        sessionFactory: async () => ({
          inputNames: ['input_values'],
          outputNames: ['logits'],
          inputMetadata: [{ name: 'input_values', dimensions: [1, 'N'] }],
          outputMetadata: [{ name: 'logits', dimensions: [1, 50, 1024] }],
          run: async () => ({}),
        }),
      }),
    /HAMTA_CTC_VOCAB_DIMENSION_MISMATCH/,
  );
});

test('Post-Gold Disk Corpus: detects Cursor-edited APPROVED_GOLD without goldHistory, excludes Draft/Synthetic, and serves POST /execute', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hamta-post-gold-'));
  const registry = new HamtaWorkspaceRegistry({ workspaceRoot: tmpRoot, corpusDir: tmpRoot });
  const app = express();
  app.use('/api/v1/benchmark/hamta', (req, res, next) => {
    res.locals.avapardazAuth = {
      mode: 'local',
      ownerId: 'local:test',
      sessionId: 'sess_test',
      subject: 'annotator_test',
      scopes: ['hamta:benchmark'],
      expiresAtMs: Date.now() + 60_000,
    };
    next();
  }, createHamtaBenchmarkHttpRouter(registry));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1/benchmark/hamta`;

  try {
    const wavGold = encodePcm16MonoWav(16000, buildVoicedTestPcm(16000, [[0.15, 0.55], [0.7, 1.15]], 1.4));
    const wavDraft = encodePcm16MonoWav(16000, buildVoicedTestPcm(16000, [[0.15, 0.55]], 1.0));

    const goldSample = registry.registerUploadedWav({
      wavBytes: wavGold,
      filename: 'gold_cursor_sample.wav',
      title: 'نمونه Gold ویرایش‌شده در Cursor',
      transcriptText: 'سلام همتا',
      speakerId: 'spk_cursor_1',
      sessionId: 'sess_cursor_1',
      split: 'TEST',
      speechStyle: 'CLEAN_READ',
    });

    const draftSample = registry.registerUploadedWav({
      wavBytes: wavDraft,
      filename: 'draft_excluded_sample.wav',
      title: 'نمونه Draft کنارگذاشته‌شده',
      transcriptText: 'آزمایش',
      speakerId: 'spk_draft_1',
      sessionId: 'sess_draft_1',
      split: 'TEST',
      speechStyle: 'CLEAN_READ',
    });

    // 1. Before any Gold exists on disk, POST /execute must return NOT_MEASURED cleanly and NOT persist a run
    const noGoldExecRes = await fetch(`${baseUrl}/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ strategies: ['VAD_SEGMENT_ANCHORED'] }),
    });
    assert.equal(noGoldExecRes.status, 200);
    const noGoldPayload = (await noGoldExecRes.json()) as {
      executed: boolean;
      status: string;
      corpusSummary: { approvedGoldCount: number };
    };
    assert.equal(noGoldPayload.executed, false);
    assert.equal(noGoldPayload.status, 'NOT_MEASURED_NO_GOLD_CORPUS_ON_DISK');
    assert.equal(noGoldPayload.corpusSummary.approvedGoldCount, 0);
    assert.equal(registry.getInventory().runs.length, 0);

    // 2. Write a Cursor-edited APPROVED_GOLD annotation JSON directly to disk (with empty goldHistory, as happens in manual Cursor JSON edits)
    const cursorGoldPath = path.join(tmpRoot, 'annotations', `${goldSample.sampleId}.json`);
    const suiteHelper = new HamtaBenchmarkSuite();
    suiteHelper.registerAudioSampleFromWav({
      sampleId: goldSample.sampleId,
      title: goldSample.title,
      category: goldSample.category,
      wavBytes: wavGold,
      transcriptText: goldSample.transcriptText,
      speakerId: goldSample.speakerId,
      sessionId: goldSample.sessionId,
      split: goldSample.split,
    });
    const draftBase = suiteHelper.setSampleAnnotation({
      sampleId: goldSample.sampleId,
      source: 'HUMAN_ANNOTATOR',
      annotatorId: 'human_annotator_cursor',
      words: [
        { word: 'سلام', startSec: 0.15, endSec: 0.55 },
        { word: 'همتا', startSec: 0.70, endSec: 1.15, ambiguous: true, ambiguityNote: 'گفتار مبهم مرزی' },
      ],
    });
    fs.writeFileSync(
      cursorGoldPath,
      JSON.stringify(
        {
          ...draftBase,
          reviewState: 'APPROVED_GOLD',
          reviewerId: 'independent_reviewer_cursor',
          approvedAtIso: '2026-12-08T10:00:00.000Z',
          activeGoldVersion: 1,
          goldHistory: [],
        },
        null,
        2,
      ),
      'utf-8',
    );

    // Also save a Draft annotation on draftSample that MUST remain excluded
    suiteHelper.registerAudioSampleFromWav({
      sampleId: draftSample.sampleId,
      title: draftSample.title,
      category: draftSample.category,
      wavBytes: wavDraft,
      transcriptText: draftSample.transcriptText,
      speakerId: draftSample.speakerId,
      sessionId: draftSample.sessionId,
      split: draftSample.split,
    });
    const excludedDraftRec = suiteHelper.setSampleAnnotation({
      sampleId: draftSample.sampleId,
      source: 'HUMAN_ANNOTATOR',
      annotatorId: 'human_annotator_draft',
      words: [{ word: 'آزمایش', startSec: 0.15, endSec: 0.55 }],
    });
    registry.saveAnnotationRecord(excludedDraftRec);

    const invReady = registry.getInventory();
    assert.equal(invReady.corpusSummary.registeredWavCount, 2);
    assert.equal(invReady.corpusSummary.approvedGoldCount, 1);
    assert.equal(invReady.corpusSummary.draftCount, 1);

    // 3. Execute via POST /execute -> must evaluate ONLY the APPROVED_GOLD sample & exclude Draft + Synthetic
    const execRes = await fetch(`${baseUrl}/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        strategies: ['VAD_SEGMENT_ANCHORED', 'CTC_VITERBI', 'TRANSDUCER_LATTICE'],
      }),
    });
    assert.equal(execRes.status, 200);
    const execPayload = (await execRes.json()) as {
      executed: boolean;
      status: string;
      corpusSummary: { approvedGoldCount: number };
      run: {
        onlyApprovedGoldEnforced: boolean;
        excludedSamplesSummary: { draft: number; syntheticFixture: number };
        sampleRuns: Array<{
          sampleId: string;
          strategyId: string;
          reviewerId?: string;
          approvedAtIso?: string;
          timingProvenanceClass: string;
          report: {
            metrics: { boundaryMaeMs: number | null };
            segmentAnchorEval?: { vadSegmentCount: number; firstSegmentOnsetErrorMs: number | null };
            ambiguousWords: Array<{ word: string; origin: string }>;
          };
        }>;
        strategySummaries: Record<
          string,
          {
            strategyAvailability: string;
            timingProvenanceClass: string;
            sampleCount: number;
            goldSampleCount: number;
            totalAmbiguousWordCount: number;
            meanSegmentOnsetErrorMs: number | null;
          }
        >;
      };
      reports: { csv: string; markdown: string };
    };

    assert.equal(execPayload.executed, true);
    assert.equal(execPayload.status, 'GOLD_CORPUS_PRESENT');
    assert.equal(execPayload.corpusSummary.approvedGoldCount, 1);
    assert.equal(execPayload.run.onlyApprovedGoldEnforced, true);
    assert.equal(execPayload.run.excludedSamplesSummary.draft, 1);
    assert.equal(execPayload.run.excludedSamplesSummary.syntheticFixture, 0);
    assert.equal(execPayload.run.sampleRuns.length, 3);
    assert.ok(execPayload.run.sampleRuns.every((sr) => sr.sampleId === goldSample.sampleId));
    assert.ok(execPayload.run.sampleRuns.every((sr) => sr.reviewerId === 'independent_reviewer_cursor'));
    assert.ok(execPayload.run.sampleRuns.every((sr) => sr.approvedAtIso === '2026-12-08T10:00:00.000Z'));

    const vadEntry = execPayload.run.sampleRuns.find((sr) => sr.strategyId === 'VAD_SEGMENT_ANCHORED')!;
    assert.equal(vadEntry.timingProvenanceClass, 'SEGMENT_ANCHORED_OR_ESTIMATED');
    assert.equal(vadEntry.report.metrics.boundaryMaeMs, null);
    assert.ok(vadEntry.report.segmentAnchorEval);
    assert.ok(vadEntry.report.ambiguousWords.some((w) => w.word === 'همتا' && w.origin === 'HUMAN_GOLD_FLAGGED'));

    assert.equal(execPayload.run.strategySummaries.VAD_SEGMENT_ANCHORED.strategyAvailability, 'RUNNABLE_BASELINE');
    assert.equal(execPayload.run.strategySummaries.CTC_VITERBI.strategyAvailability, 'UNAVAILABLE_MISSING_WEIGHTS');
    assert.equal(execPayload.run.strategySummaries.TRANSDUCER_LATTICE.strategyAvailability, 'UNAVAILABLE_MISSING_WEIGHTS');
    assert.ok(execPayload.reports.csv.includes('independent_reviewer_cursor'));
    assert.ok(execPayload.reports.markdown.includes('Approved Gold Only Enforced**: Yes'));
    assert.equal(registry.getInventory().runs.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});



