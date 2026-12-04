import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { EnsuredShenavaModelArtifacts } from '../asr-core/LocalSherpaNeuralEngine';

const MAX_RANGE_CHUNK_BYTES = 1024 * 1024; // 1 MiB strict Range cap

export interface LocalModelArtifactProvider {
  ensureShenavaRizehModelArtifacts(options?: {
    readonly signal?: AbortSignal;
  }): Promise<EnsuredShenavaModelArtifacts>;
  getBundledSampleAudioPath(): {
    readonly filePath: string;
    readonly filename: string;
    readonly modelId: string;
  } | null;
}

function assertRealpathConfined(targetPath: string, allowedRootDir: string): string {
  const resolvedRoot = fs.realpathSync(allowedRootDir);
  const resolvedTarget = fs.realpathSync(targetPath);
  const normalizedRoot = resolvedRoot.endsWith(path.sep)
    ? resolvedRoot
    : resolvedRoot + path.sep;
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(normalizedRoot)) {
    throw new Error('MODEL_ARTIFACT_PATH_ESCAPE_FORBIDDEN');
  }
  return resolvedTarget;
}

function buildSynthesizedOfflineSampleWavBytes(): Buffer {
  // Deterministic 1.0s 16 kHz 16-bit mono PCM WAV fallback if bundled sample WAV isn't present on disk
  const sampleRate = 16000;
  const numSamples = sampleRate;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const envelope = i < 1600 || i > numSamples - 1600 ? 0 : 0.2;
    const sample = Math.round(envelope * 32767 * Math.sin((2 * Math.PI * 220 * i) / sampleRate));
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

export function createLocalModelArtifactHttpRouter(deps: {
  readonly provider: LocalModelArtifactProvider;
}): express.Router {
  const router = express.Router();
  let inFlightPreparation: Promise<EnsuredShenavaModelArtifacts> | null = null;
  let activeStreams = 0;

  const ensureArtifactsSingleFlight = async (): Promise<EnsuredShenavaModelArtifacts> => {
    if (!inFlightPreparation) {
      inFlightPreparation = deps.provider
        .ensureShenavaRizehModelArtifacts()
        .finally(() => {
          inFlightPreparation = null;
        });
    }
    return inFlightPreparation;
  };

  router.get('/manifest', async (_req, res) => {
    try {
      const artifacts = await ensureArtifactsSingleFlight();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        modelId: artifacts.modelId,
        upstreamModelId: artifacts.upstreamModelId,
        modelVersion: artifacts.modelVersion,
        architecture: artifacts.architecture,
        modelOnnxBytes: artifacts.modelOnnxBytes,
        modelOnnxSha256Hex: artifacts.modelOnnxSha256Hex,
        tokensBytes: artifacts.tokensBytes,
        tokensSha256Hex: artifacts.tokensSha256Hex,
        onnxUrl: '/api/v1/local-models/shenava-rizen/model.int8.onnx',
        tokensUrl: '/api/v1/local-models/shenava-rizen/tokens.txt',
        sampleWavUrl: '/api/v1/local-models/shenava-rizen/sample.wav',
      });
    } catch (err) {
      res.status(503).json({
        error: 'LOCAL_MODEL_PREPARATION_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.get('/tokens.txt', async (_req, res) => {
    try {
      const artifacts = await ensureArtifactsSingleFlight();
      const confinedPath = assertRealpathConfined(artifacts.tokensPath, artifacts.rootDir);
      const stat = fs.statSync(confinedPath);
      const etag = `"sha256-${artifacts.tokensSha256Hex}"`;
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Length', String(stat.size));
      fs.createReadStream(confinedPath).pipe(res);
    } catch (err) {
      res.status(500).json({
        error: 'TOKENS_ARTIFACT_UNAVAILABLE',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  router.get('/model.int8.onnx', async (req, res) => {
    if (activeStreams >= 4) {
      res.status(429).json({ error: 'TOO_MANY_CONCURRENT_MODEL_STREAMS' });
      return;
    }
    activeStreams++;
    try {
      const artifacts = await ensureArtifactsSingleFlight();
      const confinedPath = assertRealpathConfined(artifacts.modelOnnxPath, artifacts.rootDir);
      const stat = fs.statSync(confinedPath);
      const totalSize = stat.size;
      const etag = `"sha256-${artifacts.modelOnnxSha256Hex}"`;

      res.setHeader('ETag', etag);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Content-Type', 'application/octet-stream');

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        if (rangeHeader.includes(',')) {
          res.status(416).json({ error: 'MULTI_RANGE_NOT_SUPPORTED' });
          return;
        }
        const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
        if (!match) {
          res.status(416).json({ error: 'INVALID_RANGE_HEADER' });
          return;
        }
        const start = Number(match[1]);
        const rawEnd = match[2] ? Number(match[2]) : Math.min(totalSize - 1, start + MAX_RANGE_CHUNK_BYTES - 1);
        const end = Math.min(totalSize - 1, rawEnd);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= totalSize) {
          res.status(416).json({ error: 'RANGE_OUT_OF_BOUNDS' });
          return;
        }
        if (end - start + 1 > MAX_RANGE_CHUNK_BYTES) {
          res.status(416).json({ error: 'RANGE_EXCEEDS_MAX_CHUNK_CAP' });
          return;
        }

        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        await new Promise<void>((resolve, reject) => {
          const stream = fs.createReadStream(confinedPath, { start, end });
          stream.on('error', reject);
          stream.on('end', resolve);
          stream.pipe(res);
        });
        return;
      }

      res.setHeader('Content-Length', String(totalSize));
      await new Promise<void>((resolve, reject) => {
        const stream = fs.createReadStream(confinedPath);
        stream.on('error', reject);
        stream.on('end', resolve);
        stream.pipe(res);
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          error: 'MODEL_ARTIFACT_STREAM_FAILED',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      activeStreams = Math.max(0, activeStreams - 1);
    }
  });

  router.get('/sample.wav', async (_req, res) => {
    try {
      const sample = deps.provider.getBundledSampleAudioPath();
      if (sample && fs.existsSync(sample.filePath)) {
        const stat = fs.statSync(sample.filePath);
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Cache-Control', 'no-store');
        fs.createReadStream(sample.filePath).pipe(res);
        return;
      }
      const fallback = buildSynthesizedOfflineSampleWavBytes();
      const etag = `"${crypto.createHash('sha256').update(fallback).digest('hex')}"`;
      res.setHeader('ETag', etag);
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Length', String(fallback.byteLength));
      res.send(fallback);
    } catch (err) {
      res.status(500).json({
        error: 'SAMPLE_WAV_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return router;
}
