import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyHamtaToAsrTokens } from './applyHamtaToAsrTokens.ts';
import type { PersianWordToken } from '../contracts/v1_2.ts';

function token(overrides: Partial<PersianWordToken> = {}): PersianWordToken {
  return {
    id: 'tok_1',
    trackId: 'track_1',
    speakerName: 'گوینده ۱',
    displayText: 'سلام',
    startFlick: 0n,
    endFlick: 1_000_000n,
    confidence: 0.9,
    ...overrides,
  } as PersianWordToken;
}

test('primary HAMTA path rejects Date.now surrogate when registry port is wired', async () => {
  await assert.rejects(
    () =>
      applyHamtaToAsrTokens({
        audioId: 'audio_1',
        pcm: new Float32Array(1600),
        sampleRateHz: 16000,
        shahabTokens: [token()],
        transcriptRevisionId: `shahab_local_studio_${Date.now()}`,
        asrRuntimeProvider: 'BROWSER_ONNX',
        workflow: {
          alignTrackWithHamta: async () => {
            throw new Error('align must not run');
          },
          ensureTranscriptVersionForAlignment: () => null,
        },
      }),
    /HAMTA_TRANSCRIPT_REVISION_REQUIRED/,
  );
});

test('primary HAMTA path binds registry transcript revision and preserves tokens on failure', async () => {
  const tokens = [token({ id: 'tok_a' }), token({ id: 'tok_b', displayText: 'دنیا' })];
  let seenRevision: string | null = null;

  const outcome = await applyHamtaToAsrTokens({
    audioId: 'audio_1',
    pcm: new Float32Array(1600),
    sampleRateHz: 16000,
    shahabTokens: tokens,
    asrRuntimeProvider: 'BROWSER_ONNX',
    workflow: {
      ensureTranscriptVersionForAlignment: () => ({ versionId: 'tr_raw_studio_1' }),
      alignTrackWithHamta: async (params) => {
        seenRevision = params.request.transcriptRevisionId;
        return {
          ok: false,
          cancelled: false,
          tokens: [],
          result: null,
          errorMessage: 'ALIGN_FAILED_TEST',
        };
      },
    },
  });

  assert.equal(seenRevision, 'tr_raw_studio_1');
  assert.equal(outcome.transcriptRevisionId, 'tr_raw_studio_1');
  assert.equal(outcome.hamta.ok, false);
  assert.equal(outcome.hamta.status, 'FAILED');
  assert.equal(outcome.tokens.length, 2);
  assert.equal(outcome.tokens[0].id, 'tok_a');
  assert.equal(outcome.tokens[1].displayText, 'دنیا');
});

test('primary HAMTA path uses ensured registry id over fabricated client surrogate', async () => {
  let seenRevision: string | null = null;
  const outcome = await applyHamtaToAsrTokens({
    audioId: 'audio_1',
    pcm: new Float32Array(16),
    sampleRateHz: 16000,
    shahabTokens: [token()],
    transcriptRevisionId: 'shahab_studio_999',
    asrRuntimeProvider: 'BROWSER_ONNX',
    workflow: {
      ensureTranscriptVersionForAlignment: () => ({ versionId: 'tr_v2_bound' }),
      alignTrackWithHamta: async (params) => {
        seenRevision = params.request.transcriptRevisionId;
        return {
          ok: true,
          cancelled: false,
          preservedPreviousTiming: true,
          tokens: [token({ displayText: 'سلام' })],
          result: {
            effectiveGranularity: 'SEGMENT_LEVEL',
          } as never,
        };
      },
    },
  });

  assert.equal(seenRevision, 'tr_v2_bound');
  assert.equal(outcome.transcriptRevisionId, 'tr_v2_bound');
  assert.equal(outcome.hamta.status, 'DEGRADED');
  assert.equal(outcome.hamta.ok, true);
});
