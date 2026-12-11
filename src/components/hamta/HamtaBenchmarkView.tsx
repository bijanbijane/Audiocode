import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hamtaAuthedFetch } from '../../security/localSessionFetch';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileAudio,
  FileText,
  Layers,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  buildDefaultBenchmarkCalibrationFixtures,
  type BenchmarkAnnotationReviewState,
  type BenchmarkAnnotationSource,
  type BenchmarkAudioSample,
  type BenchmarkDatasetSnapshot,
  type BenchmarkRunSummary,
  type BenchmarkSampleAnnotationRecord,
  type BenchmarkSpeechStyle,
  type BenchmarkStrategyId,
  type BenchmarkTranscriptSource,
  type BenchmarkWordAnnotation,
  type DatasetSplitRole,
  HamtaBenchmarkSuite,
  type RegressionComparisonReport,
} from '../../hamta/HamtaBenchmarkSuite';
import {
  HamtaAlignmentEngine,
  PERSIAN_ALIGNMENT_EVAL_CATEGORIES,
  preparePersianTextForAlignment,
  type PersianAlignmentEvalCategory,
} from '../../hamta/HamtaAlignmentEngine';
import {
  HamtaOnnxCtcEvidenceProvider,
  parseExternalCtcEvidenceJson,
} from '../../hamta/HamtaCtcEvidenceProvider';
import { BrowserBenchmarkPersistence } from '../../hamta/HamtaBenchmarkPersistence';
import { HamtaAnnotationCanvas } from './HamtaAnnotationCanvas';
import {
  HamtaBenchmarkResultsPanel,
  type HamtaBenchmarkModelInventorySummary,
} from './HamtaBenchmarkResultsPanel';

export interface HamtaStudioHandoffPayload {
  readonly sampleId: string;
  readonly title: string;
  readonly wavBytes: Uint8Array;
  readonly sampleRateHz: number;
  readonly transcriptText: string;
}

export interface HamtaBenchmarkViewProps {
  locale?: 'fa' | 'en';
  persianDigits?: boolean;
  onOpenInStudio?: (payload: HamtaStudioHandoffPayload) => Promise<void> | void;
}

type StudioWorkspaceTab = 'DATASET_MODELS' | 'ANNOTATION_STUDIO' | 'RESULTS_DASHBOARD';

const ALL_STRATEGIES: readonly BenchmarkStrategyId[] = [
  'CTC_VITERBI',
  'TRANSDUCER_LATTICE',
  'VAD_SEGMENT_ANCHORED',
];

const SPEECH_STYLES: readonly BenchmarkSpeechStyle[] = [
  'CLEAN_READ',
  'CONVERSATIONAL',
  'COLLOQUIAL',
  'FAST',
  'SLOW',
  'CONTINUOUS',
  'NOISY',
  'MIXED_CODE_SWITCH',
];

const TRANSCRIPT_SOURCES: readonly BenchmarkTranscriptSource[] = [
  'HUMAN_TRANSCRIPTION',
  'SHAHAB_ASR',
  'INDEPENDENT_SCRIPT',
  'USER_CORRECTED',
];

function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    for (let j = 0; j < chunk.length; j++) {
      binary += String.fromCharCode(chunk[j]);
    }
  }
  return btoa(binary);
}

function encodeMonoPcm16Wav(samples: Float32Array, sampleRateHz: number): Uint8Array {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeAscii = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRateHz, true);
  view.setUint32(28, sampleRateHz * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }
  return new Uint8Array(buf);
}

function reviewStateLabel(
  state: BenchmarkAnnotationReviewState | 'NO_ANNOTATION',
  isFa: boolean,
): string {
  switch (state) {
    case 'APPROVED_GOLD':
      return isFa ? 'تأییدشده (Gold)' : 'Approved Gold';
    case 'IN_REVIEW':
      return isFa ? 'در انتظار بازبینی' : 'In Review';
    case 'REJECTED':
      return isFa ? 'ردشده' : 'Rejected';
    case 'DRAFT':
      return isFa ? 'پیش‌نویس' : 'Draft';
    default:
      return isFa ? 'بدون برچسب' : 'No Annotation';
  }
}

function reviewStateTextClass(state: BenchmarkAnnotationReviewState | 'NO_ANNOTATION'): string {
  switch (state) {
    case 'APPROVED_GOLD':
      return 'text-[var(--avp-success-text)]';
    case 'IN_REVIEW':
      return 'text-[var(--avp-warning-text)]';
    case 'REJECTED':
      return 'text-[var(--avp-danger-text)]';
    default:
      return 'text-[var(--avp-text-secondary)]';
  }
}

interface AnnotationUndoSnapshot {
  readonly words: readonly BenchmarkWordAnnotation[];
  readonly source: BenchmarkAnnotationSource;
}

