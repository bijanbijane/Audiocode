/**
 * AC-15-013 — Explicit ASR→HAMTA evidence capability matrix.
 *
 * Documents what each Studio ASR runtime can honestly hand to HAMTA.
 * Native default and Browser multi-window paths do NOT supply verified
 * frame-level CTC/transducer evidence; HAMTA must treat those as
 * SEGMENT / ESTIMATED / UNVERIFIED rather than word-level forced alignment.
 */

export type AsrEvidenceRuntimeKind =
  | 'NATIVE_COMPANION'
  | 'BROWSER_ONNX'
  | 'SHAHAB_SERVER'
  | 'USER_EXTERNAL'
  | 'UNKNOWN';

export type AsrEvidenceCapabilityClass =
  | 'FRAME_VERIFIED'
  | 'SEGMENT'
  | 'ESTIMATED'
  | 'UNVERIFIED';

export type AsrEvidenceTrustLabel =
  | 'VERIFIED_FRAME_EVIDENCE'
  | 'SEGMENT_LEVEL_ONLY'
  | 'ESTIMATED_TIMING'
  | 'UNVERIFIED_NO_FRAME_EVIDENCE';

export interface AsrEvidenceCapabilityRow {
  readonly runtime: AsrEvidenceRuntimeKind;
  readonly scenario: string;
  readonly capability: AsrEvidenceCapabilityClass;
  readonly trustLabel: AsrEvidenceTrustLabel;
  readonly hamtaBackendExpectation: 'CTC_OR_TRANSDUCER' | 'VAD_SEGMENT' | 'NONE';
  readonly notes: string;
}

/** Static product matrix (acceptance / UI documentation source of truth). */
export const ASR_EVIDENCE_CAPABILITY_MATRIX: readonly AsrEvidenceCapabilityRow[] = Object.freeze([
  Object.freeze({
    runtime: 'NATIVE_COMPANION',
    scenario: 'Default AUTO_LOCAL when Native Companion is ready',
    capability: 'SEGMENT',
    trustLabel: 'UNVERIFIED_NO_FRAME_EVIDENCE',
    hamtaBackendExpectation: 'VAD_SEGMENT',
    notes:
      'Native transport returns transcript/segment timings but no CTC frame matrix or transducer lattice for HAMTA.',
  }),
  Object.freeze({
    runtime: 'BROWSER_ONNX',
    scenario: 'Multi-window / chunked Browser ONNX ASR',
    capability: 'SEGMENT',
    trustLabel: 'UNVERIFIED_NO_FRAME_EVIDENCE',
    hamtaBackendExpectation: 'VAD_SEGMENT',
    notes:
      'Browser auto-handoff of CTC frames is SINGLE_WINDOW_ONLY; multi-window jobs withhold stitched posteriors.',
  }),
  Object.freeze({
    runtime: 'BROWSER_ONNX',
    scenario: 'Single-window Browser ONNX with verified ASR_FRAME_LOGPROBS',
    capability: 'FRAME_VERIFIED',
    trustLabel: 'VERIFIED_FRAME_EVIDENCE',
    hamtaBackendExpectation: 'CTC_OR_TRANSDUCER',
    notes: 'Eligible for automatic CTC handoff when lastTotalChunks === 1 and provenance is verified.',
  }),
  Object.freeze({
    runtime: 'SHAHAB_SERVER',
    scenario: 'Shahab server ASR without independent CTC matrix',
    capability: 'ESTIMATED',
    trustLabel: 'ESTIMATED_TIMING',
    hamtaBackendExpectation: 'VAD_SEGMENT',
    notes: 'Recognition timestamps are not a substitute for verified frame evidence.',
  }),
  Object.freeze({
    runtime: 'USER_EXTERNAL',
    scenario: 'User-loaded CTC ONNX/JSON evidence',
    capability: 'FRAME_VERIFIED',
    trustLabel: 'VERIFIED_FRAME_EVIDENCE',
    hamtaBackendExpectation: 'CTC_OR_TRANSDUCER',
    notes: 'External CTC is accepted when provenance.source is USER_LOADED_CTC.',
  }),
  Object.freeze({
    runtime: 'UNKNOWN',
    scenario: 'Unspecified runtime / missing evidence',
    capability: 'UNVERIFIED',
    trustLabel: 'UNVERIFIED_NO_FRAME_EVIDENCE',
    hamtaBackendExpectation: 'VAD_SEGMENT',
    notes: 'Fail closed to segment/VAD semantics; never claim word-level HAMTA.',
  }),
]);

