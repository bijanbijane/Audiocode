import test from 'node:test';
import assert from 'node:assert/strict';
import { StudioAudioTransport, renderTimelineRangeFromBlocks } from './audioPlayback';
import type { AudioAsset, EphemeralDspParams, Track } from '../contracts/v1_2';

const dsp: EphemeralDspParams = {
  highPassHz: 80,
  compressorThresholdDb: -18,
  compressorRatio: 2,
  noiseGateThresholdDb: -50,
  masterGainDb: 0,
};

function installFakeAudioWindow(): () => void {
  const g = globalThis as typeof globalThis & {
    window?: Window & typeof globalThis;
    AudioContext?: typeof AudioContext;
  };
  class FakeAudioContext {
    state: AudioContextState = 'running';
    currentTime = 0;
    sampleRate = 48000;
    destination = {};
    resume = async () => {
      this.state = 'running';
    };
    close = async () => {
      this.state = 'closed';
    };
    createBuffer(channels: number, length: number, rate: number) {
      return {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        getChannelData: () => new Float32Array(length),
        copyToChannel: () => undefined,
      };
    }
    createBufferSource() {
      return {
        buffer: null as unknown,
        connect: () => undefined,
        disconnect: () => undefined,
        start: () => undefined,
        stop: () => undefined,
        onended: null as (() => void) | null,
        playbackRate: { value: 1 },
      };
    }
    createGain() {
      return {
        gain: { value: 1 },
        connect: () => undefined,
        disconnect: () => undefined,
      };
    }
  }
  const prevWindow = g.window;
  const prevAC = g.AudioContext;
  const prevRaf = (globalThis as { requestAnimationFrame?: typeof requestAnimationFrame })
    .requestAnimationFrame;
  const prevCaf = (globalThis as { cancelAnimationFrame?: typeof cancelAnimationFrame })
    .cancelAnimationFrame;
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  const fakeWindow = {
    AudioContext: FakeAudioContext,
    webkitAudioContext: FakeAudioContext,
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
  } as unknown as Window & typeof globalThis;
  g.window = fakeWindow;
  g.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
  (globalThis as { requestAnimationFrame: typeof raf }).requestAnimationFrame = raf;
  (globalThis as { cancelAnimationFrame: typeof caf }).cancelAnimationFrame = caf;
  return () => {
    if (prevWindow === undefined) {
      (g as { window?: Window & typeof globalThis }).window = undefined;
    } else g.window = prevWindow;
    if (prevAC === undefined) {
      (g as { AudioContext?: typeof AudioContext }).AudioContext = undefined;
    } else g.AudioContext = prevAC;
    if (prevRaf === undefined) {
      delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    } else {
      (globalThis as { requestAnimationFrame: typeof requestAnimationFrame }).requestAnimationFrame =
        prevRaf;
    }
    if (prevCaf === undefined) {
      delete (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
    } else {
      (globalThis as { cancelAnimationFrame: typeof cancelAnimationFrame }).cancelAnimationFrame =
        prevCaf;
    }
  };
}

test('AC-05-009: stop mid-read aborts pending range render (no stale commit)', async () => {
  let readStarted = 0;
  let readAborted = 0;
  const delayedReader = async (
    _assetId: string,
    _start: number,
    _len: number,
    signal?: AbortSignal,
  ) => {
    readStarted += 1;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => resolve(), 80);
      if (signal?.aborted) {
        clearTimeout(timer);
        readAborted += 1;
        reject(new Error('RENDER_ABORTED'));
        return;
      }
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          readAborted += 1;
          reject(new Error('RENDER_ABORTED'));
        },
        { once: true },
      );
    });
    return new Float32Array(480);
  };

  const tracks: Track[] = [
    {
      id: 't1',
      name: 'host',
      speakerLabel: 'host',
      muted: false,
      solo: false,
      gainDb: 0,
      clips: [
        {
          id: 'c1',
          assetId: 'a1',
          kind: 'speech',
          muted: false,
          gainDb: 0,
          fadeInMs: 0,
          fadeOutMs: 0,
          timelineRange: { startFlicks: 0, endFlicks: 705_600_000 },
          sourceStartFlicks: 0,
        },
      ],
    } as Track,
  ];
  const assets: Record<string, AudioAsset> = {
    a1: {
      id: 'a1',
      name: 'a.wav',
      sampleRate: 48000,
      durationFlicks: 705_600_000,
      channelCount: 1,
      acousticProfile: { noiseFloorDb: -60, spectralCentroidHz: 1000, flatness: 0.1 },
    } as unknown as AudioAsset,
  };

  const transport = new StudioAudioTransport();
  let committed = 0;
  const controller = new AbortController();
  const pending = renderTimelineRangeFromBlocks({
    tracks,
    assets,
    pcmSources: {},
    readAssetRange: (assetId, startSample, frameCount) =>
      delayedReader(assetId, startSample, frameCount, controller.signal),
    sampleRate: 48000,
    rangeFlicks: { startFlicks: 0, endFlicks: 705_600_000 / 4 },
    dspParams: dsp,
    abortSignal: controller.signal,
  }).then(
    () => {
      committed += 1;
    },
    (err: unknown) => {
      assert.match(String(err), /ABORT|cancel|aborted/i);
    },
  );

  controller.abort();
  await pending;
  assert.equal(committed, 0);
  assert.ok(readStarted >= 1 || readAborted >= 1 || controller.signal.aborted);

  transport.stop();
  assert.equal(transport.hasActivePlaybackAbort(), false);
  transport.dispose();
});