export const HamtaBenchmarkView: React.FC<HamtaBenchmarkViewProps> = ({
  locale = 'fa',
  onOpenInStudio,
}) => {
  const isFa = locale === 'fa';
  const suiteRef = useRef<HamtaBenchmarkSuite | null>(null);
  const engineRef = useRef<HamtaAlignmentEngine | null>(null);
  const persistenceRef = useRef<BrowserBenchmarkPersistence | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playbackSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playbackRafRef = useRef<number | null>(null);
  const wavInputRef = useRef<HTMLInputElement | null>(null);
  const textGridInputRef = useRef<HTMLInputElement | null>(null);
  const ctcOnnxInputRef = useRef<HTMLInputElement | null>(null);
  const ctcExtDataInputRef = useRef<HTMLInputElement | null>(null);
  const ctcTokensInputRef = useRef<HTMLInputElement | null>(null);
  const ctcJsonInputRef = useRef<HTMLInputElement | null>(null);

  const [hydrated, setHydrated] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<string>('');
  const [activeTab, setActiveTab] = useState<StudioWorkspaceTab>('ANNOTATION_STUDIO');

  const [revision, setRevision] = useState(0);
  const [selectedSampleId, setSelectedSampleId] = useState<string | null>(null);
  const [selectedStrategies, setSelectedStrategies] = useState<BenchmarkStrategyId[]>([
    'CTC_VITERBI',
    'TRANSDUCER_LATTICE',
    'VAD_SEGMENT_ANCHORED',
  ]);
  const [splitFilter, setSplitFilter] = useState<DatasetSplitRole | 'ALL'>('ALL');

  const [snapshotName, setSnapshotName] = useState('Persian Gold Benchmark');
  const [snapshotVersion, setSnapshotVersion] = useState('1.0.1');
  const [activeSnapshot, setActiveSnapshot] = useState<BenchmarkDatasetSnapshot | null>(null);

  // WAV ingestion form state
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadTranscript, setUploadTranscript] = useState('');
  const [uploadTranscriptSource, setUploadTranscriptSource] =
    useState<BenchmarkTranscriptSource>('HUMAN_TRANSCRIPTION');
  const [uploadCategory, setUploadCategory] =
    useState<PersianAlignmentEvalCategory>('CLEAN_STUDIO');
  const [uploadSpeechStyle, setUploadSpeechStyle] =
    useState<BenchmarkSpeechStyle>('CLEAN_READ');
  const [uploadSpeakerId, setUploadSpeakerId] = useState('spk_fa_01');
  const [uploadSessionId, setUploadSessionId] = useState('sess_fa_01');
  const [uploadLicenseName, setUploadLicenseName] = useState('CC-BY-4.0 / Verified Consent');
  const [uploadRightsVerified, setUploadRightsVerified] = useState(true);
  const [uploadSplit, setUploadSplit] = useState<DatasetSplitRole>('UNASSIGNED');
  const [pendingDeleteSampleId, setPendingDeleteSampleId] = useState<string | null>(null);

  // Real ONNX CTC / Evidence state (store File handle rather than pinned Uint8Array for large model memory safety)
  const [ctcModelFile, setCtcModelFile] = useState<File | null>(null);
  const [ctcExternalDataFile, setCtcExternalDataFile] = useState<File | null>(null);
  const [ctcModelName, setCtcModelName] = useState<string>('');
  const [ctcTokensText, setCtcTokensText] = useState<string>('');
  const [ctcProvider, setCtcProvider] = useState<HamtaOnnxCtcEvidenceProvider | null>(null);
  const [ctcBusy, setCtcBusy] = useState(false);

  // Human Annotation Studio state
  const [annotatorId, setAnnotatorId] = useState('annotator_1');
  const [reviewerId, setReviewerId] = useState('reviewer_lead');
  const [reviewNotes, setReviewNotes] = useState('');
  const [newWordText, setNewWordText] = useState('');
  const [newWordStart, setNewWordStart] = useState('0.000');
  const [newWordEnd, setNewWordEnd] = useState('0.350');
  const [selectedWordIds, setSelectedWordIds] = useState<Set<string>>(new Set());
  const [batchShiftMs, setBatchShiftMs] = useState<number>(10);

  // Undo/Redo stacks keyed by sampleId
  const undoStackRef = useRef<Map<string, AnnotationUndoSnapshot[]>>(new Map());
  const redoStackRef = useRef<Map<string, AnnotationUndoSnapshot[]>>(new Map());

  // Waveform / Spectrogram & Audio player controls
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [zoomFactor, setZoomFactor] = useState<number>(1);
  const [panStartSec, setPanStartSec] = useState<number>(0);
  const [showSpectrogram, setShowSpectrogram] = useState<boolean>(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);

  // Benchmark execution state
  const [isRunning, setIsRunning] = useState(false);
  const [runProgress, setRunProgress] = useState<{
    completedSteps: number;
    totalSteps: number;
    sampleId: string;
    strategyId: BenchmarkStrategyId;
  } | null>(null);
  const [runs, setRuns] = useState<BenchmarkRunSummary[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [baselineRunId, setBaselineRunId] = useState<string | null>(null);
  const [regressionStrategy, setRegressionStrategy] =
    useState<BenchmarkStrategyId>('CTC_VITERBI');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<PersianAlignmentEvalCategory | 'ALL'>('ALL');
  const [speechStyleFilter, setSpeechStyleFilter] = useState<BenchmarkSpeechStyle | 'ALL'>('ALL');
  const [reviewFilter, setReviewFilter] = useState<
    BenchmarkAnnotationReviewState | 'NO_ANNOTATION' | 'ALL'
  >('ALL');
  const [originFilter, setOriginFilter] = useState<'ALL' | 'REAL_CORPUS_ONLY' | 'SYNTHETIC_ONLY'>(
    'ALL',
  );
  const [studioTranscriptDraft, setStudioTranscriptDraft] = useState('');
  const [workspaceModels, setWorkspaceModels] = useState<{
    ctcStatus: string;
    ctcDetail: string;
    transducerStatus: string;
    transducerDetail: string;
  }>({
    ctcStatus: 'NOT_AVAILABLE',
    ctcDetail: 'NOT_BUNDLED_ON_DISK (ready for user .onnx + tokens.txt upload)',
    transducerStatus: 'MANIFEST_ONLY_NOT_EXECUTABLE',
    transducerDetail:
      'MANIFEST_ONLY_ON_DISK (1024 BPE tokens.txt present · encoder/decoder/joiner .onnx weights absent)',
  });

  if (!suiteRef.current) {
    const s = new HamtaBenchmarkSuite();
    buildDefaultBenchmarkCalibrationFixtures(s);
    suiteRef.current = s;
    engineRef.current = new HamtaAlignmentEngine();
    persistenceRef.current = new BrowserBenchmarkPersistence();
  }

  // Hydrate persisted Gold corpus from IndexedDB + workspace disk registry (/api/v1/benchmark/hamta/inventory)
  useEffect(() => {
    let cancelled = false;
    const persist = persistenceRef.current;

    const hydrate = async () => {
      try {
        if (persist) {
          const saved = await persist.load();
          if (cancelled) return;
          if (saved && saved.samples.length > 0) {
            const restored = HamtaBenchmarkSuite.fromSerializedState(saved);
            suiteRef.current = restored;
            const restoredRuns = restored.listRuns();
            const restoredSnaps = restored.listSnapshots();
            const restoredSamples = restored.listSamples();
            setRuns(restoredRuns);
            if (restoredRuns.length > 0) {
              setActiveRunId(restoredRuns[restoredRuns.length - 1].runId);
              setBaselineRunId(restoredRuns[0].runId);
            }
            if (restoredSnaps.length > 0) {
              setActiveSnapshot(restoredSnaps[restoredSnaps.length - 1]);
            }
            setSelectedSampleId(restoredSamples[0]?.sampleId ?? null);
            setAutosaveStatus(
              isFa
                ? `بازیابی خودکار از حافظه محلی (${restoredSamples.length} نمونه)`
                : `Restored from local storage (${restoredSamples.length} samples)`,
            );
          }
        }

        // Sync real workspace corpus samples & on-disk acoustic model inventory
        const invRes = await hamtaAuthedFetch('/api/v1/benchmark/hamta/inventory').catch(() => null);
        if (!cancelled && invRes && invRes.ok) {
          const inv = (await invRes.json()) as {
            manifest?: {
              samples?: Array<{
                sampleId: string;
                title: string;
                category: PersianAlignmentEvalCategory;
                speechStyle: BenchmarkSpeechStyle;
                language: 'fa' | 'fa-en';
                speakerId: string;
                sessionId: string;
                speakerCount: number;
                transcriptText: string;
                transcriptSource: BenchmarkTranscriptSource;
                split: DatasetSplitRole;
                licenseInfo: {
                  licenseName: string;
                  rightsVerified: boolean;
                  attribution?: string;
                  evaluationAllowed: boolean;
                  modificationAllowed: boolean;
                };
              }>;
            };
            annotationsBySampleId?: Record<string, BenchmarkSampleAnnotationRecord>;
            runs?: BenchmarkRunSummary[];
            models?: {
              ctcModel: { status: string; message: string };
              transducerModel: { status: string; message: string };
            };
          };
          if (inv.models) {
            setWorkspaceModels({
              ctcStatus: inv.models.ctcModel.status,
              ctcDetail: inv.models.ctcModel.message,
              transducerStatus: inv.models.transducerModel.status,
              transducerDetail: inv.models.transducerModel.message,
            });
          }
          const activeSuite = suiteRef.current;
          let preferredRealSampleId: string | null = null;
          if (activeSuite && inv.manifest?.samples) {
            for (const ws of inv.manifest.samples) {
              preferredRealSampleId = preferredRealSampleId ?? ws.sampleId;
              const existingSample = activeSuite.getSample(ws.sampleId);
              if (!existingSample) {
                const audioRes = await hamtaAuthedFetch(
                  `/api/v1/benchmark/hamta/audio/${encodeURIComponent(ws.sampleId)}`,
                ).catch(() => null);
                if (audioRes && audioRes.ok) {
                  const wavBytes = new Uint8Array(await audioRes.arrayBuffer());
                  activeSuite.registerAudioSampleFromWav({
                    sampleId: ws.sampleId,
                    title: ws.title,
                    category: ws.category,
                    speechStyle: ws.speechStyle,
                    language: ws.language,
                    wavBytes,
                    transcriptText: ws.transcriptText,
                    transcriptSource: ws.transcriptSource,
                    speakerId: ws.speakerId,
                    sessionId: ws.sessionId,
                    speakerCount: ws.speakerCount,
                    split: ws.split,
                    licenseInfo: ws.licenseInfo,
                    actorId: 'workspace_registry',
                  });
                }
              } else if (
                existingSample.transcriptText !== ws.transcriptText ||
                existingSample.title !== ws.title ||
                existingSample.speakerId !== ws.speakerId ||
                existingSample.sessionId !== ws.sessionId
              ) {
                try {
                  activeSuite.updateSampleMetadata(
                    ws.sampleId,
                    {
                      title: ws.title,
                      category: ws.category,
                      speechStyle: ws.speechStyle,
                      language: ws.language,
                      transcriptText: ws.transcriptText,
                      transcriptSource: ws.transcriptSource,
                      speakerId: ws.speakerId,
                      sessionId: ws.sessionId,
                      licenseInfo: ws.licenseInfo,
                    },
                    'workspace_registry',
                  );
                } catch {
                  // Ignore split leakage rejection if stale local split conflicts
                }
              }
              const diskAnn = inv.annotationsBySampleId?.[ws.sampleId];
              const localAnn = activeSuite.getAnnotation(ws.sampleId);
              if (
                diskAnn &&
                (!localAnn ||
                  (diskAnn.reviewState === 'APPROVED_GOLD' &&
                    localAnn.reviewState !== 'APPROVED_GOLD') ||
                  diskAnn.revisionNumber >= localAnn.revisionNumber ||
                  diskAnn.goldHistory.length > localAnn.goldHistory.length)
              ) {
                activeSuite.restoreAnnotationRecord(diskAnn);
              }
            }
          }
          if (inv.runs && inv.runs.length > 0) {
            setRuns((prev) => {
              const seen = new Set(prev.map((r) => r.runId));
              const merged = [...prev];
              for (const r of inv.runs!) {
                if (!seen.has(r.runId)) merged.push(r);
              }
              return merged;
            });
          }
          if (!cancelled && activeSuite) {
            const storedId =
              typeof window !== 'undefined'
                ? window.localStorage.getItem('hamta_benchmark_selected_sample_id')
                : null;
            const validStored = storedId && activeSuite.getSample(storedId) ? storedId : null;
            if (validStored) {
              setSelectedSampleId(validStored);
            } else if (preferredRealSampleId && activeSuite.getSample(preferredRealSampleId)) {
              setSelectedSampleId(preferredRealSampleId);
            }
          }
        }
      } finally {
        if (!cancelled) {
          const curSamples = suiteRef.current?.listSamples() ?? [];
          const curSnaps = suiteRef.current?.listSnapshots() ?? [];
          const realFallback = curSamples.find(
            (s) => suiteRef.current?.getAnnotation(s.sampleId)?.source !== 'SYNTHETIC_FIXTURE',
          );
          setSelectedSampleId((prev) => prev ?? realFallback?.sampleId ?? curSamples[0]?.sampleId ?? null);
          setActiveSnapshot((prev) => prev ?? curSnaps[curSnaps.length - 1] ?? null);
          setRevision((r) => r + 1);
          setHydrated(true);
        }
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [isFa]);

  useEffect(() => {
    if (!hydrated || !selectedSampleId || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem('hamta_benchmark_selected_sample_id', selectedSampleId);
    } catch {
      // ignore storage quota errors
    }
  }, [hydrated, selectedSampleId]);

  // Debounced autosave whenever workspace state changes after hydration
  useEffect(() => {
    if (!hydrated || !suiteRef.current || !persistenceRef.current) return;
    const timer = setTimeout(() => {
      const serialized = suiteRef.current!.serializeWorkspace();
      void persistenceRef.current!.save(serialized).then(() => {
        const t = new Date().toLocaleTimeString(isFa ? 'fa-IR' : 'en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setAutosaveStatus(isFa ? `ذخیره خودکار در ${t}` : `Autosaved at ${t}`);
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [hydrated, revision, runs, isFa]);

  const suite = suiteRef.current;

  const samples: BenchmarkAudioSample[] = useMemo(() => {
    void revision;
    return suite.listSamples();
  }, [suite, revision]);

  const selectedSample = useMemo(
    () => samples.find((s) => s.sampleId === selectedSampleId) ?? samples[0] ?? null,
    [samples, selectedSampleId],
  );

  const filteredSamples = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return samples.filter((s) => {
      const ann = suite.getAnnotation(s.sampleId);
      const rState = ann?.reviewState ?? 'NO_ANNOTATION';
      const isSynth = ann?.source === 'SYNTHETIC_FIXTURE';
      if (originFilter === 'REAL_CORPUS_ONLY' && isSynth) return false;
      if (originFilter === 'SYNTHETIC_ONLY' && !isSynth) return false;
      if (categoryFilter !== 'ALL' && s.category !== categoryFilter) return false;
      if (speechStyleFilter !== 'ALL' && s.speechStyle !== speechStyleFilter) return false;
      if (reviewFilter !== 'ALL' && rState !== reviewFilter) return false;
      if (q) {
        const hay = `${s.sampleId} ${s.title} ${s.transcriptText} ${s.speakerId} ${s.sessionId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    samples,
    suite,
    searchQuery,
    originFilter,
    categoryFilter,
    speechStyleFilter,
    reviewFilter,
  ]);

  const selectedAnnotation: BenchmarkSampleAnnotationRecord | undefined = useMemo(() => {
    void revision;
    if (!selectedSample) return undefined;
    return suite.getAnnotation(selectedSample.sampleId);
  }, [suite, selectedSample, revision]);

  useEffect(() => {
    setStudioTranscriptDraft(selectedSample?.transcriptText ?? '');
  }, [selectedSample?.sampleId, selectedSample?.transcriptText]);

  const currentSnapshot = useMemo(() => {
    void revision;
    return (
      activeSnapshot ??
      suite.createDatasetSnapshot({
        name: snapshotName,
        version: snapshotVersion,
      })
    );
  }, [activeSnapshot, suite, snapshotName, snapshotVersion, revision]);

  const activeRun = useMemo(
    () => runs.find((r) => r.runId === activeRunId) ?? runs[runs.length - 1] ?? null,
    [runs, activeRunId],
  );

  const baselineRun = useMemo(
    () => runs.find((r) => r.runId === baselineRunId) ?? null,
    [runs, baselineRunId],
  );

  const regressionReport: RegressionComparisonReport | null = useMemo(() => {
    if (!baselineRun || !activeRun) return null;
    if (baselineRun.runId === activeRun.runId) return null;
    return suite.compareRegressionRuns({
      baseline: baselineRun,
      current: activeRun,
      strategyId: regressionStrategy,
    });
  }, [suite, baselineRun, activeRun, regressionStrategy]);

  const stopPlayback = useCallback(() => {
    if (playbackRafRef.current !== null) {
      cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
    try {
      playbackSourceRef.current?.stop();
    } catch {
      // Ignore already-stopped source
    }
    playbackSourceRef.current = null;
    setIsPlaying(false);
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
      abortRef.current?.abort();
      void ctcProvider?.dispose();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, [stopPlayback, ctcProvider]);

  useEffect(() => {
    stopPlayback();
    setPlayheadSec(0);
    setZoomFactor(1);
    setPanStartSec(0);
    setSelectedWordIds(new Set());
  }, [selectedSample?.sampleId, stopPlayback]);

  const playAudioSpan = async (
    startAtSec: number,
    spanDurationSec?: number,
    rateOverride?: number,
  ) => {
    if (!selectedSample) return;
    stopPlayback();

    const effectiveRate = rateOverride ?? playbackRate;

    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new Ctor();
      }
      if (audioCtxRef.current.state === 'suspended') {
        await audioCtxRef.current.resume();
      }
      const ctx = audioCtxRef.current;
      const buf = ctx.createBuffer(
        1,
        selectedSample.samples.length,
        selectedSample.sampleRateHz,
      );
      buf.copyToChannel(new Float32Array(selectedSample.samples), 0);
      const source = ctx.createBufferSource();
      source.buffer = buf;
      source.playbackRate.value = effectiveRate;
      source.connect(ctx.destination);

      const offsetSec = Math.max(0, Math.min(selectedSample.durationSec - 0.01, startAtSec));
      const endTargetSec =
        spanDurationSec !== undefined
          ? Math.min(selectedSample.durationSec, offsetSec + Math.max(0.03, spanDurationSec))
          : selectedSample.durationSec;
      const startedWallTime = ctx.currentTime;

      source.onended = () => {
        if (playbackSourceRef.current === source) {
          stopPlayback();
        }
      };

      playbackSourceRef.current = source;
      setIsPlaying(true);
      if (spanDurationSec !== undefined) {
        source.start(0, offsetSec, endTargetSec - offsetSec);
      } else {
        source.start(0, offsetSec);
      }

      const tick = () => {
        if (!playbackSourceRef.current || !audioCtxRef.current) return;
        const elapsedAudioSec = (audioCtxRef.current.currentTime - startedWallTime) * effectiveRate;
        const cur = Math.min(endTargetSec, offsetSec + Math.max(0, elapsedAudioSec));
        setPlayheadSec(cur);
        if (cur < endTargetSec) {
          playbackRafRef.current = requestAnimationFrame(tick);
        }
      };
      playbackRafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleToggleFullPlayback = () => {
    if (!selectedSample) return;
    if (isPlaying) {
      stopPlayback();
      return;
    }
    const startSec = playheadSec >= selectedSample.durationSec - 0.05 ? 0 : playheadSec;
    void playAudioSpan(startSec);
  };

  const handleReplayFromStart = () => {
    if (!selectedSample) return;
    setPlayheadSec(0);
    void playAudioSpan(0);
  };

  const handleSaveDraftNow = async () => {
    if (!selectedSample) return;
    const words = selectedAnnotation?.words ?? [];
    const saved = suite.setSampleAnnotation({
      sampleId: selectedSample.sampleId,
      words,
      source: selectedAnnotation?.source ?? 'HUMAN_ANNOTATOR',
      annotatorId: annotatorId.trim() || 'human_annotator',
      summary: 'Manual Draft save in Annotation Studio',
    });
    try {
      if (persistenceRef.current) {
        await persistenceRef.current.save(suite.serializeWorkspace());
      }
      await hamtaAuthedFetch(`/api/v1/benchmark/hamta/annotations/${encodeURIComponent(saved.sampleId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(saved),
      });
      const t = new Date().toLocaleTimeString(isFa ? 'fa-IR' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setAutosaveStatus(isFa ? `ذخیره پیش‌نویس در ${t}` : `Draft saved at ${t}`);
      setNotice({
        kind: 'ok',
        text: isFa
          ? `پیش‌نویس برچسب‌گذاری (${saved.words.length} واژه · وضعیت ${saved.reviewState}) ذخیره و همگام شد.`
          : `Saved draft annotation (${saved.words.length} words · state ${saved.reviewState}).`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    }
    setRevision((r) => r + 1);
  };

  const pushUndoState = useCallback(
    (sampleId: string) => {
      const current = suite.getAnnotation(sampleId);
      if (!current) return;
      const stack = undoStackRef.current.get(sampleId) ?? [];
      undoStackRef.current.set(sampleId, [
        ...stack.slice(-39),
        {
          words: current.words.map((w) => ({ ...w })),
          source: current.source,
        },
      ]);
      redoStackRef.current.set(sampleId, []);
    },
    [suite],
  );

  const syncAnnotationToWorkspaceDisk = useCallback((record: BenchmarkSampleAnnotationRecord | undefined) => {
    if (!record) return;
    void hamtaAuthedFetch(`/api/v1/benchmark/hamta/annotations/${encodeURIComponent(record.sampleId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    }).catch(() => undefined);
  }, []);

  const updateAnnotationWords = useCallback(
    (
      nextWords: readonly {
        word: string;
        startSec: number;
        endSec: number;
        annotationId?: string;
        ambiguous?: boolean;
        ambiguityNote?: string;
      }[],
      nextSource?: BenchmarkAnnotationSource,
      recordUndo = true,
    ) => {
      if (!selectedSample) return;
      if (recordUndo) {
        pushUndoState(selectedSample.sampleId);
      }
      const source = nextSource ?? selectedAnnotation?.source ?? 'HUMAN_ANNOTATOR';
      const updated = suite.setSampleAnnotation({
        sampleId: selectedSample.sampleId,
        words: nextWords,
        source,
        annotatorId: annotatorId.trim() || 'human_annotator',
      });
      syncAnnotationToWorkspaceDisk(updated);
      setRevision((r) => r + 1);
    },
    [selectedSample, selectedAnnotation, annotatorId, pushUndoState, suite, syncAnnotationToWorkspaceDisk],
  );

  const handleUndo = useCallback(() => {
    if (!selectedSample) return;
    const stack = undoStackRef.current.get(selectedSample.sampleId) ?? [];
    if (stack.length === 0) return;
    const prev = stack[stack.length - 1];
    undoStackRef.current.set(selectedSample.sampleId, stack.slice(0, -1));

    const current = suite.getAnnotation(selectedSample.sampleId);
    if (current) {
      const redo = redoStackRef.current.get(selectedSample.sampleId) ?? [];
      redoStackRef.current.set(selectedSample.sampleId, [
        ...redo.slice(-39),
        { words: current.words.map((w) => ({ ...w })), source: current.source },
      ]);
    }
    const restored = suite.setSampleAnnotation({
      sampleId: selectedSample.sampleId,
      words: prev.words,
      source: prev.source,
      annotatorId: annotatorId.trim() || 'human_annotator',
      summary: 'Undo boundary edit',
    });
    syncAnnotationToWorkspaceDisk(restored);
    setRevision((r) => r + 1);
  }, [selectedSample, suite, annotatorId, syncAnnotationToWorkspaceDisk]);

  const handleRedo = useCallback(() => {
    if (!selectedSample) return;
    const stack = redoStackRef.current.get(selectedSample.sampleId) ?? [];
    if (stack.length === 0) return;
    const next = stack[stack.length - 1];
    redoStackRef.current.set(selectedSample.sampleId, stack.slice(0, -1));

    const current = suite.getAnnotation(selectedSample.sampleId);
    if (current) {
      const undo = undoStackRef.current.get(selectedSample.sampleId) ?? [];
      undoStackRef.current.set(selectedSample.sampleId, [
        ...undo.slice(-39),
        { words: current.words.map((w) => ({ ...w })), source: current.source },
      ]);
    }
    const restored = suite.setSampleAnnotation({
      sampleId: selectedSample.sampleId,
      words: next.words,
      source: next.source,
      annotatorId: annotatorId.trim() || 'human_annotator',
      summary: 'Redo boundary edit',
    });
    syncAnnotationToWorkspaceDisk(restored);
    setRevision((r) => r + 1);
  }, [selectedSample, suite, annotatorId, syncAnnotationToWorkspaceDisk]);

  useEffect(() => {
    if (activeTab !== 'ANNOTATION_STUDIO') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, handleUndo, handleRedo]);

  const handleWavFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const importedSamples: BenchmarkAudioSample[] = [];
    const errors: string[] = [];

    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const title =
          files.length === 1 && uploadTitle.trim()
            ? uploadTitle.trim()
            : file.name.replace(/\.wav$/i, '');
        const transcriptText = files.length === 1 ? uploadTranscript.trim() : '';
        let resolvedSampleId: string | undefined;

        // Persist to workspace Gold Corpus Registry (/data/hamta-gold-corpus/) when backend is online
        const uploadRes = await hamtaAuthedFetch('/api/v1/benchmark/hamta/samples/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: file.name,
            wavBase64: uint8ToBase64(bytes),
            title,
            category: uploadCategory,
            speechStyle: uploadSpeechStyle,
            speakerId: uploadSpeakerId.trim() || undefined,
            sessionId: uploadSessionId.trim() || undefined,
            transcriptText,
            transcriptSource: uploadTranscriptSource,
            split: uploadSplit,
            licenseInfo: {
              licenseName: uploadLicenseName.trim() || 'UNSPECIFIED_INTERNAL_EVAL',
              rightsVerified: uploadRightsVerified,
              evaluationAllowed: true,
            },
            actorId: annotatorId.trim() || 'dataset_curator',
          }),
        }).catch(() => null);

        if (uploadRes && uploadRes.ok) {
          const payload = (await uploadRes.json()) as { sample?: { sampleId?: string } };
          resolvedSampleId = payload.sample?.sampleId;
        }

        const sample = suite.registerAudioSampleFromWav({
          sampleId: resolvedSampleId,
          title,
          category: uploadCategory,
          speechStyle: uploadSpeechStyle,
          wavBytes: bytes,
          transcriptText,
          transcriptSource: uploadTranscriptSource,
          speakerId: uploadSpeakerId.trim() || undefined,
          sessionId: uploadSessionId.trim() || undefined,
          split: uploadSplit,
          licenseInfo: {
            licenseName: uploadLicenseName.trim() || 'UNSPECIFIED_INTERNAL_EVAL',
            rightsVerified: uploadRightsVerified,
            evaluationAllowed: true,
          },
          actorId: annotatorId.trim() || 'dataset_curator',
        });
        importedSamples.push(sample);
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (importedSamples.length > 0) {
      setSelectedSampleId(importedSamples[importedSamples.length - 1].sampleId);
      setActiveSnapshot(null);
      setRevision((r) => r + 1);
    }

    if (errors.length > 0 && importedSamples.length === 0) {
      setNotice({ kind: 'err', text: errors.join(' | ') });
    } else if (importedSamples.length === 1 && errors.length === 0) {
      const s = importedSamples[0];
      setNotice({
        kind: 'ok',
        text: isFa
          ? `فایل WAV «${s.title}» (${s.sampleRateHz}Hz · ${s.channelsSource}ch · ${s.durationSec.toFixed(2)}s) ثبت شد.`
          : `Imported WAV "${s.title}" (${s.sampleRateHz}Hz · ${s.channelsSource}ch · ${s.durationSec.toFixed(2)}s).`,
      });
    } else if (importedSamples.length > 0) {
      setNotice({
        kind: errors.length > 0 ? 'warn' : 'ok',
        text: isFa
          ? `${importedSamples.length} فایل WAV به‌صورت دسته‌ای ثبت شد${errors.length > 0 ? ` (${errors.length} خطا)` : ''}.`
          : `Batch imported ${importedSamples.length} WAV file(s)${errors.length > 0 ? ` (${errors.length} failed)` : ''}.`,
      });
    }
  };

  const handleTextGridImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedSample) return;
    try {
      pushUndoState(selectedSample.sampleId);
      const content = await file.text();
      const rec = suite.importTextGridAnnotation({
        sampleId: selectedSample.sampleId,
        textGridContent: content,
        source: 'EXTERNAL_TEXTGRID',
        annotatorId: annotatorId.trim() || file.name,
      });
      syncAnnotationToWorkspaceDisk(rec);
      setRevision((r) => r + 1);
      setNotice({
        kind: rec.auditReport.readyForGoldApproval ? 'ok' : 'warn',
        text: rec.auditReport.readyForGoldApproval
          ? isFa
            ? `${rec.words.length} واژه از TextGrid وارد و آماده بررسی Gold شد.`
            : `Imported ${rec.words.length} verified words from TextGrid.`
          : rec.validationReport.errors.join(' | ') ||
            (isFa
              ? `${rec.words.length} واژه وارد شد اما نیاز به تطبیق با متن دارد.`
              : `Imported ${rec.words.length} words; inspect transcript audit warnings.`),
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleLoadRealCtcOnnx = async () => {
    if (!ctcModelFile || !ctcTokensText.trim()) {
      setNotice({
        kind: 'warn',
        text: isFa
          ? 'فایل .onnx مدل CTC و فایل tokens.txt هر دو الزامی هستند.'
          : 'Both a .onnx CTC model file and tokens.txt vocabulary are required.',
      });
      return;
    }
    setCtcBusy(true);
    try {
      if (ctcProvider) {
        await ctcProvider.dispose();
        setCtcProvider(null);
      }
      const provider = await HamtaOnnxCtcEvidenceProvider.create({
        modelFile: ctcModelFile,
        externalDataFile: ctcExternalDataFile
          ? { path: ctcExternalDataFile.name, file: ctcExternalDataFile }
          : undefined,
        tokensText: ctcTokensText,
        modelId: ctcModelName || ctcModelFile.name,
        modelRevision: 'user-local',
      });
      setCtcProvider(provider);
      const mb = (provider.contractSummary.modelSizeBytes / (1024 * 1024)).toFixed(1);
      setNotice({
        kind: 'ok',
        text: isFa
          ? `مدل واقعی CTC (${mb}MB · ورودی ${provider.contractSummary.inputLayout}) بارگذاری شد (vocab=${provider.vocab.vocabSize}، blankId=${provider.vocab.blankId}).`
          : `Loaded real CTC ONNX session (${mb}MB · ${provider.contractSummary.inputLayout}, vocab=${provider.vocab.vocabSize}, blankId=${provider.vocab.blankId}).`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCtcBusy(false);
    }
  };

  const handleExtractCtcForSelectedSample = async () => {
    if (!selectedSample || !ctcProvider) return;
    setCtcBusy(true);
    try {
      const evidence = await ctcProvider.extractCtcEvidence({
        audioSamples: selectedSample.samples,
        sampleRateHz: selectedSample.sampleRateHz,
      });
      suite.attachCtcEvidenceToSample(
        selectedSample.sampleId,
        evidence,
        `Extracted ${evidence.logProbsPerFrame.length} frames via ONNX (${ctcProvider.modelId})`,
      );
      setRevision((r) => r + 1);
      setNotice({
        kind: 'ok',
        text: isFa
          ? `${evidence.logProbsPerFrame.length} فریم شواهد CTC روی نمونه «${selectedSample.title}» استخراج شد.`
          : `Extracted ${evidence.logProbsPerFrame.length} CTC frames for "${selectedSample.title}".`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCtcBusy(false);
    }
  };

  const handleImportExternalCtcJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedSample) return;
    try {
      const raw = await file.text();
      const evidence = parseExternalCtcEvidenceJson(raw);
      suite.attachCtcEvidenceToSample(
        selectedSample.sampleId,
        evidence,
        `Imported precomputed CTC posteriors (${file.name})`,
      );
      setRevision((r) => r + 1);
      setNotice({
        kind: 'ok',
        text: isFa
          ? `شواهد CTC از ${file.name} (${evidence.logProbsPerFrame.length} فریم) متصل شد.`
          : `Attached external CTC posteriors (${evidence.logProbsPerFrame.length} frames).`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleAddAnnotationWord = () => {
    if (!selectedSample || !newWordText.trim()) return;
    const start = Number(newWordStart);
    const end = Number(newWordEnd);
    const existing = selectedAnnotation?.words ?? [];
    updateAnnotationWords([
      ...existing,
      {
        word: newWordText.trim(),
        startSec: Number.isFinite(start) ? start : 0,
        endSec: Number.isFinite(end) ? end : 0.35,
      },
    ]);
    setNewWordText('');
    const nextStart = Number.isFinite(end) ? Math.min(selectedSample.durationSec, end + 0.02) : 0.37;
    const nextEnd = Math.min(selectedSample.durationSec, nextStart + 0.35);
    setNewWordStart(nextStart.toFixed(3));
    setNewWordEnd(nextEnd.toFixed(3));
  };

  const handleRunBenchmark = async () => {
    if (isRunning) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setIsRunning(true);
    setRunProgress(null);
    setNotice(null);

    try {
      const snap = suite.createDatasetSnapshot({
        name: snapshotName,
        version: snapshotVersion,
      });
      setActiveSnapshot(snap);

      const summary = await suite.runBenchmark({
        snapshot: snap,
        splitFilter,
        onlyApprovedGold: true,
        strategies: selectedStrategies,
        engine: engineRef.current ?? undefined,
        abortSignal: ctrl.signal,
        onProgress: (p) => setRunProgress(p),
      });
      setRuns((prev) => [...prev, summary]);
      setActiveRunId(summary.runId);
      if (!baselineRunId && summary.sampleRuns.length > 0) {
        setBaselineRunId(summary.runId);
      }
      if (summary.sampleRuns.length > 0) {
        void hamtaAuthedFetch('/api/v1/benchmark/hamta/runs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(summary),
        }).catch(() => undefined);
      }
      setActiveTab('RESULTS_DASHBOARD');
      const noGoldExecuted = summary.sampleRuns.length === 0 && snap.approvedGoldCount === 0;
      setNotice({
        kind: summary.cancelled || noGoldExecuted ? 'warn' : 'ok',
        text: summary.cancelled
          ? isFa
            ? 'اجرای بنچمارک پیش از اتمام لغو شد.'
            : 'Benchmark execution was cancelled.'
          : noGoldExecuted
            ? isFa
              ? `بنچمارک واقعی انجام نشد (NOT_MEASURED): هیچ نمونه APPROVED_GOLD وجود ندارد (${summary.excludedSamplesSummary?.draft ?? 0} پیش‌نویس، ${summary.excludedSamplesSummary?.inReview ?? 0} در انتظار بازبینی، ${summary.excludedSamplesSummary?.syntheticFixture ?? 0} فیکسچر مصنوعی حذف شدند).`
              : `Benchmark NOT_MEASURED: 0 APPROVED_GOLD samples (${summary.excludedSamplesSummary?.draft ?? 0} draft, ${summary.excludedSamplesSummary?.inReview ?? 0} in review, ${summary.excludedSamplesSummary?.syntheticFixture ?? 0} synthetic excluded).`
            : isFa
              ? `بنچمارک روی نمونه‌های APPROVED_GOLD کامل شد (${summary.sampleRuns.length} نتیجه · ${summary.processingDurationMs.toFixed(1)} ms).`
              : `APPROVED_GOLD benchmark completed (${summary.sampleRuns.length} runs in ${summary.processingDurationMs.toFixed(1)}ms).`,
      });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsRunning(false);
    }
  };

  const undoCount = selectedSample
    ? (undoStackRef.current.get(selectedSample.sampleId)?.length ?? 0)
    : 0;
  const redoCount = selectedSample
    ? (redoStackRef.current.get(selectedSample.sampleId)?.length ?? 0)
    : 0;

  return (
    <div
      data-testid="hamta-benchmark-view"
      dir={isFa ? 'rtl' : 'ltr'}
      className="space-y-5 text-[var(--avp-text)]"
    >
      {/* Top Header & Snapshot Execution Strip */}
      <div className="border-b border-[var(--avp-border)] pb-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-lg font-bold tracking-tight text-[var(--avp-text)]">
            {isFa
              ? 'آزمایشگاه اعتبارسنجی همتا — پیکره Gold، برچسب‌گذاری و بنچمارک'
              : 'HAMTA Validation Lab — Gold Corpus, Annotation & Benchmark'}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--avp-text-secondary)] font-mono tabular-nums">
            <span>{currentSnapshot.name}</span>
            <span aria-hidden="true">·</span>
            <span>v{currentSnapshot.version}</span>
            <span aria-hidden="true">·</span>
            <span dir="ltr">SHA256:{currentSnapshot.snapshotSha256.slice(0, 12)}</span>
            <span aria-hidden="true">·</span>
            <span>
              {isFa
                ? `${samples.length} نمونه · ${currentSnapshot.approvedGoldCount} تاییدشده Gold`
                : `${samples.length} samples · ${currentSnapshot.approvedGoldCount} Gold`}
            </span>
            {autosaveStatus && (
              <>
                <span aria-hidden="true">·</span>
                <span data-testid="benchmark-autosave-status">{autosaveStatus}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label={isFa ? 'فیلتر Split' : 'Split filter'}
            value={splitFilter}
            onChange={(e) => setSplitFilter(e.target.value as DatasetSplitRole | 'ALL')}
            dir="ltr"
            className="h-9 px-2.5 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] text-xs font-mono"
          >
            <option value="ALL">ALL SPLITS</option>
            <option value="TRAIN">TRAIN</option>
            <option value="VALIDATION">VALIDATION</option>
            <option value="TEST">TEST</option>
            <option value="UNASSIGNED">UNASSIGNED</option>
          </select>
          <input
            type="text"
            aria-label={isFa ? 'نسخه دیتاست' : 'Snapshot version'}
            value={snapshotVersion}
            onChange={(e) => setSnapshotVersion(e.target.value)}
            dir="ltr"
            className="w-24 h-9 px-2.5 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] text-xs font-mono tabular-nums"
          />
          <button
            type="button"
            data-testid="btn-freeze-benchmark-snapshot"
            onClick={() => {
              const snap = suite.createDatasetSnapshot({
                name: snapshotName,
                version: snapshotVersion,
              });
              setActiveSnapshot(snap);
              setRevision((r) => r + 1);
              setNotice({
                kind: 'ok',
                text: isFa
                  ? `نسخه ${snap.version} دیتاست ثبت شد (${snap.snapshotSha256.slice(0, 10)}).`
                  : `Frozen dataset snapshot ${snap.version}.`,
              });
            }}
            className="h-9 px-3 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isFa ? 'ثبت نسخه دیتاست' : 'Freeze Snapshot'}
          </button>
          {isRunning ? (
            <button
              type="button"
              data-testid="btn-cancel-benchmark"
              onClick={() => abortRef.current?.abort()}
              className="h-9 px-4 rounded-md bg-[var(--avp-danger-solid)] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isFa ? 'لغو اجرا' : 'Cancel Run'}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="btn-run-benchmark"
              disabled={selectedStrategies.length === 0 || samples.length === 0}
              onClick={() => void handleRunBenchmark()}
              className="h-9 px-4 rounded-md bg-[var(--avp-brand-solid)] text-[var(--avp-on-brand)] hover:brightness-105 disabled:opacity-50 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isFa ? 'اجرای بنچمارک' : 'Run Benchmark'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Gold Corpus Honesty Status */}
      <div
        data-testid="hamta-gold-corpus-status"
        className={`p-3 rounded-md border text-xs flex items-start gap-2.5 ${
          currentSnapshot.goldCorpusStatus.status === 'GOLD_CORPUS_PRESENT'
            ? 'border-[var(--avp-success)]/40 bg-[var(--avp-success-soft)]/50'
            : 'border-[var(--avp-warning)]/40 bg-[var(--avp-warning-soft)]/50'
        }`}
      >
        {currentSnapshot.goldCorpusStatus.status === 'GOLD_CORPUS_PRESENT' ? (
          <CheckCircle2 className="w-4 h-4 text-[var(--avp-success)] shrink-0 mt-0.5" />
        ) : (
          <AlertTriangle className="w-4 h-4 text-[var(--avp-warning)] shrink-0 mt-0.5" />
        )}
        <div className="space-y-0.5">
          <div className="font-semibold font-mono" dir="ltr">
            {currentSnapshot.goldCorpusStatus.status}
          </div>
          <p className="text-[var(--avp-text-secondary)]">
            {currentSnapshot.goldCorpusStatus.status === 'GOLD_CORPUS_PRESENT'
              ? isFa
                ? `${currentSnapshot.approvedGoldCount} نمونه مرجع انسانی تاییدشده (APPROVED_GOLD) آماده اندازه‌گیری دقت واقعی است.`
                : currentSnapshot.goldCorpusStatus.message
              : isFa
                ? 'هیچ برچسب انسانی تاییدشده (APPROVED_GOLD) در پیکره وجود ندارد؛ نتایج فیکسچرهای مصنوعی هرگز به عنوان دقت واقعی گزارش نمی‌شوند.'
                : currentSnapshot.goldCorpusStatus.message}
          </p>
        </div>
      </div>

      {/* Primary Segmented Navigation + Strategy Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={isFa ? 'بخش‌های آزمایشگاه' : 'Benchmark Lab Sections'}
          className="inline-flex items-center gap-1 p-1 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface-shell)]"
        >
          {(
            [
              {
                id: 'DATASET_MODELS',
                labelFa: '۱. پیکره داده، Split و مدل‌ها',
                labelEn: '1. Dataset, Splits & Models',
              },
              {
                id: 'ANNOTATION_STUDIO',
                labelFa: '۲. استودیوی برچسب‌گذاری انسانی',
                labelEn: '2. Human Annotation Studio',
              },
              {
                id: 'RESULTS_DASHBOARD',
                labelFa: '۳. داشبورد نتایج و تحلیل خطا',
                labelEn: '3. Results & Error Dashboard',
              },
            ] as const
          ).map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`tab-benchmark-${t.id}`}
                onClick={() => setActiveTab(t.id)}
                className={`h-8 px-3 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[var(--avp-surface)] text-[var(--avp-text)] border border-[var(--avp-border)]'
                    : 'text-[var(--avp-text-secondary)] hover:text-[var(--avp-text)]'
                }`}
              >
                {isFa ? t.labelFa : t.labelEn}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {ALL_STRATEGIES.map((st) => {
            const checked = selectedStrategies.includes(st);
            return (
              <label key={st} className="inline-flex items-center gap-1.5 font-mono cursor-pointer">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setSelectedStrategies((prev) =>
                      checked ? prev.filter((x) => x !== st) : [...prev, st],
                    )
                  }
                />
                <span>{st}</span>
              </label>
            );
          })}
        </div>
      </div>

      {notice && (
        <div
          role="status"
          data-testid="benchmark-notice-banner"
          className={`p-3 rounded-md border text-xs flex items-center gap-2 ${
            notice.kind === 'err'
              ? 'border-[var(--avp-danger)]/50 bg-[var(--avp-danger-soft)] text-[var(--avp-danger-text)]'
              : notice.kind === 'warn'
                ? 'border-[var(--avp-warning)]/50 bg-[var(--avp-warning-soft)] text-[var(--avp-warning-text)]'
                : 'border-[var(--avp-success)]/50 bg-[var(--avp-success-soft)] text-[var(--avp-success-text)]'
          }`}
        >
          <span>{notice.text}</span>
        </div>
      )}

      {isRunning && runProgress && (
        <div className="p-3 rounded-md border border-[var(--avp-border)] bg-[var(--avp-surface)] text-xs flex items-center justify-between font-mono tabular-nums">
          <span>
            {isFa ? 'در حال ارزیابی:' : 'Evaluating:'} {runProgress.sampleId} ({runProgress.strategyId})
          </span>
          <span>
            {runProgress.completedSteps} / {runProgress.totalSteps}
          </span>
        </div>
      )}

      {/* TAB 1: DATASET, SPLITS & REAL ONNX MODEL LOADER */}
      {activeTab === 'DATASET_MODELS' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
            {/* WAV Registration with Speaker, Session, Transcript Source & License */}
            <section className="border border-[var(--avp-border)] bg-[var(--avp-surface)] rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)] flex items-center justify-between">
                <h2 className="text-xs font-bold">
                  {isFa ? 'ورود فایل صوتی WAV و ثبت متادیتای پیکره' : 'Ingest WAV & Corpus Metadata'}
                </h2>
                <span className="text-[11px] font-mono text-[var(--avp-text-secondary)]">
                  8 / 16 / 24 / 32-bit RIFF
                </span>
              </div>
              <div className="p-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    placeholder={isFa ? 'نام دیتاست' : 'Dataset name'}
                    value={snapshotName}
                    onChange={(e) => setSnapshotName(e.target.value)}
                    className="h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)]"
                  />
                  <input
                    type="text"
                    placeholder={isFa ? 'عنوان نمونه (اختیاری)' : 'Sample title'}
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value)}
                    className="h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)]"
                  />
                  <input
                    type="text"
                    placeholder={isFa ? 'شناسه گوینده (Speaker ID)' : 'Speaker ID'}
                    value={uploadSpeakerId}
                    onChange={(e) => setUploadSpeakerId(e.target.value)}
                    dir="ltr"
                    className="h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono"
                  />
                  <input
                    type="text"
                    placeholder={isFa ? 'شناسه نشست ضبط (Session ID)' : 'Session ID'}
                    value={uploadSessionId}
                    onChange={(e) => setUploadSessionId(e.target.value)}
                    dir="ltr"
                    className="h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono"
                  />
                  <select
                    aria-label={isFa ? 'دسته‌بندی ارزیابی' : 'Category'}
                    value={uploadCategory}
                    onChange={(e) => setUploadCategory(e.target.value as PersianAlignmentEvalCategory)}
                    className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono"
                  >
                    {PERSIAN_ALIGNMENT_EVAL_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <select
                    aria-label={isFa ? 'نوع گفتار' : 'Speech style'}
                    value={uploadSpeechStyle}
                    onChange={(e) => setUploadSpeechStyle(e.target.value as BenchmarkSpeechStyle)}
                    className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono"
                  >
                    {SPEECH_STYLES.map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                  <select
                    aria-label={isFa ? 'منبع متن' : 'Transcript source'}
                    value={uploadTranscriptSource}
                    onChange={(e) => setUploadTranscriptSource(e.target.value as BenchmarkTranscriptSource)}
                    className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono"
                  >
                    {TRANSCRIPT_SOURCES.map((ts) => (
                      <option key={ts} value={ts}>{ts}</option>
                    ))}
                  </select>
                  <select
                    aria-label={isFa ? 'Split هدف' : 'Target split'}
                    value={uploadSplit}
                    onChange={(e) => setUploadSplit(e.target.value as DatasetSplitRole)}
                    className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono"
                  >
                    <option value="UNASSIGNED">UNASSIGNED</option>
                    <option value="TRAIN">TRAIN</option>
                    <option value="VALIDATION">VALIDATION</option>
                    <option value="TEST">TEST</option>
                  </select>
                </div>

                <textarea
                  rows={2}
                  placeholder={isFa ? 'متن دقیق فارسی نمونه...' : 'Exact Persian transcript text...'}
                  value={uploadTranscript}
                  onChange={(e) => setUploadTranscript(e.target.value)}
                  className="w-full p-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] resize-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label={isFa ? 'مجوز داده' : 'Dataset license'}
                      value={uploadLicenseName}
                      onChange={(e) => setUploadLicenseName(e.target.value)}
                      dir="ltr"
                      className="w-48 h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono text-[11px]"
                    />
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={uploadRightsVerified}
                        onChange={(e) => setUploadRightsVerified(e.target.checked)}
                      />
                      <span>{isFa ? 'حقوق استفاده تأییدشده' : 'Rights Verified'}</span>
                    </label>
                  </div>

                  <div>
                    <input
                      ref={wavInputRef}
                      type="file"
                      multiple
                      accept=".wav,audio/wav"
                      onChange={(e) => void handleWavFileUpload(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      data-testid="btn-upload-benchmark-wav"
                      onClick={() => wavInputRef.current?.click()}
                      className="h-9 px-4 rounded bg-[var(--avp-brand-solid)] text-[var(--avp-on-brand)] hover:brightness-105 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isFa ? 'ورود تکی / دسته‌ای WAV' : 'Upload WAV Batch'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Acoustic Model Registry & Real ONNX CTC / Transducer Inspector */}
            <section className="border border-[var(--avp-border)] bg-[var(--avp-surface)] rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)] flex items-center justify-between">
                <h2 className="text-xs font-bold flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-[var(--avp-brand)]" aria-hidden="true" />
                  <span>{isFa ? 'بازرسی و بارگذاری مدل‌های آکوستیک (CTC و Transducer)' : 'Acoustic Model Inventory & Loader (CTC / Transducer)'}</span>
                </h2>
              </div>
              <div className="p-4 space-y-3 text-xs">
                <div className="border border-[var(--avp-border)] rounded p-3 space-y-1.5 bg-[var(--avp-bg)] font-mono text-[11px]" dir="ltr">
                  <div>
                    <span className="font-semibold">Workspace CTC ONNX:</span>{' '}
                    <span className={ctcProvider ? 'text-[var(--avp-success-text)]' : 'text-[var(--avp-warning-text)]'}>
                      {ctcProvider
                        ? `USER_LOADED (${ctcProvider.modelId} · vocab=${ctcProvider.vocab.vocabSize})`
                        : workspaceModels.ctcDetail}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold">Workspace Transducer (persian-zipformer-transducer):</span>{' '}
                    <span className="text-[var(--avp-warning-text)]">
                      {workspaceModels.transducerDetail}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <input
                      ref={ctcOnnxInputRef}
                      type="file"
                      accept=".onnx"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        setCtcModelFile(f);
                        setCtcModelName(`${f.name} (${(f.size / (1024 * 1024)).toFixed(1)} MB)`);
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      data-testid="btn-select-ctc-onnx"
                      onClick={() => ctcOnnxInputRef.current?.click()}
                      className="w-full h-8 px-3 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] hover:bg-[var(--avp-hover)] text-xs font-mono truncate cursor-pointer"
                    >
                      {ctcModelName || (isFa ? 'انتخاب فایل مدل CTC (.onnx)' : 'Select CTC .onnx model')}
                    </button>
                    <input
                      ref={ctcExtDataInputRef}
                      type="file"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) setCtcExternalDataFile(f);
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => ctcExtDataInputRef.current?.click()}
                      className="w-full h-7 px-2 rounded border border-dashed border-[var(--avp-border)] bg-[var(--avp-bg)] hover:bg-[var(--avp-hover)] text-[11px] font-mono text-[var(--avp-text-secondary)] truncate cursor-pointer"
                    >
                      {ctcExternalDataFile
                        ? `${ctcExternalDataFile.name} (${(ctcExternalDataFile.size / (1024 * 1024)).toFixed(1)} MB)`
                        : isFa
                          ? 'فایل وزن جانبی .onnx_data (اختیاری برای مدل‌های حجیم)'
                          : 'Optional external weights (.onnx_data for large models)'}
                    </button>
                  </div>
                  <div>
                    <input
                      ref={ctcTokensInputRef}
                      type="file"
                      accept=".txt,.json"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        setCtcTokensText(await f.text());
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      data-testid="btn-select-ctc-tokens"
                      onClick={() => ctcTokensInputRef.current?.click()}
                      className="w-full h-8 px-3 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] hover:bg-[var(--avp-hover)] text-xs font-mono truncate cursor-pointer"
                    >
                      {ctcTokensText
                        ? `tokens.txt (${ctcTokensText.split('\n').length} lines)`
                        : isFa
                          ? 'انتخاب فایل tokens.txt / vocab'
                          : 'Select tokens.txt / vocab'}
                    </button>
                    <p className="mt-1 text-[10px] text-[var(--avp-text-secondary)]">
                      {isFa
                        ? 'فایل واژگان باید دقیقاً با کلاس‌های خروجی مدل CTC هم‌اندازه باشد.'
                        : 'Vocabulary size and blank ID must match the CTC model output tensor.'}
                    </p>
                  </div>
                </div>

                {ctcProvider && (
                  <div
                    data-testid="ctc-contract-summary"
                    dir="ltr"
                    className="p-2.5 rounded border border-[var(--avp-success)]/40 bg-[var(--avp-success-soft)]/25 font-mono text-[11px] space-y-1"
                  >
                    <div>
                      inputs: [{ctcProvider.contractSummary.inputNames.join(', ')}] · layout:{' '}
                      {ctcProvider.contractSummary.inputLayout} ({ctcProvider.contractSummary.expectedSampleRateHz}Hz)
                    </div>
                    <div>
                      outputs: [{ctcProvider.contractSummary.outputNames.join(', ')}] · vocab:{' '}
                      {ctcProvider.contractSummary.vocabSize} · blankId:{' '}
                      {ctcProvider.contractSummary.blankId} · memory:{' '}
                      {ctcProvider.contractSummary.memoryOptimizationMode}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="btn-load-ctc-onnx"
                    disabled={ctcBusy || !ctcModelFile || !ctcTokensText}
                    onClick={() => void handleLoadRealCtcOnnx()}
                    className="h-8 px-3 rounded bg-[var(--avp-brand-solid)] text-[var(--avp-on-brand)] disabled:opacity-40 text-xs font-semibold cursor-pointer"
                  >
                    {isFa ? 'اعتبارسنجی و بارگذاری CTC ONNX' : 'Load & Verify CTC ONNX'}
                  </button>
                  <button
                    type="button"
                    data-testid="btn-run-ctc-inference"
                    disabled={ctcBusy || !ctcProvider || !selectedSample}
                    onClick={() => void handleExtractCtcForSelectedSample()}
                    className="h-8 px-3 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] disabled:opacity-40 text-xs cursor-pointer"
                  >
                    {isFa ? 'استخراج فریم‌های CTC روی نمونه انتخابی' : 'Run CTC Inference on Selected Sample'}
                  </button>
                  <input
                    ref={ctcJsonInputRef}
                    type="file"
                    accept=".json,.ctc.json"
                    onChange={(e) => void handleImportExternalCtcJson(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={!selectedSample}
                    onClick={() => ctcJsonInputRef.current?.click()}
                    className="h-8 px-3 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] disabled:opacity-40 text-xs cursor-pointer"
                  >
                    {isFa ? 'ورود شواهد .ctc.json' : 'Attach .ctc.json'}
                  </button>
                </div>
              </div>
            </section>
          </div>

          {/* Dataset Table + Speaker/Session Disjoint Split Governance */}
          <section className="border border-[var(--avp-border)] bg-[var(--avp-surface)] rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-xs font-bold flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-[var(--avp-brand)]" aria-hidden="true" />
                  <span>{isFa ? 'جدول نمونه‌های پیکره و جداسازی Train / Val / Test' : 'Corpus Samples & Speaker-Disjoint Splits'}</span>
                </h2>
                <span
                  className={`text-xs font-mono ${
                    currentSnapshot.splitIntegrity.passed
                      ? 'text-[var(--avp-success-text)]'
                      : 'text-[var(--avp-danger-text)]'
                  }`}
                >
                  {currentSnapshot.splitIntegrity.passed
                    ? isFa
                      ? 'بدون نشت گوینده/نشست'
                      : 'SPLIT_DISJOINT_OK'
                    : isFa
                      ? 'هشدار نشت بین Splitها!'
                      : 'SPLIT_LEAKAGE_DETECTED'}
                </span>
              </div>
              <button
                type="button"
                data-testid="btn-auto-split-corpus"
                onClick={() => {
                  const rep = suite.autoAssignDisjointSplits();
                  setActiveSnapshot(
                    suite.createDatasetSnapshot({ name: snapshotName, version: snapshotVersion }),
                  );
                  setRevision((r) => r + 1);
                  setNotice({
                    kind: rep.passed ? 'ok' : 'warn',
                    text: isFa
                      ? `جداسازی بدون نشت انجام شد (TRAIN:${rep.splitCounts.TRAIN} / VAL:${rep.splitCounts.VALIDATION} / TEST:${rep.splitCounts.TEST}).`
                      : `Disjoint splits updated (TRAIN:${rep.splitCounts.TRAIN} / VAL:${rep.splitCounts.VALIDATION} / TEST:${rep.splitCounts.TEST}).`,
                  });
                }}
                className="h-8 px-3 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] text-xs font-medium cursor-pointer"
              >
                {isFa ? 'تقسیم خودکار بدون نشت گوینده/نشست' : 'Auto-Assign Disjoint Splits'}
              </button>
            </div>

              <div className="px-4 py-2.5 border-b border-[var(--avp-border)] bg-[var(--avp-bg)] flex flex-wrap items-center gap-2 text-xs">
                <input
                  type="search"
                  data-testid="input-search-benchmark-samples"
                  placeholder={isFa ? 'جست‌وجو در عنوان، متن، گوینده، نشست...' : 'Search title, transcript, speaker, session...'}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-60 h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] text-xs"
                />
                <select
                  aria-label={isFa ? 'فیلتر منشأ' : 'Origin filter'}
                  value={originFilter}
                  onChange={(e) =>
                    setOriginFilter(e.target.value as 'ALL' | 'REAL_CORPUS_ONLY' | 'SYNTHETIC_ONLY')
                  }
                  className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] text-xs"
                >
                  <option value="ALL">{isFa ? 'همه نمونه‌ها' : 'All Origins'}</option>
                  <option value="REAL_CORPUS_ONLY">{isFa ? 'فقط صوت‌های واقعی پیکره' : 'Real Corpus Audio Only'}</option>
                  <option value="SYNTHETIC_ONLY">{isFa ? 'فیکسچرهای کالیبراسیون' : 'Synthetic Calibration'}</option>
                </select>
                <select
                  aria-label={isFa ? 'فیلتر دسته‌بندی' : 'Category filter'}
                  value={categoryFilter}
                  onChange={(e) =>
                    setCategoryFilter(e.target.value as PersianAlignmentEvalCategory | 'ALL')
                  }
                  dir="ltr"
                  className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] font-mono text-xs"
                >
                  <option value="ALL">ALL CATEGORIES</option>
                  {PERSIAN_ALIGNMENT_EVAL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  aria-label={isFa ? 'فیلتر سبک گفتار' : 'Speech style filter'}
                  value={speechStyleFilter}
                  onChange={(e) => setSpeechStyleFilter(e.target.value as BenchmarkSpeechStyle | 'ALL')}
                  dir="ltr"
                  className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] font-mono text-xs"
                >
                  <option value="ALL">ALL STYLES</option>
                  {SPEECH_STYLES.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
                <select
                  aria-label={isFa ? 'فیلتر وضعیت Gold' : 'Review filter'}
                  value={reviewFilter}
                  onChange={(e) =>
                    setReviewFilter(
                      e.target.value as BenchmarkAnnotationReviewState | 'NO_ANNOTATION' | 'ALL',
                    )
                  }
                  dir="ltr"
                  className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] font-mono text-xs"
                >
                  <option value="ALL">ALL REVIEW STATES</option>
                  <option value="APPROVED_GOLD">APPROVED_GOLD</option>
                  <option value="IN_REVIEW">IN_REVIEW</option>
                  <option value="DRAFT">DRAFT</option>
                  <option value="REJECTED">REJECTED</option>
                  <option value="NO_ANNOTATION">NO_ANNOTATION</option>
                </select>
                <span className="text-[11px] font-mono tabular-nums text-[var(--avp-text-secondary)] ms-auto">
                  {filteredSamples.length} / {samples.length}
                </span>
              </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[var(--avp-surface-shell)] text-[var(--avp-text-secondary)] border-b border-[var(--avp-border)]">
                  <tr>
                    <th className="py-2 px-3 text-start">{isFa ? 'عنوان / صوت' : 'Sample / Audio'}</th>
                    <th className="py-2 px-3 text-start">{isFa ? 'گوینده / نشست' : 'Speaker / Session'}</th>
                    <th className="py-2 px-3 text-start">{isFa ? 'مجوز و منبع' : 'License / Source'}</th>
                    <th className="py-2 px-3 text-start">{isFa ? 'نوع گفتار' : 'Speech Style'}</th>
                    <th className="py-2 px-3 text-start">{isFa ? 'Split' : 'Split'}</th>
                    <th className="py-2 px-3 text-start">{isFa ? 'وضعیت Gold' : 'Review Status'}</th>
                    <th className="py-2 px-3 text-end">{isFa ? 'اقدام' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--avp-border)]">
                  {filteredSamples.map((s) => {
                    const ann = suite.getAnnotation(s.sampleId);
                    const rState = ann?.reviewState ?? 'NO_ANNOTATION';
                    const isDeleting = pendingDeleteSampleId === s.sampleId;
                    return (
                      <tr key={s.sampleId} className="hover:bg-[var(--avp-hover)]/40">
                        <td className="py-2 px-3">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSampleId(s.sampleId);
                              setActiveTab('ANNOTATION_STUDIO');
                            }}
                            className="font-semibold hover:underline text-start cursor-pointer"
                          >
                            {s.title}
                          </button>
                          <div className="text-[11px] font-mono tabular-nums text-[var(--avp-text-secondary)]" dir="ltr">
                            {s.sampleRateHz}Hz · {s.channelsSource}ch · {s.bitDepth}b · {s.durationSec.toFixed(2)}s
                          </div>
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px]" dir="ltr">
                          <div>{s.speakerId}</div>
                          <div className="text-[var(--avp-text-secondary)]">{s.sessionId}</div>
                        </td>
                        <td className="py-2 px-3 text-[11px]">
                          <div>{s.licenseInfo.licenseName}</div>
                          <div className="font-mono text-[var(--avp-text-secondary)]">
                            {s.transcriptSource} {s.licenseInfo.rightsVerified ? '✓' : ''}
                          </div>
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px]">{s.speechStyle}</td>
                        <td className="py-2 px-3">
                          <select
                            aria-label={`Split for ${s.sampleId}`}
                            value={s.split}
                            onChange={(e) => {
                              const nextSplit = e.target.value as DatasetSplitRole;
                              try {
                                suite.assignSampleSplit(s.sampleId, nextSplit);
                                void hamtaAuthedFetch(`/api/v1/benchmark/hamta/samples/${encodeURIComponent(s.sampleId)}`, {
                                  method: 'PATCH',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ split: nextSplit }),
                                }).catch(() => undefined);
                                setRevision((r) => r + 1);
                              } catch (err) {
                                setNotice({
                                  kind: 'err',
                                  text: err instanceof Error ? err.message : String(err),
                                });
                              }
                            }}
                            dir="ltr"
                            className="h-7 px-1.5 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono text-[11px]"
                          >
                            <option value="UNASSIGNED">UNASSIGNED</option>
                            <option value="TRAIN">TRAIN</option>
                            <option value="VALIDATION">VALIDATION</option>
                            <option value="TEST">TEST</option>
                          </select>
                        </td>
                        <td className={`py-2 px-3 font-medium ${reviewStateTextClass(rState)}`}>
                          {reviewStateLabel(rState, isFa)}
                          {ann?.activeGoldVersion ? ` (v${ann.activeGoldVersion})` : ''}
                        </td>
                        <td className="py-2 px-3 text-end">
                          {isDeleting ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  suite.removeSample(s.sampleId);
                                  void hamtaAuthedFetch(`/api/v1/benchmark/hamta/samples/${encodeURIComponent(s.sampleId)}`, {
                                    method: 'DELETE',
                                  }).catch(() => undefined);
                                  setPendingDeleteSampleId(null);
                                  setRevision((r) => r + 1);
                                }}
                                className="h-7 px-2 rounded bg-[var(--avp-danger-solid)] text-white text-[11px] cursor-pointer"
                              >
                                {isFa ? 'تأیید حذف' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteSampleId(null)}
                                className="h-7 px-2 rounded border border-[var(--avp-border)] text-[11px] cursor-pointer"
                              >
                                {isFa ? 'انصراف' : 'Cancel'}
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              aria-label={isFa ? `حذف ${s.title}` : `Remove ${s.title}`}
                              onClick={() => setPendingDeleteSampleId(s.sampleId)}
                              className="p-1.5 text-[var(--avp-text-secondary)] hover:text-[var(--avp-danger)] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Dataset Change Log */}
          <section className="border border-[var(--avp-border)] bg-[var(--avp-surface)] rounded-md overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)] flex items-center justify-between">
              <h2 className="text-xs font-bold">
                {isFa ? 'تاریخچه تغییرات پیکره (Dataset Change Log)' : 'Dataset Change Log'}
              </h2>
              <span className="text-[11px] font-mono tabular-nums text-[var(--avp-text-secondary)]">
                {suite.listDatasetChangeLog().length}
              </span>
            </div>
            <div className="p-3 max-h-40 overflow-y-auto space-y-1 font-mono text-[11px] text-[var(--avp-text-secondary)]" dir="ltr">
              {suite.listDatasetChangeLog().length === 0 ? (
                <div>No dataset mutations logged yet.</div>
              ) : (
                [...suite.listDatasetChangeLog()].reverse().slice(0, 30).map((entry) => (
                  <div key={entry.changeId} className="truncate">
                    [{entry.timestampIso.slice(11, 19)}] {entry.action} ({entry.actorId}): {entry.detail}
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: HUMAN ANNOTATION STUDIO (Waveform + Spectrogram + MS Boundaries + Review) */}
      {activeTab === 'ANNOTATION_STUDIO' && (
        <div className="grid grid-cols-1 xl:grid-cols-[300px_1fr] gap-5 items-start">
          {/* Left Sample Sidebar */}
          <aside className="border border-[var(--avp-border)] bg-[var(--avp-surface)] rounded-md overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)] flex items-center justify-between">
              <span className="text-xs font-bold">
                {isFa ? 'فهرست نمونه‌ها' : 'Corpus Samples'}
              </span>
              <span className="text-[11px] font-mono tabular-nums text-[var(--avp-text-secondary)]">
                {filteredSamples.length}
              </span>
            </div>
            <div className="p-2 border-b border-[var(--avp-border)]">
              <input
                type="search"
                placeholder={isFa ? 'فیلتر نمونه‌ها...' : 'Filter samples...'}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-7 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] text-xs"
              />
            </div>
            <div className="divide-y divide-[var(--avp-border)] max-h-[640px] overflow-y-auto">
              {filteredSamples.map((s) => {
                const ann = suite.getAnnotation(s.sampleId);
                const rState = ann?.reviewState ?? 'NO_ANNOTATION';
                const active = selectedSample?.sampleId === s.sampleId;
                return (
                  <button
                    key={s.sampleId}
                    type="button"
                    data-testid={`benchmark-sample-${s.sampleId}`}
                    onClick={() => setSelectedSampleId(s.sampleId)}
                    className={`w-full px-3 py-2.5 text-start transition-colors cursor-pointer space-y-1 ${
                      active ? 'bg-[var(--avp-brand-soft)]/50' : 'hover:bg-[var(--avp-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">{s.title}</span>
                      <span className="text-[11px] font-mono tabular-nums text-[var(--avp-text-secondary)] shrink-0">
                        {s.durationSec.toFixed(2)}s
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--avp-text-secondary)]">
                      <span className="font-mono">{s.split}</span>
                      <span aria-hidden="true">·</span>
                      <span className={reviewStateTextClass(rState)}>
                        {reviewStateLabel(rState, isFa)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Main Annotation Studio Canvas & Word Editor */}
          {selectedSample ? (
            <section className="border border-[var(--avp-border)] bg-[var(--avp-surface)] rounded-md overflow-hidden">
              {/* Studio Header */}
              <div className="px-4 py-3 border-b border-[var(--avp-border)] bg-[var(--avp-surface-shell)] flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold flex items-center gap-2">
                    <FileAudio className="w-4 h-4 text-[var(--avp-brand)]" aria-hidden="true" />
                    <span>{selectedSample.title}</span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[var(--avp-text-secondary)]" dir="ltr">
                    {selectedSample.sampleRateHz}Hz · {selectedSample.durationSec.toFixed(3)}s · {selectedSample.speakerId} ·{' '}
                    {selectedSample.sessionId} · Source: {selectedAnnotation?.source ?? 'NONE'}
                  </div>
                </div>

                {/* Audio Player + Speed + Spectrogram + TextGrid Import + Studio Handoff */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="btn-toggle-sample-playback"
                    onClick={handleToggleFullPlayback}
                    className="h-8 px-3 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {isPlaying ? (
                      <>
                        <Square className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isFa ? 'توقف' : 'Pause'}</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isFa ? 'پخش' : 'Play'}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    data-testid="btn-replay-sample-audio"
                    onClick={handleReplayFromStart}
                    className="h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isFa ? 'بازپخش' : 'Replay'}</span>
                  </button>

                  <select
                    data-testid="select-playback-speed"
                    aria-label={isFa ? 'سرعت پخش' : 'Playback speed'}
                    value={playbackRate}
                    onChange={(e) => {
                      const nextRate = Number(e.target.value);
                      setPlaybackRate(nextRate);
                      if (isPlaying) {
                        void playAudioSpan(playheadSec, undefined, nextRate);
                      }
                    }}
                    dir="ltr"
                    className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono text-xs"
                  >
                    <option value={0.5}>0.5x</option>
                    <option value={0.75}>0.75x</option>
                    <option value={1}>1.0x</option>
                    <option value={1.25}>1.25x</option>
                    <option value={1.5}>1.5x</option>
                  </select>

                  <select
                    aria-label={isFa ? 'بزرگنمایی' : 'Zoom'}
                    value={zoomFactor}
                    onChange={(e) => {
                      const z = Number(e.target.value);
                      setZoomFactor(z);
                      if (z <= 1) setPanStartSec(0);
                    }}
                    dir="ltr"
                    className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono text-xs"
                  >
                    <option value={1}>Zoom 1x</option>
                    <option value={2}>Zoom 2x</option>
                    <option value={4}>Zoom 4x</option>
                    <option value={8}>Zoom 8x</option>
                    <option value={16}>Zoom 16x</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => setShowSpectrogram((v) => !v)}
                    className={`h-8 px-2.5 rounded border text-xs whitespace-nowrap cursor-pointer ${
                      showSpectrogram
                        ? 'border-[var(--avp-brand)] bg-[var(--avp-brand-soft)]/50'
                        : 'border-[var(--avp-border)] bg-[var(--avp-surface)]'
                    }`}
                  >
                    {isFa ? 'اسپکتروگرام' : 'Spectrogram'}
                  </button>

                  <input
                    ref={textGridInputRef}
                    type="file"
                    accept=".TextGrid,.textgrid,text/plain"
                    onChange={(e) => void handleTextGridImport(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    data-testid="btn-import-textgrid"
                    onClick={() => textGridInputRef.current?.click()}
                    className="h-8 px-3 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isFa ? 'ورود TextGrid' : 'Import TextGrid'}</span>
                  </button>

                  {onOpenInStudio && (
                    <button
                      type="button"
                      data-testid="btn-open-sample-in-studio"
                      onClick={() => {
                        const wavBytes = encodeMonoPcm16Wav(
                          selectedSample.samples,
                          selectedSample.sampleRateHz,
                        );
                        void onOpenInStudio({
                          sampleId: selectedSample.sampleId,
                          title: selectedSample.title,
                          wavBytes,
                          sampleRateHz: selectedSample.sampleRateHz,
                          transcriptText: selectedSample.transcriptText,
                        });
                      }}
                      className="h-8 px-3 rounded border border-[var(--avp-brand)]/60 bg-[var(--avp-brand-soft)]/40 hover:bg-[var(--avp-brand-soft)] text-xs font-semibold whitespace-nowrap cursor-pointer"
                    >
                      {isFa ? 'بازکردن در استودیو و Timeline' : 'Open in Studio'}
                    </button>
                  )}
                </div>
              </div>

              <div className="p-4 space-y-4">
                {/* Editable Reference Transcript + Word Draft Splitter */}
                <div className="p-3 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--avp-text-secondary)]">
                      {isFa ? 'متن مرجع نمونه (برای تقسیم به واژه‌ها و برچسب‌گذاری):' : 'Reference Transcript:'}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="btn-save-sample-transcript"
                        disabled={studioTranscriptDraft === selectedSample.transcriptText}
                        onClick={() => {
                          suite.updateSampleMetadata(
                            selectedSample.sampleId,
                            { transcriptText: studioTranscriptDraft },
                            annotatorId,
                          );
                          void hamtaAuthedFetch(
                            `/api/v1/benchmark/hamta/samples/${encodeURIComponent(selectedSample.sampleId)}`,
                            {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ transcriptText: studioTranscriptDraft }),
                            },
                          ).catch(() => undefined);
                          setRevision((r) => r + 1);
                        }}
                        className="h-7 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] disabled:opacity-40 text-[11px] cursor-pointer"
                      >
                        {isFa ? 'ذخیره متن' : 'Save Transcript'}
                      </button>
                      <button
                        type="button"
                        data-testid="btn-split-transcript-words"
                        disabled={!studioTranscriptDraft.trim()}
                        onClick={() => {
                          const prep = preparePersianTextForAlignment(studioTranscriptDraft.trim());
                          const toks = prep.alignableTokens;
                          if (toks.length === 0) return;
                          const usableStart = Math.min(0.05, selectedSample.durationSec * 0.05);
                          const usableEnd = Math.max(usableStart + 0.1, selectedSample.durationSec - 0.05);
                          const step = (usableEnd - usableStart) / toks.length;
                          const draftWords = toks.map((t, idx) => ({
                            word: t.originalSurface,
                            startSec: Number((usableStart + idx * step).toFixed(4)),
                            endSec: Number((usableStart + (idx + 1) * step - 0.005).toFixed(4)),
                          }));
                          updateAnnotationWords(draftWords, 'HUMAN_ANNOTATOR', true);
                          setNotice({
                            kind: 'ok',
                            text: isFa
                              ? `${draftWords.length} واژه پیش‌نویس ایجاد شد؛ مرزها را روی طیف‌نگار تنظیم و سپس بازبینی کنید.`
                              : `Initialized ${draftWords.length} editable draft word slots; adjust boundaries against audio before review.`,
                          });
                        }}
                        className="h-7 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] disabled:opacity-40 text-[11px] cursor-pointer"
                      >
                        {isFa ? 'تقسیم متن به واژه‌های پیش‌نویس' : 'Split Transcript to Draft Words'}
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    value={studioTranscriptDraft}
                    onChange={(e) => setStudioTranscriptDraft(e.target.value)}
                    placeholder={isFa ? 'متن دقیق فارسی را وارد کنید...' : 'Enter exact Persian transcript...'}
                    className="w-full p-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] text-sm font-medium resize-none"
                  />
                </div>

                {/* Zoomed Waveform & Spectrogram Canvas */}
                <HamtaAnnotationCanvas
                  samples={selectedSample.samples}
                  sampleRateHz={selectedSample.sampleRateHz}
                  durationSec={selectedSample.durationSec}
                  words={selectedAnnotation?.words ?? []}
                  selectedWordIds={selectedWordIds}
                  overlaps={selectedAnnotation?.auditReport.overlaps ?? []}
                  pauseGaps={selectedAnnotation?.auditReport.pauseGaps ?? []}
                  playheadSec={playheadSec}
                  zoomFactor={zoomFactor}
                  panStartSec={panStartSec}
                  showSpectrogram={showSpectrogram}
                  isEditable={true}
                  onSeek={(sec) => setPlayheadSec(sec)}
                  onUpdateWordBoundary={(annId, sSec, eSec) => {
                    const next = (selectedAnnotation?.words ?? []).map((w) =>
                      w.annotationId === annId ? { ...w, startSec: sSec, endSec: eSec } : w,
                    );
                    updateAnnotationWords(next);
                  }}
                />

                {zoomFactor > 1 && (
                  <div className="flex items-center gap-3 text-xs font-mono" dir="ltr">
                    <span className="text-[var(--avp-text-secondary)]">Pan:</span>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, selectedSample.durationSec - selectedSample.durationSec / zoomFactor)}
                      step={0.01}
                      value={panStartSec}
                      onChange={(e) => setPanStartSec(Number(e.target.value))}
                      className="flex-1"
                    />
                    <span>{panStartSec.toFixed(2)}s</span>
                  </div>
                )}

                {/* Toolbar: Undo/Redo, Multi-Word Batch Shift, Annotator/Reviewer & Approval */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[var(--avp-border)] py-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="btn-annotation-undo"
                      disabled={undoCount === 0}
                      onClick={handleUndo}
                      className="h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isFa ? 'واگرد' : 'Undo'} ({undoCount})</span>
                    </button>
                    <button
                      type="button"
                      data-testid="btn-annotation-redo"
                      disabled={redoCount === 0}
                      onClick={handleRedo}
                      className="h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isFa ? 'بازانجام' : 'Redo'} ({redoCount})</span>
                    </button>

                    <div className="inline-flex items-center gap-1 ps-2 border-s border-[var(--avp-border)]">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--avp-text-secondary)]" />
                      <span className="text-[11px] text-[var(--avp-text-secondary)]">
                        {isFa ? `تغییر گروهی (${selectedWordIds.size}):` : `Batch (${selectedWordIds.size}):`}
                      </span>
                      <input
                        type="number"
                        step="1"
                        value={batchShiftMs}
                        onChange={(e) => setBatchShiftMs(Number(e.target.value))}
                        dir="ltr"
                        className="w-16 h-8 px-1.5 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono text-xs"
                      />
                      <span className="font-mono text-[11px]">ms</span>
                      <button
                        type="button"
                        disabled={selectedWordIds.size === 0 || !Number.isFinite(batchShiftMs)}
                        onClick={() => {
                          if (!selectedSample) return;
                          pushUndoState(selectedSample.sampleId);
                          const shifted = suite.applyBatchShiftToWords({
                            sampleId: selectedSample.sampleId,
                            annotationIds: Array.from(selectedWordIds),
                            deltaMs: batchShiftMs,
                            annotatorId,
                          });
                          syncAnnotationToWorkspaceDisk(shifted);
                          setRevision((r) => r + 1);
                        }}
                        className="h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] disabled:opacity-40 cursor-pointer"
                      >
                        {isFa ? 'اعمال جابه‌جایی' : 'Shift Selected'}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      data-testid="select-annotation-source"
                      aria-label={isFa ? 'منبع برچسب' : 'Annotation source'}
                      value={selectedAnnotation?.source ?? 'HUMAN_ANNOTATOR'}
                      onChange={(e) =>
                        updateAnnotationWords(
                          selectedAnnotation?.words ?? [],
                          e.target.value as BenchmarkAnnotationSource,
                        )
                      }
                      dir="ltr"
                      className="h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] text-xs font-mono"
                    >
                      <option value="HUMAN_ANNOTATOR">HUMAN_ANNOTATOR</option>
                      <option value="EXTERNAL_TEXTGRID">EXTERNAL_TEXTGRID</option>
                      <option value="SYNTHETIC_FIXTURE">SYNTHETIC_FIXTURE</option>
                      <option value="HAMTA_MODEL_OUTPUT">HAMTA_MODEL_OUTPUT</option>
                    </select>
                    <input
                      type="text"
                      placeholder={isFa ? 'برچسب‌گذار' : 'Annotator'}
                      value={annotatorId}
                      onChange={(e) => setAnnotatorId(e.target.value)}
                      dir="ltr"
                      className="w-24 h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono text-xs"
                    />
                    <input
                      type="text"
                      placeholder={isFa ? 'بازبین مستقل' : 'Reviewer'}
                      value={reviewerId}
                      onChange={(e) => setReviewerId(e.target.value)}
                      dir="ltr"
                      className="w-24 h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono text-xs"
                    />
                    <input
                      type="text"
                      aria-label={isFa ? 'یادداشت بازبینی' : 'Review notes'}
                      placeholder={isFa ? 'یادداشت بازبینی...' : 'Review notes...'}
                      value={reviewNotes}
                      onChange={(e) => setReviewNotes(e.target.value)}
                      className="w-36 h-8 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] text-xs"
                    />
                    <button
                      type="button"
                      data-testid="btn-save-draft-annotation"
                      onClick={() => void handleSaveDraftNow()}
                      className="h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] inline-flex items-center gap-1.5 font-medium cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isFa ? 'ذخیره پیش‌نویس' : 'Save Draft'}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="btn-submit-annotation-review"
                      disabled={!selectedAnnotation}
                      onClick={() => {
                        try {
                          const updated = suite.submitAnnotationForReview(selectedSample.sampleId, annotatorId);
                          syncAnnotationToWorkspaceDisk(updated);
                          setActiveSnapshot(null);
                          setRevision((r) => r + 1);
                          setNotice({
                            kind: 'ok',
                            text: isFa ? 'برچسب به صف بازبینی ارسال شد.' : 'Submitted annotation for review.',
                          });
                        } catch (err) {
                          setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
                        }
                      }}
                      className="h-8 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] disabled:opacity-40 font-medium cursor-pointer"
                    >
                      {isFa ? 'ارسال بازبینی' : 'Submit Review'}
                    </button>
                    <button
                      type="button"
                      data-testid="btn-reject-annotation"
                      disabled={!selectedAnnotation}
                      onClick={() => {
                        try {
                          const updated = suite.rejectAnnotation({
                            sampleId: selectedSample.sampleId,
                            reviewerId,
                            reason: reviewNotes.trim() || (isFa ? 'نیاز به اصلاح مرزبندی' : 'Boundary revision requested'),
                          });
                          syncAnnotationToWorkspaceDisk(updated);
                          setActiveSnapshot(null);
                          setRevision((r) => r + 1);
                          setNotice({
                            kind: 'warn',
                            text: isFa ? 'برچسب برای اصلاح مرزبندی بازگردانده شد.' : 'Annotation returned for boundary revision.',
                          });
                        } catch (err) {
                          setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
                        }
                      }}
                      className="h-8 px-2.5 rounded border border-[var(--avp-danger)]/50 text-[var(--avp-danger-text)] hover:bg-[var(--avp-danger-soft)]/50 disabled:opacity-40 font-medium cursor-pointer"
                    >
                      {isFa ? 'رد برچسب' : 'Reject'}
                    </button>
                    <button
                      type="button"
                      data-testid="btn-approve-gold-annotation"
                      disabled={!selectedAnnotation}
                      onClick={() => {
                        try {
                          const updated = suite.approveGoldAnnotation({
                            sampleId: selectedSample.sampleId,
                            reviewerId,
                            notes: reviewNotes,
                          });
                          syncAnnotationToWorkspaceDisk(updated);
                          setActiveSnapshot(null);
                          setRevision((r) => r + 1);
                          setNotice({
                            kind: 'ok',
                            text: isFa
                              ? 'نسخه جدید Gold تأیید و قفل (Immutable) شد.'
                              : 'Approved and froze immutable Gold version.',
                          });
                        } catch (err) {
                          setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
                        }
                      }}
                      className="h-8 px-3 rounded bg-[var(--avp-success)] text-white hover:brightness-105 disabled:opacity-40 font-semibold cursor-pointer"
                    >
                      {isFa ? 'تأیید Gold' : 'Approve Gold'}
                    </button>
                  </div>
                </div>

                {/* 12-Point Audit Panel */}
                {selectedAnnotation && (
                  <div
                    data-testid="human-annotation-audit-summary"
                    className={`p-3 rounded border text-xs space-y-1.5 ${
                      selectedAnnotation.auditReport.readyForGoldApproval
                        ? 'border-[var(--avp-success)]/40 bg-[var(--avp-success-soft)]/30'
                        : 'border-[var(--avp-warning)]/40 bg-[var(--avp-warning-soft)]/30'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold inline-flex items-center gap-1.5">
                        {selectedAnnotation.auditReport.readyForGoldApproval ? (
                          <ShieldCheck className="w-4 h-4 text-[var(--avp-success)]" />
                        ) : (
                          <ShieldAlert className="w-4 h-4 text-[var(--avp-warning)]" />
                        )}
                        <span>
                          {isFa
                            ? `ممیزی ۱۲گانه برچسب انسانی · تکمیل ${(selectedAnnotation.auditReport.completenessRatio * 100).toFixed(0)}% · مکث‌ها: ${selectedAnnotation.auditReport.pauseGaps.length}`
                            : `12-Point Audit · Completeness ${(selectedAnnotation.auditReport.completenessRatio * 100).toFixed(0)}% · Pauses: ${selectedAnnotation.auditReport.pauseGaps.length}`}
                        </span>
                      </span>
                      <span className={`font-mono ${reviewStateTextClass(selectedAnnotation.reviewState)}`}>
                        {reviewStateLabel(selectedAnnotation.reviewState, isFa)}
                        {selectedAnnotation.activeGoldVersion
                          ? ` · Gold v${selectedAnnotation.activeGoldVersion}`
                          : ''}
                      </span>
                    </div>

                    {!selectedAnnotation.auditReport.validBoundaries && (
                      <div className="text-[var(--avp-danger-text)] font-mono">
                        {selectedAnnotation.validationReport.errors.join(' | ')}
                      </div>
                    )}
                    {selectedAnnotation.auditReport.missingWords.length > 0 && (
                      <div className="text-[var(--avp-warning-text)]">
                        {isFa ? 'واژه‌های جاافتاده از متن:' : 'Missing transcript words:'}{' '}
                        <span className="font-mono">{selectedAnnotation.auditReport.missingWords.join('، ')}</span>
                      </div>
                    )}
                    {selectedAnnotation.auditReport.extraWords.length > 0 && (
                      <div className="text-[var(--avp-warning-text)]">
                        {isFa ? 'واژه‌های اضافی:' : 'Extra annotated words:'}{' '}
                        <span className="font-mono">{selectedAnnotation.auditReport.extraWords.join('، ')}</span>
                      </div>
                    )}
                    {selectedAnnotation.auditReport.arabicVariantWarnings.length > 0 && (
                      <div className="text-[var(--avp-text-secondary)]">
                        {selectedAnnotation.auditReport.arabicVariantWarnings[0]}
                      </div>
                    )}
                    {selectedAnnotation.auditReport.pauseGaps.length > 0 && (
                      <div className="text-[var(--avp-text-secondary)] font-mono" dir="ltr">
                        {isFa ? 'فواصل سکوت/مکث شناسایی‌شده:' : 'Detected pauses/silence:'}{' '}
                        {selectedAnnotation.auditReport.pauseGaps
                          .slice(0, 6)
                          .map((g) => `${g.startSec.toFixed(3)}-${g.endSec.toFixed(3)}s (${Math.round(g.durationMs)}ms)`)
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                )}

                {/* Millisecond-Precision Word Table */}
                <div className="overflow-x-auto border border-[var(--avp-border)] rounded-md">
                  <table className="w-full text-xs">
                    <thead className="bg-[var(--avp-surface-shell)] text-[var(--avp-text-secondary)] border-b border-[var(--avp-border)]">
                      <tr>
                        <th className="py-2 px-2 text-center">
                          <input
                            type="checkbox"
                            aria-label="Select all words"
                            checked={
                              (selectedAnnotation?.words.length ?? 0) > 0 &&
                              selectedWordIds.size === (selectedAnnotation?.words.length ?? 0)
                            }
                            onChange={(e) => {
                              if (e.target.checked && selectedAnnotation) {
                                setSelectedWordIds(
                                  new Set(selectedAnnotation.words.map((w) => w.annotationId)),
                                );
                              } else {
                                setSelectedWordIds(new Set());
                              }
                            }}
                          />
                        </th>
                        <th className="py-2 px-2 text-start">#</th>
                        <th className="py-2 px-2 text-start">{isFa ? 'واژه' : 'Word'}</th>
                        <th className="py-2 px-2 text-start" dir="ltr">Start (s, 1ms)</th>
                        <th className="py-2 px-2 text-start" dir="ltr">End (s, 1ms)</th>
                        <th className="py-2 px-2 text-end" dir="ltr">Dur (ms)</th>
                        <th className="py-2 px-2 text-end">{isFa ? 'پخش و ابزار' : 'Play / Tools'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--avp-border)]">
                      {(selectedAnnotation?.words ?? []).map((w, idx) => (
                        <tr key={w.annotationId} className="hover:bg-[var(--avp-hover)]/40">
                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="checkbox"
                              checked={selectedWordIds.has(w.annotationId)}
                              onChange={(e) => {
                                setSelectedWordIds((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(w.annotationId);
                                  else next.delete(w.annotationId);
                                  return next;
                                });
                              }}
                            />
                          </td>
                          <td className="py-1.5 px-2 font-mono tabular-nums text-[var(--avp-text-secondary)]">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-2">
                            <input
                              type="text"
                              value={w.word}
                              onChange={(e) => {
                                const next = [...(selectedAnnotation?.words ?? [])];
                                next[idx] = { ...w, word: e.target.value };
                                updateAnnotationWords(next);
                              }}
                              className="w-28 h-7 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] text-xs"
                            />
                            {w.ambiguous && (
                              <select
                                aria-label={isFa ? `نوع ابهام یا مورد خاص ${w.word}` : `Ambiguity note for ${w.word}`}
                                value={w.ambiguityNote ?? 'مبهم / تردید مرزبندی'}
                                onChange={(e) => {
                                  const next = [...(selectedAnnotation?.words ?? [])];
                                  next[idx] = { ...w, ambiguityNote: e.target.value };
                                  updateAnnotationWords(next);
                                }}
                                className="mt-1 w-28 h-6 px-1 rounded border border-[var(--avp-warning)]/60 bg-[var(--avp-warning-soft)]/40 text-[10px]"
                              >
                                <option value="مبهم / تردید مرزبندی">{isFa ? 'مبهم / تردید مرزبندی' : 'Ambiguous boundary'}</option>
                                <option value="گفتار نامفهوم">{isFa ? 'گفتار نامفهوم' : 'Unintelligible'}</option>
                                <option value="خارج از گفتار / نویز">{isFa ? 'خارج از گفتار / نویز' : 'Non-speech / Noise'}</option>
                                <option value="مکث یا کشیدگی مصوت">{isFa ? 'مکث یا کشیدگی مصوت' : 'Pause / Vowel stretch'}</option>
                              </select>
                            )}
                          </td>
                          <td className="py-1.5 px-2" dir="ltr">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  const next = [...(selectedAnnotation?.words ?? [])];
                                  next[idx] = { ...w, startSec: Math.max(0, Number((w.startSec - 0.005).toFixed(4))) };
                                  updateAnnotationWords(next);
                                }}
                                className="h-7 px-1.5 rounded border border-[var(--avp-border)] text-[10px] font-mono cursor-pointer"
                              >
                                -5ms
                              </button>
                              <input
                                type="number"
                                step="0.001"
                                value={w.startSec}
                                onChange={(e) => {
                                  const next = [...(selectedAnnotation?.words ?? [])];
                                  next[idx] = { ...w, startSec: Number(e.target.value) };
                                  updateAnnotationWords(next);
                                }}
                                className="w-24 h-7 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono tabular-nums text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const next = [...(selectedAnnotation?.words ?? [])];
                                  next[idx] = { ...w, startSec: Math.min(w.endSec - 0.005, Number((w.startSec + 0.005).toFixed(4))) };
                                  updateAnnotationWords(next);
                                }}
                                className="h-7 px-1.5 rounded border border-[var(--avp-border)] text-[10px] font-mono cursor-pointer"
                              >
                                +5ms
                              </button>
                            </div>
                          </td>
                          <td className="py-1.5 px-2" dir="ltr">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  const next = [...(selectedAnnotation?.words ?? [])];
                                  next[idx] = { ...w, endSec: Math.max(w.startSec + 0.005, Number((w.endSec - 0.005).toFixed(4))) };
                                  updateAnnotationWords(next);
                                }}
                                className="h-7 px-1.5 rounded border border-[var(--avp-border)] text-[10px] font-mono cursor-pointer"
                              >
                                -5ms
                              </button>
                              <input
                                type="number"
                                step="0.001"
                                value={w.endSec}
                                onChange={(e) => {
                                  const next = [...(selectedAnnotation?.words ?? [])];
                                  next[idx] = { ...w, endSec: Number(e.target.value) };
                                  updateAnnotationWords(next);
                                }}
                                className="w-24 h-7 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-bg)] font-mono tabular-nums text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const next = [...(selectedAnnotation?.words ?? [])];
                                  next[idx] = { ...w, endSec: Math.min(selectedSample.durationSec, Number((w.endSec + 0.005).toFixed(4))) };
                                  updateAnnotationWords(next);
                                }}
                                className="h-7 px-1.5 rounded border border-[var(--avp-border)] text-[10px] font-mono cursor-pointer"
                              >
                                +5ms
                              </button>
                            </div>
                          </td>
                          <td className="py-1.5 px-2 text-end font-mono tabular-nums text-[var(--avp-text-secondary)]" dir="ltr">
                            {Math.round((w.endSec - w.startSec) * 1000)}
                          </td>
                          <td className="py-1.5 px-2 text-end">
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                aria-label={isFa ? `علامت‌گذاری ابهام ${w.word}` : `Flag ambiguous ${w.word}`}
                                onClick={() => {
                                  const next = [...(selectedAnnotation?.words ?? [])];
                                  const nextAmbiguous = !w.ambiguous;
                                  next[idx] = {
                                    ...w,
                                    ambiguous: nextAmbiguous,
                                    ambiguityNote: nextAmbiguous ? (w.ambiguityNote || 'مبهم / تردید مرزبندی') : undefined,
                                  };
                                  updateAnnotationWords(next);
                                }}
                                className={`h-6 px-1.5 rounded border text-[10px] cursor-pointer ${
                                  w.ambiguous
                                    ? 'border-[var(--avp-warning)] bg-[var(--avp-warning-soft)] text-[var(--avp-warning-text)] font-bold'
                                    : 'border-[var(--avp-border)] text-[var(--avp-text-secondary)]'
                                }`}
                              >
                                {w.ambiguous ? (isFa ? 'مبهم' : 'Amb') : '?'}
                              </button>
                              <button
                                type="button"
                                aria-label={isFa ? `پخش ${w.word}` : `Play ${w.word}`}
                                onClick={() => void playAudioSpan(w.startSec, Math.max(0.05, w.endSec - w.startSec))}
                                className="p-1 text-[var(--avp-text-secondary)] hover:text-[var(--avp-brand)] cursor-pointer"
                              >
                                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                aria-label={isFa ? `حذف ${w.word}` : `Delete ${w.word}`}
                                onClick={() => {
                                  const next = (selectedAnnotation?.words ?? []).filter(
                                    (_, i) => i !== idx,
                                  );
                                  updateAnnotationWords(next);
                                }}
                                className="p-1 text-[var(--avp-text-secondary)] hover:text-[var(--avp-danger)] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </span>
                          </td>
                        </tr>
                      ))}
                      {/* Add New Word Row */}
                      <tr className="bg-[var(--avp-bg)]/60">
                        <td className="py-1.5 px-2" />
                        <td className="py-1.5 px-2 text-[var(--avp-text-muted)]">+</td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            placeholder={isFa ? 'واژه جدید...' : 'New word...'}
                            value={newWordText}
                            onChange={(e) => setNewWordText(e.target.value)}
                            className="w-28 h-7 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-2" dir="ltr">
                          <input
                            type="number"
                            step="0.001"
                            value={newWordStart}
                            onChange={(e) => setNewWordStart(e.target.value)}
                            className="w-24 h-7 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] font-mono tabular-nums text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-2" dir="ltr">
                          <input
                            type="number"
                            step="0.001"
                            value={newWordEnd}
                            onChange={(e) => setNewWordEnd(e.target.value)}
                            className="w-24 h-7 px-2 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] font-mono tabular-nums text-xs"
                          />
                        </td>
                        <td colSpan={2} className="py-1.5 px-2 text-end">
                          <button
                            type="button"
                            onClick={handleAddAnnotationWord}
                            disabled={!newWordText.trim()}
                            className="h-7 px-2.5 rounded border border-[var(--avp-border)] bg-[var(--avp-surface)] hover:bg-[var(--avp-hover)] disabled:opacity-40 text-xs inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />
                            <span>{isFa ? 'افزودن واژه' : 'Add Word'}</span>
                          </button>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Immutable Gold Versions & Change History */}
                {selectedAnnotation && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-[11px]">
                    <div className="border border-[var(--avp-border)] rounded p-3 space-y-1.5">
                      <div className="font-bold flex items-center gap-1.5">
                        <RotateCcw className="w-3.5 h-3.5 text-[var(--avp-brand)]" />
                        <span>{isFa ? 'نسخه‌های قفل‌شده Gold' : 'Immutable Gold Versions'}</span>
                      </div>
                      {selectedAnnotation.goldHistory.length === 0 ? (
                        <div className="text-[var(--avp-text-secondary)]">
                          {isFa ? 'هنوز هیچ نسخه Gold تأیید نشده است.' : 'No Gold version approved yet.'}
                        </div>
                      ) : (
                        <div className="space-y-1 font-mono" dir="ltr">
                          {selectedAnnotation.goldHistory.map((gv) => (
                            <div key={gv.versionNumber} className="flex items-center justify-between">
                              <span>
                                v{gv.versionNumber} · {gv.words.length}w · rev:{gv.reviewerId}
                              </span>
                              <span className="text-[var(--avp-text-secondary)]">
                                {gv.annotationSha256.slice(0, 10)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="border border-[var(--avp-border)] rounded p-3 space-y-1.5 max-h-36 overflow-y-auto">
                      <div className="font-bold">
                        {isFa ? 'تاریخچه تغییرات برچسب' : 'Annotation Change History'}
                      </div>
                      <div className="space-y-1 font-mono text-[var(--avp-text-secondary)]" dir="ltr">
                        {[...selectedAnnotation.changeHistory].reverse().map((ev) => (
                          <div key={ev.eventId}>
                            [rev.{ev.revisionNumber}] {ev.action} ({ev.actorId}): {ev.summary}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
          ) : (
            <div className="p-8 border border-[var(--avp-border)] rounded-md text-center text-xs text-[var(--avp-text-secondary)]">
              {isFa
                ? 'نمونه‌ای برای برچسب‌گذاری انتخاب نشده است.'
                : 'Select or upload a WAV sample to open the Human Annotation Studio.'}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: BENCHMARK RESULTS, METRICS, ERROR CATEGORIES & REGRESSION DASHBOARD */}
      {activeTab === 'RESULTS_DASHBOARD' && (
        <HamtaBenchmarkResultsPanel
          isFa={isFa}
          samples={samples}
          getAnnotation={(id) => suite.getAnnotation(id)}
          snapshot={currentSnapshot}
          runs={runs}
          activeRun={activeRun}
          baselineRunId={baselineRunId}
          regressionStrategy={regressionStrategy}
          regressionReport={regressionReport}
          modelInventory={
            {
              ctcStatus: ctcProvider ? `USER_LOADED (${ctcProvider.modelId})` : workspaceModels.ctcStatus,
              ctcDetail: workspaceModels.ctcDetail,
              transducerStatus: workspaceModels.transducerStatus,
              transducerDetail: workspaceModels.transducerDetail,
            } satisfies HamtaBenchmarkModelInventorySummary
          }
          onSelectActiveRun={(id) => setActiveRunId(id)}
          onSelectBaselineRun={(id) => setBaselineRunId(id)}
          onSelectRegressionStrategy={(s) => setRegressionStrategy(s)}
          onExportJson={(run) =>
            triggerDownload(
              suite.exportReportJson(run, regressionReport),
              `hamta-benchmark-${run.runId}.json`,
              'application/json;charset=utf-8',
            )
          }
          onExportCsv={(run) =>
            triggerDownload(
              suite.exportReportCsv(run),
              `hamta-benchmark-${run.runId}.csv`,
              'text/csv;charset=utf-8',
            )
          }
          onExportMarkdown={(run) =>
            triggerDownload(
              suite.exportReportMarkdown(run, regressionReport),
              `hamta-benchmark-${run.runId}.md`,
              'text/markdown;charset=utf-8',
            )
          }
        />
      )}
    </div>
  );
};
