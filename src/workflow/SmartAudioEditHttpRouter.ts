import express from 'express';
import type { LocalSherpaNeuralEngine } from '../asr-core/LocalSherpaNeuralEngine';
import { SpeechEventEngine } from '../ai-engine/speech-events/SpeechEventEngine';
import { EditDecisionEngine } from '../ai-engine/edit-decision/EditDecisionEngine';
import type { AudioApiSecurityGuard } from '../security/AudioApiSecurityGuard';

export function createSmartAudioEditHttpRouter(options: {
  readonly neuralEngine: LocalSherpaNeuralEngine;
  readonly securityGuard: AudioApiSecurityGuard;
}): { readonly router: express.Router } {
  const router = express.Router();
  router.use(options.securityGuard.middleware({ allowJson: true }));
  router.use(express.json({ limit: '16mb' }));

  router.get('/health', (_req, res) => {
    const status = options.neuralEngine.getStatus();
    res.json({
      ok: true,
      service: 'avapardaz-smart-edit-v2',
      asrRuntimeAvailable: Boolean(status.binaryPath),
      installedModels: status.installedModels.length,
    });
  });

  router.post('/analyze', async (req, res) => {
    try {
      const body = req.body as {
        projectId?: string;
        trackId?: string;
        sourceAudioId?: string;
        sourceAudioHash?: string;
        sampleRate?: number;
        totalSourceSamples?: number;
        pcmBase64?: string;
      };

      const sampleRate = (body.sampleRate || 16000) as 16000 | 22050 | 24000 | 32000 | 44100 | 48000;
      const buf = body.pcmBase64
        ? Buffer.from(body.pcmBase64, 'base64')
        : Buffer.alloc(0);
      const pcm = new Float32Array(
        buf.buffer,
        buf.byteOffset,
        Math.floor(buf.byteLength / 4),
      );

      const eventResult = await SpeechEventEngine.analyzeRecording({
        trackId: body.trackId || 'track-main',
        sourceId: body.sourceAudioId || 'source-1',
        sampleRate,
        totalSamples: pcm.length || body.totalSourceSamples || 1,
        pcmMono: pcm.length > 0 ? pcm : undefined,
        wordTokens: [],
      });

      const edl = await EditDecisionEngine.generateEdl({
        context: {
          projectId: body.projectId || 'proj_http',
          sourceAudioId: body.sourceAudioId || 'source-1',
          sourceAudioHash: body.sourceAudioHash || 'sha256:http',
          transcriptVersion: 'tv_http',
          sampleRate,
          totalSourceSamples: pcm.length || body.totalSourceSamples || 1,
        },
        events: eventResult.events,
        pcmMono: pcm.length > 0 ? pcm : undefined,
      });

      res.json({ ok: true, eventResult, edl });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: 'SMART_EDIT_ANALYZE_FAILED',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return { router };
}
