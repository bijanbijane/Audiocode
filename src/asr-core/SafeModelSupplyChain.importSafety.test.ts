import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const supplyChainPath = path.join(repoRoot, 'src/asr-core/SafeModelSupplyChain.ts');
const browserStubPath = path.join(repoRoot, 'src/asr-core/SafeModelSupplyChain.browser.ts');

describe('SafeModelSupplyChain browser white-screen regression', () => {
  it('does not evaluate promisify(execFile) at module top level', () => {
    const source = fs.readFileSync(supplyChainPath, 'utf8');
    // Top-level pattern that crashed Staging: const execFileAsync = promisify(execFile);
    assert.equal(
      /^(?:const|let|var)\s+\w+\s*=\s*promisify\s*\(\s*execFile\s*\)/m.test(source),
      false,
      'top-level promisify(execFile) must not exist (causes Vite browser white-screen)',
    );
    assert.match(
      source,
      /function getExecFileAsync\s*\(/,
      'expected lazy getExecFileAsync helper for Node-only extract path',
    );
  });

  it('ships a Cloudflare browser stub without Node child_process imports', async () => {
    const source = fs.readFileSync(browserStubPath, 'utf8');
    assert.equal(/from\s+['"]node:child_process['"]/.test(source), false);
    assert.equal(/from\s+['"]node:util['"]/.test(source), false);
    assert.equal(/\bpromisify\s*\(/.test(source), false);
    assert.match(source, /ALLOWED_MODEL_DOWNLOAD_HOSTS/);
    assert.match(source, /BROWSER_RUNTIME_UNSUPPORTED/);

    const mod = await import(pathToFileURL(browserStubPath).href);
    assert.ok(Array.isArray(mod.ALLOWED_MODEL_DOWNLOAD_HOSTS));
    assert.ok(mod.ALLOWED_MODEL_DOWNLOAD_HOSTS.includes('huggingface.co'));
    await assert.rejects(
      () => mod.extractTarBz2Safe('/tmp/a.tar.bz2', '/tmp/out'),
      /BROWSER_RUNTIME_UNSUPPORTED/,
    );
  });

  it('vite Cloudflare build resolves browser stubs for Node-only ASR modules', () => {
    const viteConfig = fs.readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8');
    assert.match(viteConfig, /SafeModelSupplyChain\.browser\.ts/);
    assert.match(viteConfig, /CoreAudioIngestion\.browser\.ts/);
    assert.match(viteConfig, /LocalSherpaNeuralEngine\.browser\.ts/);
    assert.match(viteConfig, /cloudflareStaticAssetsBuild/);
    assert.match(viteConfig, /audiocode-browser-node-asr-stubs/);
  });

  it('ships a CoreAudioIngestion browser stub without Node child_process imports', async () => {
    const ingestionStubPath = path.join(repoRoot, 'src/asr-core/CoreAudioIngestion.browser.ts');
    const source = fs.readFileSync(ingestionStubPath, 'utf8');
    assert.equal(/from\s+['"]node:child_process['"]/.test(source), false);
    assert.equal(/from\s+['"]node:fs['"]/.test(source), false);
    assert.equal(/execFileSync/.test(source), false);
    assert.match(source, /BROWSER_RUNTIME_UNSUPPORTED/);

    const mod = await import(pathToFileURL(ingestionStubPath).href);
    assert.equal(mod.isFfmpegAvailable(), false);
    assert.throws(
      () => mod.ingestAudioBufferToCanonical16kMono({ bytes: Buffer.alloc(0) }),
      /BROWSER_RUNTIME_UNSUPPORTED/,
    );
  });

  it('ships a LocalSherpaNeuralEngine browser stub that cuts Node child_process graph', () => {
    const sherpaStubPath = path.join(repoRoot, 'src/asr-core/LocalSherpaNeuralEngine.browser.ts');
    const source = fs.readFileSync(sherpaStubPath, 'utf8');
    assert.equal(/from\s+['"]node:child_process['"]/.test(source), false);
    assert.equal(/from\s+['"]node:fs['"]/.test(source), false);
    assert.equal(/Aud13AsyncChildProcess/.test(source), false);
    assert.equal(/StreamingCanonicalAudioIngestion/.test(source), false);
    assert.match(source, /materializeLocalNeuralTranscriptionContractFields/);
    assert.match(source, /BROWSER_RUNTIME_UNSUPPORTED/);
    assert.match(source, /export class LocalSherpaNeuralEngine/);
  });

  it('defers Node os.tmpdir/homedir path defaults out of module scope', () => {
    const streaming = fs.readFileSync(
      path.join(repoRoot, 'src/asr-core/StreamingCanonicalAudioIngestion.ts'),
      'utf8',
    );
    const sherpa = fs.readFileSync(
      path.join(repoRoot, 'src/asr-core/LocalSherpaNeuralEngine.ts'),
      'utf8',
    );
    assert.equal(
      /^(?:const|let|var)\s+\w+\s*=\s*path\.join\(\s*os\.tmpdir\(\)/m.test(streaming),
      false,
    );
    assert.match(streaming, /function getDefaultCanonicalStagingRoot\s*\(/);
    assert.equal(
      /^(?:const|let|var)\s+AVAPARDAZ_HOME\s*=/m.test(sherpa),
      false,
    );
    assert.match(sherpa, /function getDefaultModelSearchDirs\s*\(/);
    assert.match(sherpa, /function getDefaultBinaryCandidates\s*\(/);
  });
});
