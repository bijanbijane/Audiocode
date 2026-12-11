import test from 'node:test';
import assert from 'node:assert/strict';
import { runFfmpegAsync } from './AsyncFfmpegDecode';

test('AC-07-005: AbortSignal terminates async child (stub binary)', async () => {
  const ac = new AbortController();
  const started = runFfmpegAsync({
    ffmpegBinary: process.execPath,
    args: ['-e', 'setTimeout(()=>{}, 30000)'],
    signal: ac.signal,
    timeoutMs: 15_000,
  });
  setTimeout(() => ac.abort(), 50);
  await assert.rejects(started, /TRANSCRIPTION_CANCELLED|FFMPEG_EXIT|abort/i);
});

test('AC-07-005: timeout watchdog fires', async () => {
  await assert.rejects(
    runFfmpegAsync({
      ffmpegBinary: process.execPath,
      args: ['-e', 'setTimeout(()=>{}, 30000)'],
      timeoutMs: 200,
    }),
    /FFMPEG_TIMEOUT/i,
  );
});
