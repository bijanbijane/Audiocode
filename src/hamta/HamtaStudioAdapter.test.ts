import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HamtaAlignmentEngine } from './HamtaAlignmentEngine';
import {
  buildStudioTokensFromHamtaResult,
  mergeShahabAsrTokensWithHamta,
  reconcileUserEditedTokensPreservingAcousticTiming,
} from './HamtaStudioAdapter';
import {
  attributeHamtaResultToSpeakerTurns,
  runHamtaCtcAdapter,
  runHamtaWhisperDtwAdapter,
} from './HamtaAdapters';
import { buildTranscriptSegmentsFromTokens } from '../workflow/StudioWorkflowController';
import {
  exportTranscriptToPraatTextGrid,
  exportTranscriptToSrt,
  exportTranscriptToVtt,
} from '../engine/persianAsrTranscriber';
import { FLICKS_PER_SECOND, type PersianWordToken } from '../contracts/v1_2';

function makeSpeechBurstPcm(durationSec = 2.0, sampleRate = 16000): Float32Array {
  const n = Math.floor(durationSec * sampleRate);
  const pcm = new Float32Array(n);
  const s0 = Math.floor(0.2 * sampleRate);
  const s1 = Math.floor(1.7 * sampleRate);
  for (let i = s0; i < s1; i++) {
    pcm[i] = 0.35 * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
  }
  return pcm;
}

