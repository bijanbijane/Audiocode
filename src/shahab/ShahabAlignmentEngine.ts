/**
 * SHAHAB-025 Compatibility Facade -> Engine 2: HAMTA (همتا)
 *
 * @deprecated AC-02-010 — Import `HamtaAlignmentEngine` from
 * `src/hamta/HamtaAlignmentEngine.ts` for new code. This file is a compatibility
 * re-export only (`ShahabAlignmentEngine === HamtaAlignmentEngine`).
 *
 * Architectural Pipeline:
 *   Audio -> SHAHAB (Engine 1: ASR) -> Transcript -> HAMTA (Engine 2: Alignment) -> Word-level timestamps
 *
 * This module delegates all alignment computation, Persian text normalization,
 * confidence assessment, and cache/job lifecycle to the canonical isomorphic
 * Engine 2 (`HamtaAlignmentEngine` in `src/hamta/HamtaAlignmentEngine.ts`),
 * while preserving `ShahabAlignmentEngine`, `inspectAlignmentCapabilities`, and
 * existing SHAHAB-025 / ShahabSdk exports for strict backward compatibility.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  HamtaAlignmentEngine,
  HAMTA_CONTRACT_VERSION,
  HAMTA_NORMALIZATION_POLICY_VERSION,
  type AlignmentBackendMode,
  type AlignmentCapabilityReport,
  type AlignmentCapabilityStatus,
  type AlignmentGranularity,
  type AlignmentMethodEvaluation,
} from '../hamta/HamtaAlignmentEngine.ts';

export * from '../hamta/HamtaAlignmentEngine.ts';

export const SHAHAB_ACTIVE_MODEL_ID = 'ramin-mahmoodi/persian-zipformer-asr';
export const SHAHAB_ACTIVE_MODEL_REVISION = '0408facbcf3f670121def48e0802c395c225d150';
export const SHAHAB_ALIGNMENT_CONTRACT_VERSION = HAMTA_CONTRACT_VERSION;
export const SHAHAB_ALIGNMENT_NORMALIZATION_POLICY_VERSION = HAMTA_NORMALIZATION_POLICY_VERSION;

/**
 * Entry Gate Capability Inspection (Engine 2 — HAMTA / SHAHAB-025).
 * Inspects actual on-disk artifacts without inventing model capabilities.
 */
