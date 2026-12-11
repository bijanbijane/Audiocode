import crypto from 'crypto';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {gzipSync} from 'node:zlib';
import {createRequire} from 'node:module';
import {defineConfig} from 'vite';
import {DEFAULT_APP_PORT, resolveAppPort, resolveViteBindHost} from './src/runtime/AppPortContract';

const require = createRequire(import.meta.url);
const {
  buildReleaseProvenance,
  assertReleaseManifestProvenance,
} = require('./scripts/release-provenance.mjs') as typeof import('./scripts/release-provenance.mjs');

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
  // AC-08-001/002: APP_PORT + loopback-by-default bind (LAN only via AVAPARDAZ_ALLOW_LAN_BIND).
  const appNetwork = resolveViteBindHost(process.env);
  const appPort = resolveAppPort(process.env);
  const apiProxyTarget =
    process.env.API_PROXY_TARGET ?? `http://127.0.0.1:${appPort || DEFAULT_APP_PORT}`;
  const apiProxy = mode === 'separate'
    ? {
        '/api': {
          target: apiProxyTarget,
          changeOrigin: false,
        },
        '/v1': {
          target: apiProxyTarget,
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
          for (const entry of fs.readdirSync(ortDistDir)) {
            if (!entry.startsWith('ort-wasm')) continue;
            const sourcePath = path.join(ortDistDir, entry);
            if (entry.endsWith('.wasm')) {
              if (cloudflareStaticAssetsBuild) {
                // Workers Static Assets has a 25 MiB per-file limit. Ship gzip-compressed
                // WASM bytes and let the frontend Worker restore Content-Encoding: gzip.
                const compressed = gzipSync(fs.readFileSync(sourcePath), {level: 9});
                const maxStaticAssetBytes = 24 * 1024 * 1024;
                if (compressed.byteLength > maxStaticAssetBytes) {
                  throw new Error(
                    `Compressed ONNX Runtime asset still exceeds the Cloudflare static asset budget: ${entry} (${compressed.byteLength} bytes)`,
                  );
                }
                fs.writeFileSync(path.join(distOrtDir, `${entry}.gz`), compressed);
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
                const compressed = gzipSync(fs.readFileSync(sourcePath), {level: 9});
                const maxStaticAssetBytes = 24 * 1024 * 1024;
                if (compressed.byteLength > maxStaticAssetBytes) {
                  throw new Error(
                    `Compressed bundled ONNX Runtime asset still exceeds the Cloudflare static asset budget: ${entry} (${compressed.byteLength} bytes)`,
                  );
                }
                fs.writeFileSync(path.join(viteAssetsDir, `${entry}.gz`), compressed);
                fs.unlinkSync(sourcePath);
              }
            }
          }
        },
      },
      // Emits dist/release-manifest.json with real SHA-256 asset hashes and compatibility contract.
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
          const provenance = buildReleaseProvenance({
            appVersion: '2.0.0-beta.1',
            buildId: process.env.AVAPARDAZ_BUILD_ID?.trim() || undefined,
          });
          const releaseManifest = {
            productName: 'Avapardaz',
            ...provenance,
            projectSchemaVersion: 2,
            edlSchemaVersion: 2,
            backupSchemaVersion: 1,
            modelManifestSchemaVersion: 1,
            renderCheckpointSchemaVersion: 1,
            supportedLocalModelRuntimes: ['sherpa-onnx-cpu', 'onnxruntime-web-wasm'],
            serviceWorkerCacheVersion: `avapardaz-${provenance.buildId}`,
            assetCount: assets.length,
            totalBytes: assets.reduce((sum, item) => sum + item.bytes, 0),
            assets,
          };
          assertReleaseManifestProvenance(releaseManifest);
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
      host: appNetwork.bindHost,
      port: appPort,
      // AC-08-002: explicit allowlist — never allowedHosts: true.
      allowedHosts: [...appNetwork.allowedHosts],
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr:
        process.env.DISABLE_HMR !== 'true'
          ? {
              host: appNetwork.bindMode === 'loopback' ? '127.0.0.1' : undefined,
            }
          : false,
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      ...(apiProxy ? {proxy: apiProxy} : {}),
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'credentialless',
      },
    },
    preview: {
      host: appNetwork.bindHost,
      port: Number(process.env.VITE_PREVIEW_PORT || 4173),
      strictPort: true,
      allowedHosts: [...appNetwork.allowedHosts],
      ...(apiProxy ? {proxy: apiProxy} : {}),
    },
    worker: {
      format: 'es' as const,
    },
  };
});
