import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';

/**
 * WASM-F009 — real browser ORT WASM delivery + compile gates on Staging/local.
 * Persian ASR / InferenceSession with Shenava model remains evidence-gated when
 * the catalogued model is not installed in the browser under test.
 */

const WASM_PATH = '/ort/ort-wasm-simd-threaded.jsep.wasm';
const TRUSTED_JSEP_SHA256 =
  '5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f';
const TRUSTED_JSEP_BYTES = 29_520_971;

test.describe('WASM-F009 SHAHAB ORT WASM runtime', () => {
  test('HTTP decode yields raw WASM; digest matches; WebAssembly.compile succeeds', async ({
    page,
    request,
    baseURL,
  }) => {
    expect(baseURL).toBeTruthy();

    const headersRes = await request.get(WASM_PATH);
    expect(headersRes.ok()).toBeTruthy();
    expect(headersRes.headers()['content-type'] ?? '').toMatch(/application\/wasm/i);
    // Mandate contract: raw representation (no Content-Encoding: gzip on the final body).
    const ce = (headersRes.headers()['content-encoding'] ?? '').toLowerCase();
    expect(ce.includes('gzip')).toBeFalsy();
    // Custom Avapardaz headers exist on Cloudflare Static Assets / Staging; local Vite may omit them.
    const representation = headersRes.headers()['x-avapardaz-wasm-representation'] ?? '';
    if (representation) {
      expect(representation).toBe('raw');
    }

    const body = Buffer.from(await headersRes.body());
    expect(body.subarray(0, 4).equals(Buffer.from([0x00, 0x61, 0x73, 0x6d]))).toBeTruthy();
    expect(body.byteLength).toBe(TRUSTED_JSEP_BYTES);
    const sha = createHash('sha256').update(body).digest('hex');
    expect(sha).toBe(TRUSTED_JSEP_SHA256);
    const headerSha = headersRes.headers()['x-avapardaz-wasm-sha256'] ?? '';
    if (headerSha) {
      expect(headerSha).toBe(TRUSTED_JSEP_SHA256);
    }

    const manifestRes = await request.get('/release-manifest.json');
    const manifestType = (manifestRes.headers()['content-type'] ?? '').toLowerCase();
    if (manifestRes.ok() && manifestType.includes('json')) {
      const manifest = (await manifestRes.json()) as {
        ortRuntimeAssets?: Array<{ logicalPath: string; rawSha256: string; rawBytes: number }>;
        serviceWorkerCacheVersion?: string;
      };
      const jsep = (manifest.ortRuntimeAssets ?? []).find(
        (a) => a.logicalPath === WASM_PATH,
      );
      if (jsep) {
        expect(jsep.rawSha256).toBe(TRUSTED_JSEP_SHA256);
        expect(jsep.rawBytes).toBe(TRUSTED_JSEP_BYTES);
      }
      if (manifest.serviceWorkerCacheVersion) {
        expect(manifest.serviceWorkerCacheVersion).toMatch(/^avapardaz-/);
      }
    }

    await page.goto('/?view=studio', { waitUntil: 'domcontentloaded' });
    const compile = await page.evaluate(async (wasmPath) => {
      const res = await fetch(wasmPath);
      const headers = {
        contentType: res.headers.get('Content-Type'),
        contentEncoding: res.headers.get('Content-Encoding'),
        representation: res.headers.get('X-Avapardaz-Wasm-Representation'),
        sha256: res.headers.get('X-Avapardaz-Wasm-Sha256'),
      };
      const buf = new Uint8Array(await res.arrayBuffer());
      const magic = Array.from(buf.slice(0, 4));
      let compileOk = false;
      let compileError: string | null = null;
      try {
        const mod = await WebAssembly.compile(buf);
        compileOk = Boolean(mod);
      } catch (err) {
        compileError = err instanceof Error ? err.message : String(err);
      }
      return {
        status: res.status,
        headers,
        magic,
        bytes: buf.byteLength,
        compileOk,
        compileError,
      };
    }, WASM_PATH);

    expect(compile.status).toBe(200);
    expect(compile.magic).toEqual([0x00, 0x61, 0x73, 0x6d]);
    expect(compile.bytes).toBe(TRUSTED_JSEP_BYTES);
    expect(compile.compileOk).toBe(true);
    expect(compile.compileError).toBeNull();
  });

  test('OPFS disposable R/W and ORT mjs presence (InferenceSession/ASR evidence-gated)', async ({
    page,
  }) => {
    await page.goto('/?view=studio', { waitUntil: 'domcontentloaded' });
    const report = await page.evaluate(async () => {
      const out: Record<string, unknown> = {};
      out.opfs =
        typeof navigator !== 'undefined' &&
        !!navigator.storage &&
        typeof navigator.storage.getDirectory === 'function';
      if (out.opfs) {
        try {
          const root = await navigator.storage.getDirectory();
          const dir = await root.getDirectoryHandle('avapardaz-f009-probe', { create: true });
          const file = await dir.getFileHandle('probe.bin', { create: true });
          const writable = await file.createWritable();
          await writable.write(new Uint8Array([1, 2, 3, 4]));
          await writable.close();
          const read = await (await file.getFile()).arrayBuffer();
          out.opfsProbeOk = new Uint8Array(read).length === 4;
          await root.removeEntry('avapardaz-f009-probe', { recursive: true });
        } catch (err) {
          out.opfsProbeOk = false;
          out.opfsError = err instanceof Error ? err.message : String(err);
        }
      }
      try {
        const mjs = await fetch('/ort/ort-wasm-simd-threaded.jsep.mjs', { method: 'HEAD' });
        out.ortMjsStatus = mjs.status;
        out.ortMjsOk = mjs.ok;
      } catch (err) {
        out.ortMjsOk = false;
        out.ortMjsError = err instanceof Error ? err.message : String(err);
      }
      // Honest gate: full InferenceSession + Persian ASR require a verified local model.
      out.inferenceSessionStatus = 'BLOCKED_WITHOUT_LOCAL_MODEL';
      out.persianAsrStatus = 'BLOCKED_WITHOUT_LOCAL_MODEL';
      return out;
    });

    expect(report.opfs).toBe(true);
    expect(report.opfsProbeOk).toBe(true);
    expect(report.ortMjsOk).toBe(true);
    expect(report.inferenceSessionStatus).toBe('BLOCKED_WITHOUT_LOCAL_MODEL');
    expect(report.persianAsrStatus).toBe('BLOCKED_WITHOUT_LOCAL_MODEL');
  });
});
