import { CEP_TRANSCRIPT_SCHEMA_VERSION } from './CepTranscriptDto';
import type { CompanionJobRecord } from './CompanionJobContracts';

export function mapCompanionJobResultForExecutionMode(
  job: CompanionJobRecord,
  executionMode?: string,
): unknown {
  if (executionMode !== 'audition-cep' || !job.result) {
    return job;
  }
  const normalizedByProfile = job.result.normalizedByProfile;
  const normalizedText =
    normalizedByProfile?.['FA-RELAXED-V1'] ??
    normalizedByProfile?.['FA-STRICT-V1'] ??
    job.result.rawText;

  return {
    ...job,
    result: {
      schemaVersion: CEP_TRANSCRIPT_SCHEMA_VERSION,
      rawText: job.result.rawText,
      normalizedText,
      dominantLanguage: job.result.dominantLanguage,
      durationSec: job.result.durationSec,
      segments: job.result.segments,
    },
  };
}
