import crypto from 'crypto';
import {execFileSync} from 'node:child_process';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {gzipSync} from 'node:zlib';
import {defineConfig} from 'vite';

function collectDistAssets(baseDir: string, currentDir: string): Array<{path: string; bytes: number; sha256: string}> {
  const results: Array<{path: string; bytes: number; sha256: string}> = [];
  if (!fs.existsSync(currentDir)) return results;
  for (const entry of fs.readdirSync(currentDir, {withFileTypes: true})) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectDistAssets(baseDir, fullPath));
    } else if (entry.isFile() && entry.name !== 'release-manifest.json') {
      const buf = fs.readFileSync(fullPath);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      const rel = '/' + path.relative(baseDir, fullPath).split(path.sep).join('/');
      results.push({path: rel, bytes: buf.byteLength, sha256});
    }
  }
  return results.sort((a, b) => a.path.localeCompare(b.path));
}


function findLocalModelWeights(baseDir: string, currentDir: string): string[] {
  const violations: string[] = [];
  if (!fs.existsSync(currentDir)) return violations;
  const modelWeightExtension = /\.(onnx|gguf|ggml|safetensors|pt|pth|ckpt|tflite|pb|h5|mlmodel)(\.data)?$/i;
  const modelDirectoryBinary = /\.(model|zip|tar|gz)$/i;
  const genericModelBinary = /\.(bin|data)$/i;
  const modelNamedBinary = /(^|\/)[^/]*(model|weights?)[^/]*\.(bin|data|zip|tar|gz)$/i;
  for (const entry of fs.readdirSync(currentDir, {withFileTypes: true})) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      violations.push(...findLocalModelWeights(baseDir, fullPath));
    } else if (entry.isFile()) {
      const relativePath = path.relative(baseDir, fullPath).split(path.sep).join('/');
      const isInsideModelDirectory = /(^|\/)(models?|weights?)(\/|$)/i.test(relativePath);
      if (
        modelWeightExtension.test(relativePath) ||
        genericModelBinary.test(relativePath) ||
        (isInsideModelDirectory && modelDirectoryBinary.test(relativePath)) ||
        modelNamedBinary.test(relativePath)
      ) {
        violations.push(relativePath);
      }
    }
  }
  return violations.sort((a, b) => a.localeCompare(b));
}