export function inspectAlignmentCapabilities(workspaceRoot = process.cwd()): AlignmentCapabilityReport {
  const modelDir = path.join(workspaceRoot, 'models', 'persian-zipformer-transducer', '1.0.0');
  const tokensPresent = fs.existsSync(path.join(modelDir, 'tokens.txt'));
  const encoderPresent = fs.existsSync(path.join(modelDir, 'encoder.int8.onnx'));
  const decoderPresent = fs.existsSync(path.join(modelDir, 'decoder.int8.onnx'));
  const joinerPresent = fs.existsSync(path.join(modelDir, 'joiner.int8.onnx'));
  const onnxWeightsPresent = encoderPresent && decoderPresent && joinerPresent;

  // Check if any dedicated Persian CTC / phoneme forced aligner model exists on disk
  const dedicatedCtcDir = path.join(workspaceRoot, 'models', 'persian-ctc-aligner');
  const dedicatedCtcPresent =
    fs.existsSync(dedicatedCtcDir) &&
    fs.readdirSync(dedicatedCtcDir).some((f) => f.endsWith('.onnx'));

  const methodEvaluationMatrix: AlignmentMethodEvaluation[] = [
    {
      methodId: 'ctc-viterbi-forced-alignment',
      name: 'HAMTA CTC Frame-Posterior Viterbi Forced Alignment (Log-Domain)',
      architecture: 'Wav2Vec2-CTC / Conformer-CTC / MMS-FA + Log-Domain Viterbi Trellis',
      supportedGranularity: 'WORD_LEVEL',
      pros: [
        'True acoustic frame-to-character Viterbi alignment with mathematically verifiable monotonicity',
        'No emission-delay bias typical of causal RNN-T transducers',
        'Reuses pure TypeScript log-domain aligner integrated into HAMTA Engine 2',
      ],
      cons: [
        'Requires a verified Persian CTC acoustic model checkpoint (.onnx) not yet bundled on disk',
        'Sensitive to unexpanded numeric literals unless spoken-form normalization is provided',
      ],
      persianReadiness: 'VERIFIED_IF_CHECKPOINT_PRESENT',
      diskAssetAvailable: dedicatedCtcPresent,
      selectionStatus: dedicatedCtcPresent
        ? 'ACTIVE_PRIMARY_WHEN_LOGPROBS_PROVIDED'
        : 'RECOMMENDED_NEXT_ACQUISITION',
    },
    {
      methodId: 'rnnt-transducer-token-lattice',
      name: 'HAMTA SHAHAB Zipformer-Transducer Emission Frame Mapping',
      architecture: 'pruned_transducer_stateless7 (40ms frame stride, 1024 BPE)',
      supportedGranularity: 'TOKEN_LEVEL',
      pros: [
        'Consumes active SHAHAB ASR BPE emission frames without coupling ASR decoding into HAMTA',
        'Includes bounded lookahead recovery for user-edited transcripts and provides monotonic 40ms frames',
      ],
      cons: [
        'RNN-T emission frames reflect decoder emission time (lookahead delay), NOT exact phoneme onset/offset',
        '40ms frame stride limits sub-frame precision; ONNX weights currently absent from container snapshot',
      ],
      persianReadiness: 'PARTIAL_EMISSION_DELAY',
      diskAssetAvailable: onnxWeightsPresent,
      selectionStatus: 'ACTIVE_PRIMARY_WHEN_LOGPROBS_PROVIDED',
    },
    {
      methodId: 'acoustic-vad-segment-anchoring',
      name: 'HAMTA Acoustic Signal VAD Speech-Region Anchoring (Honest Segment-Level)',
      architecture: 'Deterministic 20ms RMS + Spectral-Flatness Speech Activity Anchoring',
      supportedGranularity: 'SEGMENT_LEVEL',
      pros: [
        'Zero external weight dependency; operates on real PCM signal energy/spectrum',
        'Detects silent/mismatched audio and anchors real speech spans honestly at segment granularity',
        'Refuses to fabricate word-level timestamps when acoustic word evidence is absent',
      ],
      cons: [
        'Cannot resolve word-level acoustic boundaries inside continuous speech',
        'Words inside anchored segments remain explicitly TIMING_UNAVAILABLE',
      ],
      persianReadiness: 'PARTIAL_EMISSION_DELAY',
      diskAssetAvailable: true,
      selectionStatus: 'ACTIVE_FALLBACK_HONEST_SEGMENT',
    },
    {
      methodId: 'phoneme-mfa-persian',
      name: 'Phoneme-Level Forced Alignment (Persian G2P + MFA / Kaldi)',
      architecture: 'Persian Grapheme-to-Phoneme + Acoustic Triphone/HMM-DNN Forced Aligner',
      supportedGranularity: 'WORD_LEVEL',
      pros: [
        'Highest theoretical phoneme/word onset accuracy when backed by a Persian lexicon + G2P',
      ],
      cons: [
        'Requires native Kaldi/MFA toolchain + verified Persian pronunciation dictionary (heavy footprint)',
        'Out-of-vocabulary colloquial Persian forms require robust G2P rules',
      ],
      persianReadiness: 'REQUIRES_EXTERNAL_PHONEME_MODEL',
      diskAssetAvailable: false,
      selectionStatus: 'RECOMMENDED_NEXT_ACQUISITION',
    },
    {
      methodId: 'uniform-proportional-split',
      name: 'Evenly Distributed / Character-Proportional Word Timing',
      architecture: 'Heuristic text-length division over segment duration',
      supportedGranularity: 'TIMING_UNAVAILABLE',
      pros: ['Trivial computation'],
      cons: [
        'Fabricates fake acoustic timing — strictly PROHIBITED by HAMTA / SHAHAB-025 contract',
        'Breaks on pauses, elongated vowels, fast/slow speech rate changes, and silent padding',
      ],
      persianReadiness: 'REJECTED_FABRICATION',
      diskAssetAvailable: false,
      selectionStatus: 'REJECTED',
    },
  ];

  const capabilityStatus: AlignmentCapabilityStatus = dedicatedCtcPresent
    ? 'WORD_ALIGNMENT_SUPPORTED'
    : 'ALIGNMENT_PARTIALLY_SUPPORTED';

  const supportedGranularities: AlignmentGranularity[] = dedicatedCtcPresent
    ? ['WORD_LEVEL', 'TOKEN_LEVEL', 'SEGMENT_LEVEL', 'TIMING_UNAVAILABLE']
    : ['SEGMENT_LEVEL', 'TOKEN_LEVEL', 'TIMING_UNAVAILABLE'];

  const supportedBackends: AlignmentBackendMode[] = [
    'CTC_VITERBI_LOGPROBS',
    'TRANSDUCER_TOKEN_EMISSION_LATTICE',
    'ACOUSTIC_VAD_ANCHORED_SEGMENT',
    'TIMING_UNAVAILABLE_NO_ACOUSTIC_EVIDENCE',
  ];

  return {
    engineId: 'HAMTA',
    contractVersion: HAMTA_CONTRACT_VERSION,
    inspectedAtUtc: new Date().toISOString(),
    activeAsrModelId: SHAHAB_ACTIVE_MODEL_ID,
    activeAsrModelRevision: SHAHAB_ACTIVE_MODEL_REVISION,
    activeAsrArchitecture: 'zipformer2 pruned_transducer_stateless7 (RNN-T, 1024 BPE)',
    activeAsrFrameStrideMs: 40,
    activeModelTokensPresentOnDisk: tokensPresent,
    activeModelOnnxWeightsPresentOnDisk: onnxWeightsPresent,
    dedicatedCtcAlignerWeightsPresentOnDisk: dedicatedCtcPresent,
    capabilityStatus,
    supportedGranularities,
    verifiedWordLevelPhonemeAlignment: dedicatedCtcPresent,
    proportionalTimestampFabricationBlocked: true,
    supportedBackends,
    methodEvaluationMatrix,
    limitations: [
      'Active SHAHAB (Engine 1) ASR model is an RNN-T transducer (40ms frame stride); emission frames reflect decoder emission times, not exact acoustic phoneme boundaries.',
      'No standalone Persian CTC/phoneme forced-alignment ONNX checkpoint is bundled in models/persian-ctc-aligner/; SEPARATE_ALIGNER_REQUIRED for production phoneme-exact word timing by HAMTA (Engine 2).',
      'No human-annotated Persian word-boundary ground-truth dataset is bundled in the workspace; real-world Persian word-boundary MAE remains NOT_MEASURED until gold annotations are ingested.',
      'When only PCM audio + transcript are supplied without CTC log-probs or transducer emission frames, HAMTA anchors real speech segments via acoustic VAD and leaves internal words honestly TIMING_UNAVAILABLE (never fabricating proportional splits).',
    ],
    recommendedNextStep:
      'Acquire a permissively licensed Persian/multilingual CTC acoustic model (e.g. Wav2Vec2-CTC / MMS-FA ONNX) for HAMTA Engine 2 and evaluate boundary MAE/P95 against a human-annotated Persian forced-alignment corpus.',
  };
}

/**
 * Backward-compatible SHAHAB alignment facade backed directly by Engine 2 (HAMTA).
 */
export class ShahabAlignmentEngine extends HamtaAlignmentEngine {
  private readonly workspaceRoot: string;

  constructor(workspaceRoot = process.cwd()) {
    super();
    this.workspaceRoot = workspaceRoot;
  }

  public inspectAlignmentCapabilities(): AlignmentCapabilityReport {
    return inspectAlignmentCapabilities(this.workspaceRoot);
  }
}
