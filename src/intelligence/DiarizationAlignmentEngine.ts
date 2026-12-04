/**
 * LOCAL WESPEAKER DIARIZATION CAPABILITY ENGINE
 * Clusters Silero-VAD speech sub-segments using local ECAPA/WeSpeaker L2-normalized embeddings
 * via cosine-similarity agglomerative clustering (anonymous recording-local speaker labels).
 */

import { TimeMath } from '../contracts/timebase.contract';
import type { VadSpeechSegment } from '../ai-engine/asr/SileroVadOnnxRunner';
import type { SpeakerEmbeddingOnnxRunner } from '../ai-engine/asr/SpeakerEmbeddingOnnxRunner';
import type {
  DiarizationResultPayload,
  DiarizationSegmentItem,
  DiarizationSpeakerSummary,
} from './SpeechIntelligenceContracts';

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const va = Number.isFinite(a[i]) ? a[i] : 0;
    const vb = Number.isFinite(b[i]) ? b[i] : 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  return dot / (Math.sqrt(normA * normB) + 1e-12);
}

export async function runWeSpeakerDiarizationCapability(params: {
  readonly recordingId: string;
  readonly pcm16kMono: Float32Array;
  readonly vadSpeechSegments: VadSpeechSegment[];
  readonly runner: SpeakerEmbeddingOnnxRunner;
  readonly similarityThreshold?: number;
  readonly modelVersion: string;
  readonly windowDurationSec?: number;
  readonly hopDurationSec?: number;
}): Promise<DiarizationResultPayload> {
  const windowSec = params.windowDurationSec ?? 1.5;
  const hopSec = params.hopDurationSec ?? 0.75;
  const rawThreshold = params.similarityThreshold;
  const threshold =
    typeof rawThreshold === 'number' && Number.isFinite(rawThreshold)
      ? Math.max(-1, Math.min(1, rawThreshold))
      : 0.7;

  const embeddings = await params.runner.extractEmbeddingsForVadSegments(
    params.pcm16kMono,
    params.vadSpeechSegments,
    windowSec,
    hopSec,
  );

  const centroids: Array<{ speakerId: string; sumVec: Float32Array; unitVec: Float32Array; count: number }> = [];
  const rawSegments: DiarizationSegmentItem[] = [];

  for (let i = 0; i < embeddings.length; i++) {
    const frame = embeddings[i];
    const vec = frame.embeddingVector;
    const startSec = Number(TimeMath.flicksToSeconds(frame.range.start).toFixed(3));
    const endSec = Number(TimeMath.flicksToSeconds(frame.range.end).toFixed(3));

    let normSq = 0;
    for (let d = 0; d < vec.length; d++) {
      normSq += vec[d] * vec[d];
    }

    let speakerId = 'UNKNOWN_SPEAKER';
    if (vec.length > 0 && Number.isFinite(normSq) && normSq > 1e-12) {
      const invNorm = 1 / Math.sqrt(normSq);
      const normVec = new Float32Array(vec.length);
      for (let d = 0; d < vec.length; d++) {
        normVec[d] = vec[d] * invNorm;
      }

      let bestIdx = -1;
      let bestSim = -1;
      for (let c = 0; c < centroids.length; c++) {
        if (centroids[c].unitVec.length !== normVec.length) continue;
        const sim = cosineSimilarity(normVec, centroids[c].unitVec);
        if (sim > bestSim) {
          bestSim = sim;
          bestIdx = c;
        }
      }

      if (bestIdx !== -1 && bestSim >= threshold) {
        const centroid = centroids[bestIdx];
        speakerId = centroid.speakerId;
        centroid.count += 1;
        let cNormSq = 0;
        for (let d = 0; d < centroid.sumVec.length; d++) {
          centroid.sumVec[d] += normVec[d];
          cNormSq += centroid.sumVec[d] * centroid.sumVec[d];
        }
        const invCNorm = cNormSq > 1e-12 ? 1 / Math.sqrt(cNormSq) : 1;
        for (let d = 0; d < centroid.unitVec.length; d++) {
          centroid.unitVec[d] = centroid.sumVec[d] * invCNorm;
        }
      } else {
        speakerId = `speaker_${centroids.length + 1}`;
        centroids.push({
          speakerId,
          sumVec: new Float32Array(normVec),
          unitVec: new Float32Array(normVec),
          count: 1,
        });
      }
    }

    rawSegments.push({
      segmentId: `seg_${i + 1}`,
      speakerId,
      startSec,
      endSec: Math.max(startSec + 0.001, endSec),
      overlap: false,
      confidence: null,
    });
  }

  // Merge adjacent segments assigned to the same anonymous speaker within 0.25s
  const merged: DiarizationSegmentItem[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (prev && prev.speakerId === seg.speakerId && seg.startSec <= prev.endSec + 0.25) {
      merged[merged.length - 1] = {
        ...prev,
        endSec: Math.max(prev.endSec, seg.endSec),
      };
    } else {
      merged.push(seg);
    }
  }

  const speakerTotals = new Map<string, { totalDurationSec: number; segmentCount: number }>();
  let unassignedDurationSec = 0;
  for (const seg of merged) {
    const dur = Math.max(0, seg.endSec - seg.startSec);
    if (seg.speakerId === 'UNKNOWN_SPEAKER') {
      unassignedDurationSec += dur;
      continue;
    }
    const cur = speakerTotals.get(seg.speakerId) ?? { totalDurationSec: 0, segmentCount: 0 };
    cur.totalDurationSec += dur;
    cur.segmentCount += 1;
    speakerTotals.set(seg.speakerId, cur);
  }

  const speakers: DiarizationSpeakerSummary[] = [...speakerTotals.entries()].map(
    ([speakerId, stats]) => ({
      speakerId,
      totalDurationSec: Number(stats.totalDurationSec.toFixed(3)),
      segmentCount: stats.segmentCount,
    }),
  );

  return {
    recordingId: params.recordingId,
    biometricIdentityClaimed: false,
    speakers,
    segments: merged,
    unassignedDurationSec: Number(unassignedDurationSec.toFixed(3)),
    provenance: {
      modelId: 'wespeaker-ecapa-tdnn512-lm',
      modelVersion: params.modelVersion,
      adapterKind: 'LOCAL_CPU_ONNX_EMBEDDING_AHC',
    },
  };
}
