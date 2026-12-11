import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { TimeMath, type SampleRate } from '../../contracts/timebase.contract';
import { PersianTextNormalizer } from '../PersianTextNormalizer';
import { SpeechEventEngine } from '../speech-events/SpeechEventEngine';
import { EditDecisionEngine } from './EditDecisionEngine';
import { PERSIAN_ENGINE_III_SMOKE_CASES } from './fixtures/persianEngineIiiSmokeCases';

const SAMPLE_RATE: SampleRate = 16000;

function sha256Float32(pcm: Float32Array): string {
  return crypto
    .createHash('sha256')
    .update(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength))
    .digest('hex');
}

function makeSineSpeechPcm(
  durationSec: number,
  speechSpansSec: readonly { readonly startSec: number; readonly endSec: number }[],
): Float32Array {
  const totalSamples = Math.round(durationSec * SAMPLE_RATE);
  const pcm = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    pcm[i] = Math.sin((2 * Math.PI * 63 * i) / SAMPLE_RATE) * 0.0008;
  }
  for (const span of speechSpansSec) {
    const startIdx = Math.max(0, Math.floor(span.startSec * SAMPLE_RATE));
    const endIdx = Math.min(totalSamples, Math.floor(span.endSec * SAMPLE_RATE));
    for (let i = startIdx; i < endIdx; i++) {
      const t = i / SAMPLE_RATE;
      pcm[i] =
        0.28 * (0.65 * Math.sin(2 * Math.PI * 195 * t) + 0.35 * Math.sin(2 * Math.PI * 410 * t));
    }
  }
  return pcm;
}

for (const smoke of PERSIAN_ENGINE_III_SMOKE_CASES) {
  test(`Persian Engine III smoke: ${smoke.id}`, async () => {
    const tokens = smoke.tokens.map((it) =>
      PersianTextNormalizer.createToken({
        tokenId: it.id,
        trackId: 'track-main',
        originalText: it.text,
        startFlicks: TimeMath.secondsToFlicks(it.startSec),
        endFlicks: TimeMath.secondsToFlicks(it.endSec),
        confidence: 0.93,
        alignmentPrecision: 'model_timestamps',
      }),
    );
    const pcm = makeSineSpeechPcm(smoke.durationSec, smoke.speechSpansSec);
    const hash = sha256Float32(pcm);

    const res = await SpeechEventEngine.analyzeRecording({
      trackId: 'track-main',
      sampleRate: SAMPLE_RATE,
      totalSamples: pcm.length,
      pcmMono: pcm,
      tokens,
      vadProvider: null,
    });

    const hit = smoke.expectEventCategories.some((cat) =>
      res.events.some((e) => e.category === cat),
    );
    assert.equal(
      hit,
      true,
      `${smoke.id}: expected one of [${smoke.expectEventCategories.join(', ')}] in ${res.events
        .map((e) => e.category)
        .join('|')}`,
    );

    if (smoke.expectEdlOperations && smoke.expectEdlOperations.length > 0) {
      const edl = await EditDecisionEngine.generateEdl({
        context: {
          projectId: `smoke-${smoke.id}`,
          sourceAudioId: `aud-${smoke.id}`,
          sourceAudioHash: hash,
          transcriptVersion: `tr-${smoke.id}`,
          sampleRate: SAMPLE_RATE,
          totalSourceSamples: pcm.length,
        },
        events: res.events,
        tokens,
      });
      const ops = new Set(edl.proposals.map((p) => p.operation));
      const opHit = smoke.expectEdlOperations.some((op) => ops.has(op as never));
      assert.equal(
        opHit,
        true,
        `${smoke.id}: expected one of [${smoke.expectEdlOperations.join(', ')}] in [${[
          ...ops,
        ].join(', ')}]`,
      );
    }
  });
}
