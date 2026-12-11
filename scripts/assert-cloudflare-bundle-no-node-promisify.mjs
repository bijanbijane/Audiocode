#!/usr/bin/env node
/**
 * Regression guard for Staging white-screen:
 * Vite stubs node:util/node:child_process as {} in the browser build.
 * Any import-time promisify(execFile) evaluation crashes before React mounts.
 *
 * Fails if dist-cloudflare main entry JS still contains a module-scope
 * promisify(...execFile...) evaluation pattern, or still embeds the Node
 * SafeModelSupplyChain Python tar extractor script (proves Node module leaked).
 */
import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve(process.cwd(), 'dist-cloudflare');
const assetsDir = path.join(distDir, 'assets');
const indexHtmlPath = path.join(distDir, 'index.html');

if (!fs.existsSync(indexHtmlPath)) {
  console.error('FAIL: dist-cloudflare/index.html missing — run npm run build:cloudflare first');
  process.exit(1);
}

const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
const scriptMatch = indexHtml.match(/src="(\/assets\/index-[^"]+\.js)"/);
if (!scriptMatch) {
  console.error('FAIL: could not locate main /assets/index-*.js entry in index.html');
  process.exit(1);
}

const entryRel = scriptMatch[1].replace(/^\//, '');
const entryPath = path.join(distDir, entryRel);
if (!fs.existsSync(entryPath)) {
  console.error(`FAIL: entry bundle missing: ${entryRel}`);
  process.exit(1);
}

const source = fs.readFileSync(entryPath, 'utf8');
const failures = [];

// Minified form observed on Staging: (0,fv.promisify)(fv.execFile)
const promisifyExecFile =
  /\.promisify\)\s*\(\s*[^)]*\.execFile\b|\.promisify\(\s*[^)]*execFile\b|promisify\([^)]*execFile/;
if (promisifyExecFile.test(source)) {
  failures.push('main entry still evaluates promisify(...execFile...) in the browser bundle');
}

// Observed follow-on white-screen: os.tmpdir()/homedir() evaluated at module scope.
const tmpdirHomedirEval =
  /\.default\.join\(\s*[^)]*\.default\.tmpdir\(\)|\.tmpdir\(\)\s*,\s*[`'"]avapardaz-native-asr-canonical|path\.join\(\s*os\.tmpdir\(\)|path\.join\(\s*os\.homedir\(\)/;
if (tmpdirHomedirEval.test(source)) {
  failures.push('main entry still evaluates os.tmpdir()/homedir() at module scope in the browser bundle');
}

// Real Node extractor embeds this Python script; browser stub must not.
if (source.includes('SAFE_TAR_BZ2_PYTHON_SCRIPT') || source.includes('tarfile.open(archive_path')) {
  failures.push('Node SafeModelSupplyChain tar extractor leaked into Cloudflare browser bundle');
}

if (source.includes('BROWSER_RUNTIME_UNSUPPORTED') === false) {
  // Soft signal: stub may minify away the string if unused; only warn via assets scan.
  const browserStubMarker = 'BROWSER_RUNTIME_UNSUPPORTED';
  let stubPresent = source.includes(browserStubMarker);
  if (!stubPresent && fs.existsSync(assetsDir)) {
    for (const name of fs.readdirSync(assetsDir)) {
      if (!name.endsWith('.js')) continue;
      const chunk = fs.readFileSync(path.join(assetsDir, name), 'utf8');
      if (chunk.includes(browserStubMarker)) {
        stubPresent = true;
        break;
      }
    }
  }
  if (!stubPresent) {
    console.warn(
      'WARN: BROWSER_RUNTIME_UNSUPPORTED marker not found in assets (acceptable if unused/minified away)',
    );
  }
}

if (failures.length > 0) {
  console.error('FAIL: Cloudflare browser bundle guard');
  for (const f of failures) console.error(` - ${f}`);
  console.error(`Entry: ${entryRel} (${source.length} bytes)`);
  process.exit(1);
}

console.log(`PASS: Cloudflare browser bundle guard OK (${entryRel})`);