export default defineConfig(({mode}) => {
  // In separate mode, the browser UI runs on its own Vite origin while API
  // requests are reverse-proxied to the independently running local/API server.
  // Keep this disabled in the legacy embedded-Vite mode to prevent proxy loops.
  const cloudflareStaticAssetsBuild = process.env.AUDIOCODE_CLOUDFLARE_STATIC_ASSETS === 'true';
  let resolvedBuildOutDir = path.resolve(__dirname, cloudflareStaticAssetsBuild ? 'dist-cloudflare' : 'dist');
  const apiProxy = mode === 'separate'
    ? {
        '/api': {
          target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3000',
          changeOrigin: false,
        },
        '/v1': {
          target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3000',
          changeOrigin: false,
        },
        // The Fastify/PostgreSQL platform API gets a dedicated prefix.
        // Strip only this prefix; legacy /api and /v1 continue going to Express.
        '/platform-api': {
          target: process.env.PLATFORM_API_PROXY_TARGET ?? 'http://127.0.0.1:4000',
          changeOrigin: false,
          rewrite: (requestPath: string) => requestPath.replace(/^\/platform-api/, ''),
        },
      }
    : undefined;

  return {
    plugins: [
      react(),
      tailwindcss(),
      // Browser SPA (local Vite + Cloudflare): force stubs for Node-only ASR modules.
      // Without this, Vite externalizes node:child_process and client evaluation whitescreens.
      {
        name: 'audiocode-browser-node-asr-stubs',
        enforce: 'pre' as const,
        resolveId(source: string) {
          const normalized = source.replace(/\\/g, '/');
          if (
            normalized.includes('SafeModelSupplyChain.browser') ||
            normalized.endsWith('SafeModelSupplyChain.browser.ts') ||
            normalized.includes('CoreAudioIngestion.browser') ||
            normalized.endsWith('CoreAudioIngestion.browser.ts') ||
            normalized.includes('LocalSherpaNeuralEngine.browser') ||
            normalized.endsWith('LocalSherpaNeuralEngine.browser.ts')
          ) {
            return null;
          }
          if (
            normalized === './SafeModelSupplyChain' ||
            normalized.endsWith('/SafeModelSupplyChain') ||
            normalized.endsWith('/SafeModelSupplyChain.ts') ||
            normalized.endsWith('asr-core/SafeModelSupplyChain') ||
            normalized.endsWith('asr-core/SafeModelSupplyChain.ts')
          ) {
            return path.resolve(__dirname, 'src/asr-core/SafeModelSupplyChain.browser.ts');
          }
          if (
            normalized === './CoreAudioIngestion' ||
            normalized.endsWith('/CoreAudioIngestion') ||
            normalized.endsWith('/CoreAudioIngestion.ts') ||
            normalized.endsWith('asr-core/CoreAudioIngestion') ||
            normalized.endsWith('asr-core/CoreAudioIngestion.ts')
          ) {
            return path.resolve(__dirname, 'src/asr-core/CoreAudioIngestion.browser.ts');
          }
          if (
            normalized === './LocalSherpaNeuralEngine' ||
            normalized.endsWith('/LocalSherpaNeuralEngine') ||
            normalized.endsWith('/LocalSherpaNeuralEngine.ts') ||
            normalized.endsWith('asr-core/LocalSherpaNeuralEngine') ||
            normalized.endsWith('asr-core/LocalSherpaNeuralEngine.ts')
          ) {
            return path.resolve(__dirname, 'src/asr-core/LocalSherpaNeuralEngine.browser.ts');
          }
          return null;
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        configResolved(config): void {
          resolvedBuildOutDir = path.resolve(config.root, config.build.outDir);
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = resolvedBuildOutDir;
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Serves onnxruntime-web WASM/MJS runtime assets from /ort/ in dev
      // and copies them into dist/ort/ for production builds.
      {
        name: 'onnxruntime-web-ort-assets',
        configResolved(config): void {
          resolvedBuildOutDir = path.resolve(config.root, config.build.outDir);
        },
        configureServer(server) {
          const ortDistDir = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
          server.middlewares.use('/ort', (req, res, next) => {
            const rawUrl = req.url?.split('?')[0] ?? '/';
            const fileName = path.basename(rawUrl);
            if (!fileName || fileName === '/' || !fileName.startsWith('ort-wasm')) {
              next();
              return;
            }
            const targetPath = path.join(ortDistDir, fileName);
            if (!targetPath.startsWith(ortDistDir) || !fs.existsSync(targetPath)) {
              next();
              return;
            }
            if (fileName.endsWith('.wasm')) {
              res.setHeader('Content-Type', 'application/wasm');
            } else if (fileName.endsWith('.mjs') || fileName.endsWith('.js')) {
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            }
            res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
            fs.createReadStream(targetPath).pipe(res);
          });
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const distOrtDir = path.resolve(resolvedBuildOutDir, 'ort');
          const ortDistDir = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
          if (!fs.existsSync(resolvedBuildOutDir) || !fs.existsSync(ortDistDir)) {
            return;
          }
          fs.mkdirSync(distOrtDir, {recursive: true});
          type OrtIntegrityRecord = {
            logicalPath: string;
            packageVersion: string;
            rawFileName: string;
            rawBytes: number;
            rawSha256: string;
            compressedPath: string;
            compressedBytes: number;
            compressedSha256: string;
            representation: 'raw-after-worker-decompress';
          };
          const ortRuntimeAssets: OrtIntegrityRecord[] = [];
          const packageVersion = (() => {
            try {
              const pkg = JSON.parse(
                fs.readFileSync(
                  path.resolve(__dirname, 'node_modules/onnxruntime-web/package.json'),
                  'utf8',
                ),
              ) as {version?: string};
              return pkg.version || '1.31.1';
            } catch {
              return '1.31.1';
            }
          })();
          const maxStaticAssetBytes = 24 * 1024 * 1024;

          const recordCompressed = (
            logicalPath: string,
            rawFileName: string,
            rawBuf: Buffer,
            compressed: Buffer,
            compressedPath: string,
          ): void => {
            ortRuntimeAssets.push({
              logicalPath,
              packageVersion,
              rawFileName,
              rawBytes: rawBuf.byteLength,
              rawSha256: crypto.createHash('sha256').update(rawBuf).digest('hex'),
              compressedPath,
              compressedBytes: compressed.byteLength,
              compressedSha256: crypto.createHash('sha256').update(compressed).digest('hex'),
              representation: 'raw-after-worker-decompress',
            });
          };

          for (const entry of fs.readdirSync(ortDistDir)) {
            if (!entry.startsWith('ort-wasm')) continue;
            const sourcePath = path.join(ortDistDir, entry);
            if (entry.endsWith('.wasm')) {
              if (cloudflareStaticAssetsBuild) {
                // Workers Static Assets has a 25 MiB per-file limit. Ship gzip-compressed
                // bytes; the Frontend Worker gunzips once and returns raw WASM (WASM-F001).
                const rawBuf = fs.readFileSync(sourcePath);
                const compressed = gzipSync(rawBuf, {level: 9});
                if (compressed.byteLength > maxStaticAssetBytes) {
                  throw new Error(
                    `Compressed ONNX Runtime asset still exceeds the Cloudflare static asset budget: ${entry} (${compressed.byteLength} bytes)`,
                  );
                }
                const compressedName = `${entry}.gz`;
                fs.writeFileSync(path.join(distOrtDir, compressedName), compressed);
                recordCompressed(
                  `/ort/${entry}`,
                  entry,
                  rawBuf,
                  compressed,
                  `/ort/${compressedName}`,
                );
              } else {
                // Preserve the ordinary Vite output for non-Cloudflare web/desktop packaging.
                fs.copyFileSync(sourcePath, path.join(distOrtDir, entry));
              }
            } else if (entry.endsWith('.mjs')) {
              fs.copyFileSync(sourcePath, path.join(distOrtDir, entry));
            }
          }
          if (cloudflareStaticAssetsBuild) {
            // Vite also emits a hashed copy of ORT WASM from the package's internal URL import.
            // Compress that copy too and remove the oversized original; the Worker maps its URL.
            const viteAssetsDir = path.resolve(resolvedBuildOutDir, 'assets');
            if (fs.existsSync(viteAssetsDir)) {
              for (const entry of fs.readdirSync(viteAssetsDir)) {
                if (!entry.startsWith('ort-wasm') || !entry.endsWith('.wasm')) continue;
                const sourcePath = path.join(viteAssetsDir, entry);
                const rawBuf = fs.readFileSync(sourcePath);
                const compressed = gzipSync(rawBuf, {level: 9});
                if (compressed.byteLength > maxStaticAssetBytes) {
                  throw new Error(
                    `Compressed bundled ONNX Runtime asset still exceeds the Cloudflare static asset budget: ${entry} (${compressed.byteLength} bytes)`,
                  );
                }
                const compressedName = `${entry}.gz`;
                fs.writeFileSync(path.join(viteAssetsDir, compressedName), compressed);
                recordCompressed(
                  `/assets/${entry}`,
                  entry,
                  rawBuf,
                  compressed,
                  `/assets/${compressedName}`,
                );
                fs.unlinkSync(sourcePath);
              }
            }
            // Sidecar for Worker integrity validation (also embedded into release-manifest).
            fs.writeFileSync(
              path.join(distOrtDir, 'ort-wasm-integrity.json'),
              JSON.stringify(
                {
                  packageVersion,
                  representation: 'raw-after-worker-decompress',
                  assets: ortRuntimeAssets,
                },
                null,
                2,
              ),
              'utf-8',
            );
            // Stash on globalThis for the release-manifest plugin in the same build.
            (globalThis as {__AVAPARDAZ_ORT_RUNTIME_ASSETS__?: OrtIntegrityRecord[]}).__AVAPARDAZ_ORT_RUNTIME_ASSETS__ =
              ortRuntimeAssets;
          }
        },
      },
      // Emits dist/release-manifest.json with asset SHA-256 + git/lock provenance (AC-14-014).
      {
        name: 'avapardaz-release-manifest',
        apply: 'build',
        configResolved(config): void {
          resolvedBuildOutDir = path.resolve(config.root, config.build.outDir);
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = resolvedBuildOutDir;
          if (!fs.existsSync(distDir)) return;
          const assets = collectDistAssets(distDir, distDir);
          const repoRoot = path.resolve(__dirname);
          const lockPath = path.join(repoRoot, 'package-lock.json');
          if (!fs.existsSync(lockPath)) {
            throw new Error('RELEASE_MANIFEST_MISSING:dependencyLockDigest (package-lock.json)');
          }
          const dependencyLockDigest = crypto.createHash('sha256').update(fs.readFileSync(lockPath)).digest('hex');
          let gitSha = process.env.GITHUB_SHA?.trim() || process.env.AVAPARDAZ_GIT_SHA?.trim() || '';
          let gitRef = process.env.GITHUB_REF_NAME?.trim() || process.env.AVAPARDAZ_GIT_REF?.trim() || 'DETACHED';
          let dirtyState = false;
          if (!gitSha) {
            try {
              gitSha = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: repoRoot, encoding: 'utf8'}).trim();
              try {
                gitRef = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
                  cwd: repoRoot,
                  encoding: 'utf8',
                }).trim();
              } catch {
                /* detached */
              }
              dirtyState =
                execFileSync('git', ['status', '--porcelain'], {cwd: repoRoot, encoding: 'utf8'}).trim().length > 0;
            } catch {
              throw new Error('RELEASE_MANIFEST_MISSING:gitSha');
            }
          }
          if (!gitSha) throw new Error('RELEASE_MANIFEST_MISSING:gitSha');
          const builtAtIso = new Date().toISOString();
          const buildId =
            process.env.AVAPARDAZ_BUILD_ID?.trim() ||
            `avp-${builtAtIso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}-web`;
          const buildWorkflowRunId =
            process.env.GITHUB_RUN_ID?.trim() || process.env.AVAPARDAZ_WORKFLOW_RUN_ID?.trim() || 'local-dev';
          const ortRuntimeAssets =
            (globalThis as {__AVAPARDAZ_ORT_RUNTIME_ASSETS__?: unknown}).__AVAPARDAZ_ORT_RUNTIME_ASSETS__ ??
            [];
          const ortPackageVersion =
            Array.isArray(ortRuntimeAssets) &&
            ortRuntimeAssets.length > 0 &&
            typeof (ortRuntimeAssets[0] as {packageVersion?: string}).packageVersion === 'string'
              ? (ortRuntimeAssets[0] as {packageVersion: string}).packageVersion
              : '1.31.1';
          // F006: ORT SW cache identity follows release/build, not ORT semver alone.
          const serviceWorkerCacheVersion = `avapardaz-${buildId}-ort-${ortPackageVersion}`;
          const draft: Record<string, unknown> = {
            productName: 'Avapardaz',
            appVersion: '2.0.0-beta.1',
            buildId,
            builtAtIso,
            repository: 'bijanbijane/Audiocode',
            gitSha,
            gitRef,
            dirtyState,
            buildWorkflowRunId,
            dependencyLockDigest,
            attestationStatus: buildWorkflowRunId === 'local-dev' ? 'LOCAL_DEV' : 'PRESENT',
            projectSchemaVersion: 2,
            edlSchemaVersion: 2,
            backupSchemaVersion: 1,
            modelManifestSchemaVersion: 1,
            renderCheckpointSchemaVersion: 1,
            supportedLocalModelRuntimes: ['sherpa-onnx-cpu', 'onnxruntime-web-wasm'],
            serviceWorkerCacheVersion,
            // WASM-F010: additive raw vs compressed ORT identities (backward compatible).
            ortPackageVersion,
            ortRuntimeAssets,
            seoPath: 'B',
            publicReleaseBlocked: true,
            assetCount: assets.length,
            totalBytes: assets.reduce((sum, item) => sum + item.bytes, 0),
            assets,
          };
          const manifestDigest = crypto
            .createHash('sha256')
            .update(JSON.stringify(draft))
            .digest('hex');
          const releaseManifest = {...draft, manifestDigest};
          fs.writeFileSync(
            path.join(distDir, 'release-manifest.json'),
            JSON.stringify(releaseManifest, null, 2),
            'utf-8',
          );
        },
      },
      // Model weights must remain local. Never include them in the static web build
      // that may be published to Cloudflare Workers Static Assets.
      {
        name: 'local-only-model-asset-guard',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const violations = findLocalModelWeights(resolvedBuildOutDir, resolvedBuildOutDir);
          if (violations.length > 0) {
            throw new Error(
              'Local-only model assets detected in dist; refusing to create a cloud-publishable build: ' +
              violations.join(', '),
            );
          }
        },
      },
    ],
    build: {
      outDir: cloudflareStaticAssetsBuild ? 'dist-cloudflare' : 'dist',
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      ...(apiProxy ? {proxy: apiProxy} : {}),
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'credentialless',
      },
    },
    preview: {
      host: '0.0.0.0',
      port: 4173,
      strictPort: true,
      ...(apiProxy ? {proxy: apiProxy} : {}),
    },
    worker: {
      format: 'es' as const,
    },
  };
});