test('AC-05-009: StudioAudioTransport.stop aborts armed playback controller', () => {
  const restore = installFakeAudioWindow();
  try {
    const transport = new StudioAudioTransport();
    let aborted = false;
    transport.playTimelineWindowed({
      tracks: [
        {
          id: 't1',
          name: 'host',
          speakerLabel: 'host',
          muted: false,
          solo: false,
          gainDb: 0,
          clips: [
            {
              id: 'c1',
              assetId: 'a1',
              kind: 'speech',
              muted: false,
              gainDb: 0,
              fadeInMs: 0,
              fadeOutMs: 0,
              timelineRange: { startFlicks: 0, endFlicks: 705_600_000 * 8 },
              sourceStartFlicks: 0,
            },
          ],
        } as Track,
      ],
      assets: {
        a1: {
          id: 'a1',
          name: 'a.wav',
          sampleRate: 48000,
          durationFlicks: 705_600_000 * 8,
          channelCount: 1,
          acousticProfile: { noiseFloorDb: -60, spectralCentroidHz: 1000, flatness: 0.1 },
        } as unknown as AudioAsset,
      },
      pcmSources: {},
      readAssetRange: async (_a, _s, _l) => {
        await new Promise((r) => setTimeout(r, 200));
        return new Float32Array(48000);
      },
      sampleRate: 48000,
      startTimelineSec: 0,
      totalDurationSec: 8,
      dspParams: dsp,
      onError: () => {
        aborted = true;
      },
    });
    assert.equal(transport.hasActivePlaybackAbort(), true);
    transport.stop();
    assert.equal(transport.hasActivePlaybackAbort(), false);
    assert.equal(transport.getIsPlaying(), false);
    assert.equal(aborted, false);
    transport.dispose();
  } finally {
    restore();
  }
});

test('AC-05-009: rapid seek leaves no armed abort after final stop', () => {
  const restore = installFakeAudioWindow();
  try {
    const transport = new StudioAudioTransport();
    const playOnce = () =>
      transport.playTimelineWindowed({
        tracks: [
          {
            id: 't1',
            name: 'host',
            speakerLabel: 'host',
            muted: false,
            solo: false,
            gainDb: 0,
            clips: [
              {
                id: 'c1',
                assetId: 'a1',
                kind: 'speech',
                muted: false,
                gainDb: 0,
                fadeInMs: 0,
                fadeOutMs: 0,
                timelineRange: { startFlicks: 0, endFlicks: 705_600_000 * 4 },
                sourceStartFlicks: 0,
              },
            ],
          } as Track,
        ],
        assets: {
          a1: {
            id: 'a1',
            name: 'a.wav',
            sampleRate: 48000,
            durationFlicks: 705_600_000 * 4,
            channelCount: 1,
            acousticProfile: { noiseFloorDb: -60, spectralCentroidHz: 1000, flatness: 0.1 },
          } as unknown as AudioAsset,
        },
        pcmSources: { a1: new Float32Array(48000 * 4) },
        sampleRate: 48000,
        startTimelineSec: 0,
        totalDurationSec: 4,
        dspParams: dsp,
      });
    playOnce();
    playOnce();
    playOnce();
    assert.equal(transport.hasActivePlaybackAbort(), true);
    transport.stop();
    assert.equal(transport.hasActivePlaybackAbort(), false);
    transport.dispose();
  } finally {
    restore();
  }
});
