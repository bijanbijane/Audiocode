import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SHAHAB_RENDER_ENGINE_CONTRACT_VERSION = '1.0.0';

export interface RenderCapabilitiesReport {
  readonly contractVersion: string;
  readonly supportedFormats: readonly ('WAV_PCM16' | 'EDL_JSON')[];
  readonly nonDestructiveOnly: true;
}

export interface RenderExecutionRequest {
  readonly planId: string;
  readonly renderMode: 'PREVIEW_RENDER' | 'FINAL_EXPORT_RENDER';
  readonly exportFormat: 'WAV_PCM16' | 'EDL_JSON';
  readonly outputFilePath?: string;
  readonly sourcePcmFloat32?: Float32Array;
  readonly sampleRateHz?: number;
  readonly keepRanges?: readonly { readonly startSample: number; readonly endSample: number }[];
}

export interface RenderExecutionResult {
  readonly renderId: string;
  readonly planId: string;
  readonly renderMode: 'PREVIEW_RENDER' | 'FINAL_EXPORT_RENDER';
  readonly exportFormat: 'WAV_PCM16' | 'EDL_JSON';
  readonly outputFilePath: string | null;
  readonly outputTotalFrames: number;
  readonly validation: {
    readonly status: 'VALIDATED' | 'EMPTY_SOURCE';
    readonly outputFileSha256: string | null;
  };
}

function encodeMonoWavPcm16(samples: Float32Array, sampleRateHz: number): Buffer {
  const dataBytes = samples.length * 2;
  const buf = Buffer.allocUnsafe(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRateHz, 24);
  buf.writeUInt32LE(sampleRateHz * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

export class ShahabRenderEngine {
  private readonly outputDir: string;
  private readonly renders = new Map<string, RenderExecutionResult>();

  constructor(outputDir = path.join(process.cwd(), 'docs', 'shahab', 'renders')) {
    this.outputDir = path.resolve(outputDir);
  }

  public getCapabilities(): RenderCapabilitiesReport {
    return {
      contractVersion: SHAHAB_RENDER_ENGINE_CONTRACT_VERSION,
      supportedFormats: ['WAV_PCM16', 'EDL_JSON'],
      nonDestructiveOnly: true,
    };
  }

  public previewRender(
    req: Omit<RenderExecutionRequest, 'renderMode' | 'outputFilePath'>,
  ): RenderExecutionResult {
    return this.executeRender({
      ...req,
      renderMode: 'PREVIEW_RENDER',
    });
  }

  public submitFinalRender(
    req: Omit<RenderExecutionRequest, 'renderMode'>,
  ): RenderExecutionResult {
    return this.executeRender({
      ...req,
      renderMode: 'FINAL_EXPORT_RENDER',
    });
  }

  private executeRender(req: RenderExecutionRequest): RenderExecutionResult {
    const renderId = `rnd-${crypto.randomUUID()}`;
    const sampleRateHz = Math.max(8000, Math.round(req.sampleRateHz ?? 16000));
    const source = req.sourcePcmFloat32 ?? new Float32Array(0);

    const ranges =
      req.keepRanges && req.keepRanges.length > 0
        ? req.keepRanges
        : source.length > 0
          ? [{ startSample: 0, endSample: source.length }]
          : [];

    let totalFrames = 0;
    const slices: Float32Array[] = [];
    for (const r of ranges) {
      const start = Math.max(0, Math.min(source.length, Math.round(r.startSample)));
      const end = Math.max(start, Math.min(source.length, Math.round(r.endSample)));
      if (end > start) {
        slices.push(source.subarray(start, end));
        totalFrames += end - start;
      }
    }

    const combined = new Float32Array(totalFrames);
    let offset = 0;
    for (const slice of slices) {
      combined.set(slice, offset);
      offset += slice.length;
    }

    let outputFilePath: string | null = null;
    let outputFileSha256: string | null = null;

    if (req.renderMode === 'FINAL_EXPORT_RENDER') {
      const requestedPath = req.outputFilePath
        ? path.resolve(req.outputFilePath)
        : path.join(
            this.outputDir,
            `${renderId}.${req.exportFormat === 'WAV_PCM16' ? 'wav' : 'json'}`,
          );
      const rel = path.relative(this.outputDir, requestedPath);
      if (req.outputFilePath && (rel.startsWith('..') || path.isAbsolute(rel))) {
        throw new Error(`Render outputFilePath "${req.outputFilePath}" escapes authorized outputDir.`);
      }
      fs.mkdirSync(path.dirname(requestedPath), { recursive: true });
      const payload =
        req.exportFormat === 'WAV_PCM16'
          ? encodeMonoWavPcm16(combined, sampleRateHz)
          : Buffer.from(
              JSON.stringify(
                {
                  renderId,
                  planId: req.planId,
                  sampleRateHz,
                  totalFrames,
                  ranges,
                },
                null,
                2,
              ),
              'utf8',
            );
      fs.writeFileSync(requestedPath, payload);
      outputFilePath = requestedPath;
      outputFileSha256 = crypto.createHash('sha256').update(payload).digest('hex');
    } else if (totalFrames > 0) {
      const previewPayload = encodeMonoWavPcm16(combined, sampleRateHz);
      outputFileSha256 = crypto.createHash('sha256').update(previewPayload).digest('hex');
    }

    const result: RenderExecutionResult = {
      renderId,
      planId: req.planId,
      renderMode: req.renderMode,
      exportFormat: req.exportFormat,
      outputFilePath,
      outputTotalFrames: totalFrames,
      validation: {
        status: totalFrames > 0 || req.exportFormat === 'EDL_JSON' ? 'VALIDATED' : 'EMPTY_SOURCE',
        outputFileSha256,
      },
    };
    this.renders.set(renderId, result);
    return result;
  }

  public dispose(): void {
    this.renders.clear();
  }
}