export interface ResolvedAsrEvidenceCapability {
  readonly runtime: AsrEvidenceRuntimeKind;
  readonly capability: AsrEvidenceCapabilityClass;
  readonly trustLabel: AsrEvidenceTrustLabel;
  readonly hamtaBackendExpectation: AsrEvidenceCapabilityRow['hamtaBackendExpectation'];
  readonly hasVerifiedFrameEvidence: boolean;
  readonly browserWindowCount: number | null;
  readonly summaryFa: string;
  readonly summaryEn: string;
  readonly matrixRow: AsrEvidenceCapabilityRow;
}

export function resolveAsrEvidenceCapability(params: {
  readonly runtime?: AsrEvidenceRuntimeKind | null;
  readonly hasVerifiedCtcEvidence?: boolean;
  readonly hasTransducerEvidence?: boolean;
  readonly browserWindowCount?: number | null;
}): ResolvedAsrEvidenceCapability {
  const runtime: AsrEvidenceRuntimeKind = params.runtime ?? 'UNKNOWN';
  const windowCount =
    typeof params.browserWindowCount === 'number' && Number.isFinite(params.browserWindowCount)
      ? Math.max(0, Math.trunc(params.browserWindowCount))
      : null;
  const hasFrames = !!params.hasVerifiedCtcEvidence || !!params.hasTransducerEvidence;

  let row: AsrEvidenceCapabilityRow;
  if (runtime === 'NATIVE_COMPANION' && !hasFrames) {
    row = ASR_EVIDENCE_CAPABILITY_MATRIX.find(
      (r) => r.runtime === 'NATIVE_COMPANION' && r.scenario.includes('AUTO_LOCAL'),
    )!;
  } else if (runtime === 'BROWSER_ONNX' && hasFrames && (windowCount === null || windowCount <= 1)) {
    row = ASR_EVIDENCE_CAPABILITY_MATRIX.find(
      (r) => r.runtime === 'BROWSER_ONNX' && r.capability === 'FRAME_VERIFIED',
    )!;
  } else if (runtime === 'BROWSER_ONNX' && (windowCount === null || windowCount > 1) && !hasFrames) {
    row = ASR_EVIDENCE_CAPABILITY_MATRIX.find(
      (r) => r.runtime === 'BROWSER_ONNX' && r.scenario.includes('Multi-window'),
    )!;
  } else if (runtime === 'USER_EXTERNAL' && hasFrames) {
    row = ASR_EVIDENCE_CAPABILITY_MATRIX.find((r) => r.runtime === 'USER_EXTERNAL')!;
  } else if (runtime === 'SHAHAB_SERVER' && !hasFrames) {
    row = ASR_EVIDENCE_CAPABILITY_MATRIX.find((r) => r.runtime === 'SHAHAB_SERVER')!;
  } else if (hasFrames) {
    row = ASR_EVIDENCE_CAPABILITY_MATRIX.find((r) => r.capability === 'FRAME_VERIFIED')!;
  } else {
    row =
      ASR_EVIDENCE_CAPABILITY_MATRIX.find((r) => r.runtime === runtime && r.capability !== 'FRAME_VERIFIED') ??
      ASR_EVIDENCE_CAPABILITY_MATRIX.find((r) => r.runtime === 'UNKNOWN')!;
  }

  const summaryEn = hasFrames
    ? `Runtime ${runtime}: verified frame/transducer evidence available for word-level HAMTA.`
    : `Runtime ${runtime}: no verified frame evidence — HAMTA limited to ${row.capability}/${row.trustLabel}.`;
  const summaryFa = hasFrames
    ? `زمان‌اجرای ${runtime}: شواهد فریم تأییدشده برای هم‌ترازی واژگانی همتا در دسترس است.`
    : `زمان‌اجرای ${runtime}: بدون شواهد فریم تأییدشده — همتا در سطح ${row.capability} (${row.trustLabel}).`;

  return {
    runtime,
    capability: row.capability,
    trustLabel: row.trustLabel,
    hamtaBackendExpectation: row.hamtaBackendExpectation,
    hasVerifiedFrameEvidence: hasFrames,
    browserWindowCount: windowCount,
    summaryFa,
    summaryEn,
    matrixRow: row,
  };
}
