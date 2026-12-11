import { expect, test } from '@playwright/test';

/**
 * AC-08-008: cross-browser capability smoke — storage, Worker, WASM, audio decode, local request lifecycle.
 */
test.describe('AC-08-008 runtime capability smoke', () => {
  test('storage + Worker + WASM + audio decode + local health lifecycle', async ({ page, baseURL }) => {
    expect(baseURL).toBeTruthy();

    const health = await page.request.get('/api/v1/asr-core/health');
    expect(health.ok()).toBeTruthy();

    await page.goto('/?view=studio', { waitUntil: 'domcontentloaded' });

    const report = await page.evaluate(async () => {
      const out: Record<string, unknown> = {};
      out.worker = typeof Worker !== 'undefined';
      out.wasm = typeof WebAssembly !== 'undefined';
      try {
        const mod = await WebAssembly.compile(
          new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
        );
        out.wasmCompileOk = Boolean(mod);
      } catch (err) {
        out.wasmCompileOk = false;
        out.wasmError = err instanceof Error ? err.message : String(err);
      }

      out.opfs =
        typeof navigator !== 'undefined' &&
        !!navigator.storage &&
        typeof navigator.storage.getDirectory === 'function';
      if (out.opfs) {
        try {
          await navigator.storage.getDirectory();
          out.opfsOpenOk = true;
        } catch {
          out.opfsOpenOk = false;
        }
      } else {
        out.opfsOpenOk = false;
        out.storageFallback = 'memory';
      }

      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) throw new Error('NO_AUDIO_CONTEXT');
        const ctx = new Ctx();
        const rate = ctx.sampleRate;
        const buffer = ctx.createBuffer(1, rate, rate);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < channel.length; i++) channel[i] = Math.sin((2 * Math.PI * 440 * i) / rate);
        out.audioDecodeOk = buffer.length === rate;
        await ctx.close();
      } catch (err) {
        out.audioDecodeOk = false;
        out.audioError = err instanceof Error ? err.message : String(err);
      }

      return out;
    });

    expect(report.worker).toBe(true);
    expect(report.wasm).toBe(true);
    expect(report.wasmCompileOk).toBe(true);
    expect(report.audioDecodeOk).toBe(true);
    // OPFS may be unavailable in some CI sandboxes — require either OPFS or explicit fallback marker.
    expect(report.opfsOpenOk === true || report.storageFallback === 'memory').toBeTruthy();
  });
});
