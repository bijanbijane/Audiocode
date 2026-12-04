import { normalizePersianTextDeterministic } from './ShahabContracts.ts';

export interface UncalibratedDecoderScoreGuardResult {
  readonly probabilityDisplayBlocked: true;
  readonly rawDecoderLogProbSum: number;
  readonly note: string;
}

export function guardUncalibratedDecoderScore(
  rawDecoderLogProbSum: number,
): UncalibratedDecoderScoreGuardResult {
  return {
    probabilityDisplayBlocked: true,
    rawDecoderLogProbSum: Number.isFinite(rawDecoderLogProbSum) ? rawDecoderLogProbSum : 0,
    note: 'Raw transducer log-probability sum is uncalibrated and never presented as a calibrated probability.',
  };
}

export interface PersianOrthographyAuditResult {
  readonly raw: string;
  readonly normalized: string;
  readonly rawPreservedSeparately: true;
}

export function auditPersianOrthographyTransformation(
  rawText: string,
): PersianOrthographyAuditResult {
  const { raw, normalized } = normalizePersianTextDeterministic(rawText);
  return {
    raw,
    normalized,
    rawPreservedSeparately: true,
  };
}
