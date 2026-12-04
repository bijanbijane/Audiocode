import crypto from 'node:crypto';
import type { ModelPackageRecord, ModelVersionRecord } from '../model-factory/ModelFactoryContracts';
import type {
  ModelSupplyChainVerificationResult,
  PoisoningAnomalyIndicator,
} from './SpeechSecurityContracts';

export interface DatasetSubmissionTelemetryRow {
  readonly recordingId: string;
  readonly sourceId: string;
  readonly contributorId: string;
  readonly audioSha256: string;
  readonly normalizedTranscript: string;
  readonly rawTranscript: string;
  readonly language: string;
}

const UNSAFE_SERIALIZATION_EXTS = ['.pkl', '.pickle', '.pt', '.pth', '.ckpt', '.joblib', '.dill'];

export class SupplyChainAndPoisoningGuard {
  public static assertNoAnnotationSelfApproval(annotatorId: string, reviewerId: string): void {
    if (annotatorId.trim() && annotatorId.trim() === reviewerId.trim()) {
      throw new Error('ANNOTATION_SELF_APPROVAL_BLOCKED: Annotators may not approve their own transcript annotations.');
    }
  }

  public static verifyModelArtifactBeforeLoad(params: {
    readonly modelVersion: ModelVersionRecord;
    readonly packageRecord: ModelPackageRecord | null;
    readonly artifactFilenames: readonly string[];
    readonly observedWeightsSha256: string;
    readonly expectedTokenizerVersion: string;
  }): ModelSupplyChainVerificationResult {
    const rejectedFormatsDetected = params.artifactFilenames.filter((f) =>
      UNSAFE_SERIALIZATION_EXTS.some((ext) => f.toLowerCase().endsWith(ext)),
    );
    const safeSerializationFormat = rejectedFormatsDetected.length === 0;
    const sha256Verified =
      params.observedWeightsSha256.toLowerCase() === params.modelVersion.weightsArtifactHash.toLowerCase();
    const tokenizerHashVerified = params.expectedTokenizerVersion === params.modelVersion.tokenizerVersion;
    const licenseVerifiedCommercial = params.modelVersion.licenseMetadata.commercialUseVerified;
    const secretScanClean = params.packageRecord ? params.packageRecord.secretScanPassed : true;

    const blockingReasons: string[] = [];
    if (!safeSerializationFormat) {
      blockingReasons.push(`Unsafe model serialization format rejected: ${rejectedFormatsDetected.join(', ')}`);
    }
    if (!sha256Verified) {
      blockingReasons.push('Observed weights SHA-256 digest does not match immutable model registry hash.');
    }
    if (!tokenizerHashVerified) {
      blockingReasons.push('Tokenizer version mismatch.');
    }
    if (!secretScanClean) {
      blockingReasons.push('Package failed secret scan.');
    }

    return {
      modelVersionId: params.modelVersion.modelVersionId,
      safeToLoad: blockingReasons.length === 0,
      sha256Verified,
      tokenizerHashVerified,
      safeSerializationFormat,
      rejectedFormatsDetected,
      licenseVerifiedCommercial,
      secretScanClean,
      blockingReasons,
    };
  }

  public static scanDatasetSubmissionsForPoisoning(
    rows: readonly DatasetSubmissionTelemetryRow[],
  ): PoisoningAnomalyIndicator[] {
    const flags: PoisoningAnomalyIndicator[] = [];
    const byAudioHash = new Map<string, DatasetSubmissionTelemetryRow[]>();

    for (const row of rows) {
      const list = byAudioHash.get(row.audioSha256) ?? [];
      list.push(row);
      byAudioHash.set(row.audioSha256, list);

      if (/[\u200B-\u200F\u202A-\u202E]{4,}/.test(row.rawTranscript)) {
        flags.push({
          indicatorId: `poi_${crypto.randomBytes(5).toString('hex')}`,
          anomalyType: 'NORMALIZATION_EVASION_ZERO_WIDTH_SPAM',
          severity: 'MEDIUM',
          affectedRecordingIds: [row.recordingId],
          disposition: 'INVESTIGATION_FLAG',
          detail: 'Excessive hidden directional/zero-width control characters detected in submission.',
          autoDeleted: false,
        });
      }
    }

    for (const [audioHash, group] of byAudioHash.entries()) {
      const uniqueNorms = new Set(group.map((g) => g.normalizedTranscript.trim()));
      if (uniqueNorms.size > 1) {
        flags.push({
          indicatorId: `poi_${crypto.randomBytes(5).toString('hex')}`,
          anomalyType: 'CONFLICTING_TRANSCRIPTS_SAME_AUDIO_HASH',
          severity: 'HIGH',
          affectedRecordingIds: group.map((g) => g.recordingId),
          disposition: 'INVESTIGATION_FLAG',
          detail: `Identical audio SHA-256 (${audioHash.slice(0, 12)}...) submitted with ${uniqueNorms.size} conflicting transcripts.`,
          autoDeleted: false,
        });
      }
    }

    return flags;
  }
}