describe('hamta/HamtaStudioAdapter & P0 Studio Honesty Contracts', () => {
  it('segment-only HAMTA output maps to SegmentAnchored Studio tokens with timingValid=false and zero fabricated confidence', () => {
    const engine = new HamtaAlignmentEngine();
    const res = engine.submitAlignment({
      audioId: 'aud-seg-only',
      audioSamples: makeSpeechBurstPcm(2.0, 16000),
      sampleRateHz: 16000,
      transcriptText: 'سلام امروز جلسه داریم',
      transcriptRevisionId: 'rev-seg-1',
      transcriptLayer: 'USER_CORRECTED',
      transcriptOrigin: 'USER_CORRECTED',
    });

    assert.equal(res.backendMode, 'ACOUSTIC_VAD_ANCHORED_SEGMENT');
    const studioTokens = buildStudioTokensFromHamtaResult({
      hamtaResult: res,
      trackId: 'track-1',
      speakerName: 'سارا',
      allowSegmentNavigationMarkers: true,
    });

    assert.equal(studioTokens.length, 4);
    for (const tok of studioTokens) {
      assert.equal(tok.alignmentSource, 'SegmentAnchored');
      assert.equal(tok.alignmentGranularity, 'SEGMENT_LEVEL');
      assert.equal(tok.timingValid, false);
      assert.equal(tok.confidence, 0);
      assert.equal(tok.confidenceAvailable, false);
    }

    const segments = buildTranscriptSegmentsFromTokens(studioTokens, { 'track-1': 'سارا' });
    assert.equal(segments.length, 1);
    assert.equal(segments[0].alignmentQuality, 'SEGMENT_ANCHORED');
    assert.equal(segments[0].alignmentConfidence, null);

    // Praat TextGrid export must reject segment-only tokens
    assert.throws(
      () => exportTranscriptToPraatTextGrid(studioTokens, 2.0),
      /PRAAT_TEXTGRID_REQUIRES_ACOUSTIC_WORD_ALIGNMENT/,
    );

    // SRT/VTT export must refuse approximate tokens without explicit confirmation
    assert.throws(
      () => exportTranscriptToSrt(studioTokens),
      /SUBTITLE_REQUIRES_TIMED_TOKENS_OR_EXPLICIT_CONFIRMATION/,
    );
    const confirmedSrt = exportTranscriptToSrt(studioTokens, {
      allowApproximateSubtitles: true,
    });
    assert.ok(confirmedSrt.includes('سلام امروز جلسه داریم'));
    const confirmedVtt = exportTranscriptToVtt(studioTokens, {
      allowApproximateSubtitles: true,
    });
    assert.ok(confirmedVtt.startsWith('WEBVTT'));
  });

  it('CTC HAMTA output maps to genuine ForcedAlignment Studio tokens with word-level timingValid=true', () => {
    const engine = new HamtaAlignmentEngine();
    const charList = ['<blk>', 'س', 'ل', 'ا', 'م', 'د', 'ن', 'ی', 'ا'];
    const vocab = new Map(charList.map((c, i) => [c, i]));
    const frames: Float32Array[] = [];
    for (let i = 0; i < 4; i++) {
      const fr = new Float32Array(charList.length).fill(-8);
      fr[0] = -0.05;
      frames.push(fr);
    }
    for (const ch of 'سلامدنیا'.split('')) {
      for (let r = 0; r < 3; r++) {
        const fr = new Float32Array(charList.length).fill(-8);
        fr[vocab.get(ch) ?? 0] = -0.05;
        frames.push(fr);
      }
      const blk = new Float32Array(charList.length).fill(-8);
      blk[0] = -0.05;
      frames.push(blk);
    }

    const res = engine.submitAlignment({
      audioId: 'aud-ctc',
      audioSamples: makeSpeechBurstPcm(2.0, 16000),
      sampleRateHz: 16000,
      transcriptText: 'سلام دنیا',
      transcriptRevisionId: 'rev-ctc-1',
      transcriptLayer: 'VERBATIM',
      transcriptOrigin: 'INDEPENDENT_SCRIPT',
      ctcEvidence: {
        frameStrideSec: 0.02,
        blankId: 0,
        charToVocabId: vocab,
        logProbsPerFrame: frames,
        modelId: 'test-ctc',
        modelRevision: '1.0',
      },
    });

    assert.equal(res.backendMode, 'CTC_VITERBI_LOGPROBS');
    const studioTokens = buildStudioTokensFromHamtaResult({
      hamtaResult: res,
      trackId: 'track-1',
      speakerName: 'سارا',
    });

    assert.equal(studioTokens.length, 2);
    assert.equal(studioTokens[0].alignmentSource, 'ForcedAlignment');
    assert.equal(studioTokens[0].alignmentGranularity, 'WORD_LEVEL');
    assert.equal(studioTokens[0].timingValid, true);
    assert.ok(studioTokens[0].range.endFlicks > studioTokens[0].range.startFlicks);

    const textGrid = exportTranscriptToPraatTextGrid(studioTokens, 2.0);
    assert.ok(textGrid.includes('ooTextFile'));
    assert.ok(textGrid.includes('text = "سلام"'));
  });

  it('mergeShahabAsrTokensWithHamta preserves SHAHAB ASR word timings when HAMTA only has VAD segment anchoring', () => {
    const engine = new HamtaAlignmentEngine();
    const vadRes = engine.submitAlignment({
      audioId: 'aud-shahab',
      audioSamples: makeSpeechBurstPcm(2.0, 16000),
      sampleRateHz: 16000,
      transcriptText: 'سلام دنیا',
      transcriptRevisionId: 'rev-shahab-1',
      transcriptLayer: 'VERBATIM',
      transcriptOrigin: 'SHAHAB_ASR',
    });
    const shahabTokens: PersianWordToken[] = [
      {
        id: 's1',
        trackId: 'track-1',
        speakerName: 'سارا',
        originalText: 'سلام',
        normalizedText: 'سلام',
        displayText: 'سلام',
        range: { startFlicks: Math.round(0.25 * FLICKS_PER_SECOND), endFlicks: Math.round(0.65 * FLICKS_PER_SECOND) },
        confidence: 0.91,
        alignmentSource: 'ASR',
      },
      {
        id: 's2',
        trackId: 'track-1',
        speakerName: 'سارا',
        originalText: 'دنیا',
        normalizedText: 'دنیا',
        displayText: 'دنیا',
        range: { startFlicks: Math.round(0.75 * FLICKS_PER_SECOND), endFlicks: Math.round(1.25 * FLICKS_PER_SECOND) },
        confidence: 0.92,
        alignmentSource: 'ASR',
      },
    ];

    const merged = mergeShahabAsrTokensWithHamta({
      shahabTokens,
      hamtaResult: vadRes,
    });
    assert.equal(merged.length, 2);
    assert.equal(merged[0].range.startFlicks, shahabTokens[0].range.startFlicks);
    assert.equal(merged[0].alignmentSource, 'ASR');
    assert.ok(merged[0].alignmentProvenance?.includes('SHAHAB_ASR+HAMTA:'));
  });

  it('HamtaAdapters bridges CTC, Whisper DTW (SentencePiece), and SpeakerTurnAttribution without SNAPPING unaligned tokens', () => {
    const pcm = makeSpeechBurstPcm(2.0, 16000);
    const charList = ['<blk>', 'س', 'ل', 'ا', 'م'];
    const vocab = new Map(charList.map((c, i) => [c, i]));
    const frames = [0, 1, 2, 3, 4, 0, 0].map((id) => {
      const f = new Float32Array(charList.length).fill(-8);
      f[id] = -0.05;
      return f;
    });

    const ctcRes = runHamtaCtcAdapter({
      audioId: 'adapter-ctc',
      audioSamples: pcm,
      sampleRateHz: 16000,
      transcriptText: 'سلام خزش',
      transcriptRevisionId: 'rev_ad_1',
      transcriptLayer: 'INDEPENDENT_SCRIPT',
      transcriptOrigin: 'INDEPENDENT_SCRIPT',
      ctcEvidence: {
        frameStrideSec: 0.02,
        blankId: 0,
        charToVocabId: vocab,
        logProbsPerFrame: frames,
        modelId: 'test-ctc',
        modelRevision: '1.0',
      },
    });
    assert.equal(ctcRes.engineId, 'HAMTA');
    assert.equal(ctcRes.words[0].status, 'ALIGNED');
    assert.equal(ctcRes.words[1].status, 'UNALIGNED');

    const spkAttr = attributeHamtaResultToSpeakerTurns({
      hamtaResult: ctcRes,
      speakerSegments: [
        {
          segmentId: 'seg_spk_1',
          trackId: 'track-1',
          speakerId: 'SPEAKER_1',
          classification: 'PRIMARY_SPEECH',
          range: { start: 0, end: 2 * FLICKS_PER_SECOND },
          confidence: 0.95,
          manuallyVerifiedByUser: false,
        },
      ],
    });
    assert.equal(spkAttr.attributedTokens[0].assignedSpeakerId, 'SPEAKER_1');
    assert.equal(spkAttr.attributedTokens[1].assignedSpeakerId, 'UNKNOWN_SPEAKER');
    assert.equal(spkAttr.attributedTokens[1].attributionConfidence, 0);

    const head = new Float32Array(2 * 100).fill(0.01);
    for (let f = 10; f < 30; f++) head[0 * 100 + f] = 0.9;
    for (let f = 45; f < 75; f++) head[1 * 100 + f] = 0.9;
    const dtwRes = runHamtaWhisperDtwAdapter({
      audioId: 'adapter-dtw',
      audioSamples16k: pcm,
      transcriptText: 'سلام دنیا',
      transcriptRevisionId: 'rev_dtw_1',
      transcriptLayer: 'VERBATIM',
      transcriptOrigin: 'SHAHAB_ASR',
      tokens: [
        { tokenId: 1, decodedUtf8Piece: '\u2581سلام', probability: 0.95 },
        { tokenId: 2, decodedUtf8Piece: '\u2581دنیا', probability: 0.91 },
      ],
      crossAttentionHeads: [head],
      totalEncoderFramesPerRow: 100,
      medianFilterWidth: 3,
    });
    assert.equal(dtwRes.backendMode, 'TRANSDUCER_TOKEN_EMISSION_LATTICE');
    assert.equal(dtwRes.confidenceSummary?.confidenceTier, 'LOW_OR_DEGRADED');
    assert.ok(dtwRes.words[0].acousticRange !== null);
    assert.ok(dtwRes.words[1].acousticRange !== null);
  });

  it('reconcileUserEditedTokensPreservingAcousticTiming preserves timing on ZWNJ/orthographic edits and invalidates substantive lexical edits', () => {
    const baseTokens: PersianWordToken[] = [
      {
        id: 't1',
        trackId: 'track-1',
        speakerName: 'سارا',
        originalText: 'میروم',
        normalizedText: 'میروم',
        displayText: 'میروم',
        range: { startFlicks: 100_000, endFlicks: 200_000 },
        confidence: 0.92,
        confidenceAvailable: true,
        timingValid: true,
        alignmentSource: 'ForcedAlignment',
        alignmentGranularity: 'WORD_LEVEL',
        alignmentStatus: 'ALIGNED',
        alignmentPrecision: 'ctc_frame_aligned',
        alignmentProvenance: 'HAMTA:CTC_VITERBI_LOGPROBS',
      },
      {
        id: 't2',
        trackId: 'track-1',
        speakerName: 'سارا',
        originalText: 'کتاب',
        normalizedText: 'کتاب',
        displayText: 'کتاب',
        range: { startFlicks: 220_000, endFlicks: 360_000 },
        confidence: 0.88,
        confidenceAvailable: true,
        timingValid: true,
        alignmentSource: 'ForcedAlignment',
        alignmentGranularity: 'WORD_LEVEL',
        alignmentStatus: 'ALIGNED',
        alignmentPrecision: 'ctc_frame_aligned',
        alignmentProvenance: 'HAMTA:CTC_VITERBI_LOGPROBS',
      },
    ];

    const updatedTokens: PersianWordToken[] = [
      { ...baseTokens[0], displayText: 'می‌روم' }, // pure ZWNJ edit
      { ...baseTokens[1], displayText: 'دفترچه' }, // substantive lexical edit
    ];

    const reconciled = reconcileUserEditedTokensPreservingAcousticTiming({
      previousTokens: baseTokens,
      updatedTokens,
    });

    assert.deepEqual(reconciled.preservedOrthographicIds, ['t1']);
    assert.deepEqual(reconciled.invalidatedTokenIds, ['t2']);

    assert.equal(reconciled.tokens[0].timingValid, true);
    assert.equal(reconciled.tokens[0].confidence, 0.92);
    assert.ok(reconciled.tokens[0].alignmentProvenance?.includes('ORTHOGRAPHIC_EDIT'));

    assert.equal(reconciled.tokens[1].timingValid, false);
    assert.equal(reconciled.tokens[1].confidence, 0);
    assert.equal(reconciled.tokens[1].confidenceAvailable, false);
    assert.equal(reconciled.tokens[1].alignmentPrecision, 'missing');
    assert.equal(reconciled.tokens[1].alignmentProvenance, 'USER_EDITED_NEEDS_REALIGNMENT');

    // Mixed TextGrid export excludes non-acoustic token from `words` tier while emitting `alignment_status` tier
    const mixedGrid = exportTranscriptToPraatTextGrid(reconciled.tokens, 2.0);
    assert.ok(mixedGrid.includes('name = "words"'));
    assert.ok(mixedGrid.includes('name = "alignment_status"'));
    const wordsTierSection = mixedGrid.split('name = "alignment_status"')[0];
    assert.ok(wordsTierSection.includes('text = "می‌روم"'));
    assert.ok(!wordsTierSection.includes('دفترچه'), 'Non-acoustic edited word must be omitted from words tier');
    assert.ok(mixedGrid.includes('text = "UNALIGNED_EXCLUDED_FROM_WORDS"'));
  });
});


