import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EphemeralDspParams,
  FlickRange,
  PersianWordToken,
  ProcessingNodeDescriptor,
  RecommendationActionMode,
  SmartRecommendation,
  StorageBrokerTelemetry,
  Track,
} from './contracts/v1_2';
import {
  HeaderNav,
  HeaderWorkflowStepItem,
  ProjectSaveStatus,
  WorkspaceTab,
} from './components/HeaderNav';
import type { AsrInlineFeedbackState } from './components/TranscriptPanel';
import { type CtcLogProbEvidence } from './hamta/HamtaAlignmentEngine';
import {
  HamtaOnnxCtcEvidenceProvider,
  parseExternalCtcEvidenceJson,
} from './hamta/HamtaCtcEvidenceProvider';
import {
  applyTokenInsertAfterEdit,
  applyTokenMergeEdit,
  applyTokenSplitEdit,
} from './hamta/HamtaStudioAdapter';
import type { EditorialInspectorFocus } from './components/UnifiedEditorialInspector';
import type { AuditionDockTabId } from './components/AuditionSideDock';
import { AuditionTransportBar, WaveformSelectionState } from './components/AuditionTransportBar';
import {
  formatAsrShortStatus,
  ReliabilityFailureBanner,
  StudioWorkflowStepId,
} from './components/ReliabilityFailureBanner';
import {
  buildHeaderWorkflowSteps,
  deriveStudioWorkflowStep,
  describeActiveWorkflowStep,
  shouldClearWorkflowStepOverride,
  studioWorkflowStepLabel,
} from './studio/useStudioWorkflowStage';
import { evaluateProjectOpenPreconditions } from './studio/projectOpenPreconditions';
import {
  describeEnginePhaseChip,
  enginePhasesForWorkflowStage,
} from './studio/enginePhaseUnderStage';
import { RuntimeIdentityChrome } from './studio/components/RuntimeIdentityChrome';
import { ProjectsHubView } from './components/ProjectsHubView';
import {
  applyAccessibilityAttributesToDocument,
  applyThemeToDocument,
  resolveEffectiveTheme,
} from './utils/themePreference';
import { isLabModeEnabled } from './utils/labMode';
import { buildStudioRouteUrl, parseStudioRoute } from './utils/studioRouter';
import { PanelAppRoot } from './panels/PanelAppRoot';
import { parsePanelRoute } from './panels/panelRoutes';
import { AdminAnalyticsPage } from './components/analytics/AdminAnalyticsPage';
import { usePlatformAccount } from './platform/PlatformAccountContext';
import { matchesShortcutBinding } from './utils/shortcuts';
import { usePWAInstall } from './ui/pwa/PWAInstallControls';
import {
  GlobalSettingsV1,
  loadGlobalSettings,
  saveGlobalSettings,
} from './settings/settingsStore';
import {
  extractDownsampledWaveformPeaks,
  extractRealWaveformPreviewPeaks,
  type HamtaProjectMetadataRecord,
  PersistedProjectSummary,
} from './projects/projectLibraryLogic';
import { projectLibraryStore } from './projects/projectLibraryStore';
import {
  loadConfiguredCompanionEndpoint,
  saveConfiguredCompanionEndpoint,
} from './host-bridge/companion/CompanionDiagnostics';
import { buildCompanionTranscriptTokens } from './utils/transcriptDisplay';
import {
  createSharedLocalModelLifecycleManager,
  type LifecycleModalTab,
} from './components/LifecycleManagementModal';
import { StudioMainWorkspace } from './studio/StudioMainWorkspace';
import { StudioLabRouterView } from './studio/StudioLabRouterView';
import { StudioModalsHost } from './studio/StudioModalsHost';
import { StudioToast } from './studio/components/StudioToast';
import { WordDeletionService } from './engine/word-deletion/WordDeletionService';
import type { WordDeletionDecision } from './engine/word-deletion/WordDeletionTypes';
import type { WordDeletionSnapshot } from './engine/word-deletion/WordDeletionSnapshot';
import { InteractionModeController } from './engine/word-deletion/InteractionModeController';
import {
  applySoftDeleteSilenceToPcm,
  buildSoftDeletePlaybackTracks,
} from './engine/word-deletion/SoftDeletePlaybackTracks';
import {
  applySoftDeleteEngine03SilenceToPcm,
  buildSoftDeleteEngine03RenderPlan,
} from './engine/word-deletion/SoftDeleteRenderSegments';
import { preserveImportSourceIdentityOnAsset } from './engine/word-deletion/SoftDeleteSourceIntegrity';
import {
  cloneWordDeletionDecisions,
  rebaseSoftDeleteDecisionsToTokenSources,
  remigrateSoftDeleteDecisionsAfterCut,
} from './engine/word-deletion/SoftDeleteDecisionRemigration';
import {
  planPrecisionMultiWordCut,
  planPrecisionWordCut,
} from './engine/word-deletion/PrecisionWordCutPlanner';
import {
  deriveStudioAcousticPauses,
  type StudioAcousticPauseMarker,
} from './studio/hamtaAcousticPauses';
import { buildHamtaSessionStatusNotice } from './studio/hamtaSessionHonesty';
import { resolveSessionWordTimingCapability } from './product/SessionWordTimingCapability';
import { canAutoHandoffAsrEvidenceToHamta } from './hamta/AsrToHamtaEvidenceHandoff';
import type { DurableEditJournalEntry } from './project-core/DurableEditDecisionJournal';
import { deterministicHexHash } from './ai-engine/edit-decision/EditProvenance';
import { buildCanonicalRenderContract } from './audio-renderer/CanonicalRenderContract';
import { createPlanarArrayPcmSource } from './audio-renderer/AudioSourceReader';
import { PreviewRevisionCache } from './audio-renderer/PreviewRevisionCache';
import { useStudioToast } from './studio/hooks/useStudioToast';
import {
  shouldCollapseLeftRailByDefault,
  shouldShowStudioWorkbenchChrome,
} from './studio/layoutUtils';
import {
  buildTranscriptSegmentsFromTokens,
  createBrowserLocalProjectStore,
  StudioWorkflowController,
  StudioWorkflowState,
  WorkflowLocale,
} from './workflow/StudioWorkflowController';
import { AudioRenderConfig } from './audio-renderer';
import {
  EditProposal,
  recordEdlTextApplyOrigins,
  takeOriginsOnRestore,
  type EngineIiiSoftDeleteOriginMap,
} from './ai-engine/edit-decision';
import { SampleRate } from './contracts/timebase.contract';
import {
  buildUserFacingFailure,
  classifyError,
  getSharedDiagnosticLogger,
  UserFacingFailureModel,
} from './reliability';
import type { ExecutionMode } from './processing-engine/UnifiedProcessingContract';
import { ExecutionModePreferenceStore } from './processing-engine/ExecutionModePreferenceStore';
import {
  buildDefaultPersianPodcastProject,
  buildSyntheticMicRecordingPcm,
  ingestRecordedPcmTake,
  LoadedStudioProject,
  ProjectResourceLeaseSlot,
} from './engine/audioFixtures';
import {
  AudioImportCoordinatorError,
  importAudioProject,
} from './workflow/AudioImportCoordinator';
import {
  IngestAbortedError,
  IngestTransactionError,
} from './engine/streamingIngest';
import {
  buildSplicePreviewBuffer,
  StudioAudioTransport,
} from './engine/audioPlayback';
import {
  createDefaultStudioGraph,
  deriveDspBypassFlags,
  DspBypassFlags,
} from './engine/processingGraph';
import {
  CrashRecoveryAndSessionLock,
  CrashRecoveryInspectionResult,
  ProjectLockState,
  RecoveryWriteResult,
} from './runtime/CrashRecoveryAndSessionLock';
import type { ProjectDocument, TimelineTrack } from './contracts/project-schema.contract';
import type { AssetIdentityRecord } from './project-core/ProjectLifecycleAndMigrationEngine';
import { AutosaveCoordinator, type AutosaveState } from './runtime/AutosaveCoordinator';
import { AudioSecurityGuard } from './security/AudioSecurityGuard';
import {
  detectRuntimeCapabilities,
  StorageBrokerClient,
} from './engine/storageBroker';
import {
  AVAPARDAZ_AUDIO_CACHE_SPLIT,
  AVAPARDAZ_MEMORY_POLICY,
} from './runtime/memory/MemoryPolicy';
import {
  getSharedMemoryBudgetManager,
  MemoryPressureError,
} from './runtime/memory/MemoryBudgetManager';
import {
  applyBatchRecommendationsAtomically,
  applySyncSafeCut,
  cloneRecommendations,
  cloneTokens,
  cloneTracks,
  computeTimelineDurationFlicks,
  determineSyncSafeEditMode,
  projectRecommendationsAfterCut,
  projectTokensAfterCut,
  splitTrackClipsAtPlayhead,
  TimelineHistoryManager,
} from './engine/timeline';
import {
  alignPersianScriptToAudio,
  analyzeDeepPersianDisfluenciesAndRetakes,
  analyzeMultiTrackCrosstalkAndDiarization,
  analyzeMultiTrackPhaseCompatibility,
  analyzeStudioRecordingAcoustics,
  analyzeTranscriptProsodyAndChapters,
  applyCustomLexiconAndPhoneticCorrections,
  applyPersianVoice8BandEqToPcm,
  applyPunchInSpectralMatchAndWatermarkToSelectedTokens,
  applySpectralWienerDenoiseToPcm,
  applyWsolaTimeStretchToSelectedTokens,
  attenuateBreathsAndCoughsInAudio,
  buildHonestAcousticSpeechSegments,
  convertTranscriptColloquialToFormal,
  normalizeNumbersAndCompoundsInTranscript,
  optimizeAndAnalyzeTrilingualAsrTranscript,
  redactSelectedTokensInAudioAndTranscript,
  restorePersianProsodicPunctuation,
} from './engine/persianAsrTranscriber';
import { EnglishScriptRenderMode } from './ai-engine/asr/MultilingualCodeSwitchAndArabicEngine';
import { AudioRedactionMaskMode } from '../packages/audio-runtime';
import { buildPeakPyramid } from './engine/peakPyramid';
import { flicksToSeconds, formatTimecode, msToFlicks, secondsToFlicks } from './engine/timebase';
import { evaluateLocalAsrExecutionReadiness } from './runtime/LocalExecutionPolicy';
import { CompanionWebClient } from './host-bridge/companion/CompanionWebClient';
import { BrowserOnnxAsrRuntimeAdapter } from './asr-core/BrowserOnnxAsrRuntimeAdapter';
import { NativeCompanionAsrRuntimeAdapter } from './asr-core/NativeCompanionAsrRuntimeAdapter';
import { UnifiedLocalAsrWorkflowService } from './workflow/UnifiedLocalAsrWorkflowService';
import {
  fetchBundledBrowserSampleWav,
  installShenavaRizehInBrowser,
} from './lifecycle/BrowserPersianModelInstaller';
import {
  ShahabBrowserModelBootstrap,
  createInitialShahabBrowserPrepSnapshot,
  isShahabBrowserPrepRunnable,
  type ShahabBrowserPrepSnapshot,
} from './lifecycle/ShahabBrowserModelBootstrap';
import { applyHamtaToAsrTokens as applyHamtaToAsrTokensCore } from './studio/applyHamtaToAsrTokens';
import {
  resolveStudioNextStepPhase,
  type StudioNextStepPhase,
} from './studio/studioNextStepProgression';
import {
  fetchShahabRuntimeStatus,
  fetchShahabRuntimeStatusProbe,
  fetchShahabSampleAudioFile,
  shouldProbeShahabLocalHttp,
  transcribePcmWithShahabLocal,
  type ShahabLocalRuntimeStatusResponse,
  type ShahabRuntimeProbeErrorCode,
} from './asr-core/ShahabLocalHttpClient';

const DEFAULT_DSP_PARAMS: EphemeralDspParams = {
  highPassHz: 80,
  compressorThresholdDb: -18,
  compressorRatio: 3.0,
  noiseGateThresholdDb: -48,
  masterGainDb: 0,
};

export default function App() {
  const initialRoute = useMemo(() => parseStudioRoute(), []);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() =>
    initialRoute.isLabMode ? initialRoute.activeTab : 'studio',
  );
  const [project, setProject] = useState<LoadedStudioProject>(() =>
    buildDefaultPersianPodcastProject(),
  );
  const [tracks, setTracks] = useState<Track[]>(() => cloneTracks(project.tracks));
  const [tokens, setTokens] = useState<PersianWordToken[]>(() => cloneTokens(project.tokens));
  const [recommendations, setRecommendations] = useState<SmartRecommendation[]>(
    () => cloneRecommendations(project.recommendations),
  );
  const [selectedRecId, setSelectedRecId] = useState<string | null>(
    () => project.recommendations[0]?.id ?? null,
  );
  const [isTranscribingAsr, setIsTranscribingAsr] = useState<boolean>(false);
  const [isAligningHamtaPrimary, setIsAligningHamtaPrimary] = useState<boolean>(false);
  const [studioNextStepPhase, setStudioNextStepPhase] =
    useState<StudioNextStepPhase>('SHAHAB_ASR');
  const [isInstallingBrowserModel, setIsInstallingBrowserModel] = useState<boolean>(false);
  const [browserModelInstallPct, setBrowserModelInstallPct] = useState<number | null>(null);
  const [hasBrowserInstalledModel, setHasBrowserInstalledModel] = useState<boolean>(false);
  const [shahabBrowserPrep, setShahabBrowserPrep] = useState<ShahabBrowserPrepSnapshot>(() =>
    createInitialShahabBrowserPrepSnapshot(),
  );
  const shahabBrowserBootstrapRef = useRef<ShahabBrowserModelBootstrap | null>(null);
  const [shahabRuntimeStatus, setShahabRuntimeStatus] =
    useState<ShahabLocalRuntimeStatusResponse | null>(null);
  const [shahabStatusCheckedOnce, setShahabStatusCheckedOnce] = useState<boolean>(false);
  const [shahabStatusLastCheckedMs, setShahabStatusLastCheckedMs] = useState<number | null>(null);
  const [shahabProbeErrorCode, setShahabProbeErrorCode] =
    useState<ShahabRuntimeProbeErrorCode>(null);
  const [isRefreshingShahabStatus, setIsRefreshingShahabStatus] = useState<boolean>(false);
  const shahabRuntimeStatusRef = useRef<ShahabLocalRuntimeStatusResponse | null>(null);
  const shahabProbeSeqRef = useRef<number>(0);
  const shahabProbeAbortRef = useRef<AbortController | null>(null);
  const activeShahabTranscribeAbortRef = useRef<AbortController | null>(null);
  const activeLocalWorkflowAbortRef = useRef<AbortController | null>(null);
  const [asrInlineFeedback, setAsrInlineFeedback] =
    useState<AsrInlineFeedbackState | null>(null);
  const [englishRenderMode, setEnglishRenderMode] =
    useState<EnglishScriptRenderMode>('LATIN_TECHNICAL');

  // Unified Global Settings (Light-First default) & Reactive Lab Mode
  const [isLabMode, setIsLabMode] = useState<boolean>(() => initialRoute.isLabMode);
  const { isInstallable: canInstallPwa, install: triggerInstallPwa } = usePWAInstall();
  const [globalSettings, setGlobalSettings] = useState<GlobalSettingsV1>(() => loadGlobalSettings());
  const [inspectorRequestedFocus, setInspectorRequestedFocus] =
    useState<EditorialInspectorFocus | null>(null);
  const [inspectorFocusNonce, setInspectorFocusNonce] = useState(0);
  const [transcriptFocusNonce, setTranscriptFocusNonce] = useState(0);

  const requestInspectorFocus = useCallback((focus: EditorialInspectorFocus) => {
    setInspectorRequestedFocus(focus);
    setInspectorFocusNonce((n) => n + 1);
  }, []);

  // Transport & Adobe Audition Selection state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const {
    toast: studioToast,
    showToast,
    dismissToast,
    setToastPaused,
  } = useStudioToast(5200);
  const setStatusNotice = useCallback(
    (msg: string | null) => {
      if (!msg) {
        dismissToast();
      } else {
        showToast(msg);
      }
    },
    [dismissToast, showToast],
  );
  const [detectedSyncOffsetMs, setDetectedSyncOffsetMs] = useState<number>(38.5);
  const [detectedClockDriftPpm, setDetectedClockDriftPpm] = useState<number>(14.2);
  const [selection, setSelection] = useState<WaveformSelectionState | null>(null);
  const [loopSelection, setLoopSelection] = useState<boolean>(
    () => globalSettings.playback.loopEnabledByDefault,
  );
  const [playbackRate, setPlaybackRate] = useState<number>(
    () => globalSettings.playback.defaultRate,
  );
  const [meterDb, setMeterDb] = useState<{ peakDb: number; rmsDb: number }>({
    peakDb: -60,
    rmsDb: -60,
  });

  // DSP & Ephemeral Gesture vs Committed Transaction
  const [ephemeralDsp, setEphemeralDsp] = useState<EphemeralDspParams>(DEFAULT_DSP_PARAMS);
  const [committedDsp, setCommittedDsp] = useState<EphemeralDspParams>(DEFAULT_DSP_PARAMS);
  const [isGestureActive, setIsGestureActive] = useState(false);
  const [eqResponseCurveDb, setEqResponseCurveDb] = useState<
    { freqHz: number; gainDb: number }[] | null
  >(null);
  const [, setHistoryTick] = useState(0);

  // Processing Graph & PDC
  const defaultGraph = useMemo(() => createDefaultStudioGraph(), []);
  const [graphNodes, setGraphNodes] = useState<ProcessingNodeDescriptor[]>(defaultGraph.nodes);
  const dspBypassFlags = useMemo(() => deriveDspBypassFlags(graphNodes), [graphNodes]);

  // Storage Broker & Capabilities
  const capabilities = useMemo(() => detectRuntimeCapabilities(), []);
  const brokerRef = useRef<StorageBrokerClient | null>(null);
  const brokerReadyPromiseRef = useRef<Promise<StorageBrokerTelemetry> | null>(null);
  const activeImportAbortRef = useRef<AbortController | null>(null);
  const isImportingAudioRef = useRef<boolean>(false);
  const [isImportingAudio, setIsImportingAudio] = useState<boolean>(false);
  const [telemetry, setTelemetry] = useState<StorageBrokerTelemetry>(() => ({
    opfsSupported: capabilities.opfsSupported,
    syncAccessHandleSupported: false,
    persistentStorageGranted: null,
    quotaUsedBytes: null,
    quotaTotalBytes: null,
    activeLeases: [],
    lockConflictsPrevented: 0,
    cacheStats: {
      maxBytes: AVAPARDAZ_AUDIO_CACHE_SPLIT.mainThreadBytes,
      usedBytes: 0,
      cachedBlocks: 0,
      hits: 0,
      misses: 0,
      evictions: 0,
    },
    persistenceAvailable: false,
    persistenceStatus: 'OPFS-Unavailable',
    workerCacheStats: null,
    totalAudioCacheBudgetBytes: AVAPARDAZ_MEMORY_POLICY.audioCacheBytes,
  }));

  // Global Settings Modal status
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'appearance' | 'language' | 'workspace' | 'playback' | 'suggestions' | 'exportDefaults' | 'shortcuts' | 'accessibility' | 'storage' | 'advanced'
  >('appearance');
  const [settingsSaveStatus, setSettingsSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [settingsSaveError, setSettingsSaveError] = useState<string | null>(null);

  const platformAccount = usePlatformAccount();
  const [appView, setAppView] = useState<
    'projects' | 'studio' | 'account' | 'admin' | 'admin-analytics' | 'not-found'
  >(() => (initialRoute.isNotFound ? 'not-found' : initialRoute.appView));
  useEffect(() => {
    document.documentElement.dataset.appView = appView;
    return () => { delete document.documentElement.dataset.appView; };
  }, [appView]);
  const [activePersistedProjectId, setActivePersistedProjectId] = useState<string | null>(
    () => initialRoute.projectId,
  );
  const [projectSaveStatus, setProjectSaveStatus] = useState<ProjectSaveStatus>('sample');
  const [hubProjects, setHubProjects] = useState<PersistedProjectSummary[]>([]);
  const [hubLoading, setHubLoading] = useState<boolean>(true);
  const [hubError, setHubError] = useState<string | null>(null);
  const [hubCorruptedCount, setHubCorruptedCount] = useState<number>(0);
  const [newProjectModalOpen, setNewProjectModalOpen] = useState(false);
  const [droppedProjectFile, setDroppedProjectFile] = useState<File | null>(null);
  const [workflowStepOverride, setWorkflowStepOverride] = useState<StudioWorkflowStepId | null>(
    null,
  );
  const [customMarkers, setCustomMarkers] = useState<Array<{ id: string; label: string; startSec: number }>>([]);
  const [mobileStudioPane, setMobileStudioPane] = useState<'center' | 'suggestions' | 'files'>('center');
  const [leftRailCollapsed, setLeftRailCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' && shouldCollapseLeftRailByDefault(window.innerWidth),
  );
  const lastCompactBreakpointRef = useRef<boolean>(
    typeof window !== 'undefined' && shouldCollapseLeftRailByDefault(window.innerWidth),
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncRailOnBreakpoint = () => {
      const nextCompact = shouldCollapseLeftRailByDefault(window.innerWidth);
      if (nextCompact !== lastCompactBreakpointRef.current) {
        lastCompactBreakpointRef.current = nextCompact;
        setLeftRailCollapsed(nextCompact);
      }
    };
    window.addEventListener('resize', syncRailOnBreakpoint);
    return () => window.removeEventListener('resize', syncRailOnBreakpoint);
  }, []);
  const [sideDockTab, setSideDockTab] = useState<AuditionDockTabId>('files');
  const [trackHeightPx, setTrackHeightPx] = useState<number>(82);

  const handleStartSplitSashDrag = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startY = e.clientY;
      const startTrackH = trackHeightPx;
      const onMouseMove = (moveEvent: MouseEvent) => {
        const deltaY = moveEvent.clientY - startY;
        const nextH = Math.max(46, Math.min(180, Math.round(startTrackH + deltaY * 0.55)));
        setTrackHeightPx(nextH);
      };
      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [trackHeightPx],
  );

  // Studio Tool Modals state
  const [renderModalOpen, setRenderModalOpen] = useState(false);
  const [lifecycleModalOpen, setLifecycleModalOpen] = useState(false);
  const [lifecycleInitialTab, setLifecycleInitialTab] = useState<LifecycleModalTab>('health');
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [isTestingLru, setIsTestingLru] = useState(false);

  // Mission 07/09/10/Unified Processing state controllers (Light-First default!)
  const workflowRef = useRef<StudioWorkflowController | null>(null);
  if (!workflowRef.current) {
    const initialEffectiveTheme = resolveEffectiveTheme(globalSettings.appearance.theme);
    workflowRef.current = new StudioWorkflowController({
      projectStore: createBrowserLocalProjectStore(),
      initialLocale: globalSettings.language.locale,
      initialTheme: initialEffectiveTheme,
    });
  }
  const [workflowState, setWorkflowState] = useState<StudioWorkflowState>(() =>
    workflowRef.current!.getState(),
  );
  const [companionEndpoint, setCompanionEndpoint] = useState<string>(() =>
    loadConfiguredCompanionEndpoint(),
  );
  const handleChangeCompanionEndpoint = useCallback((nextEndpoint: string) => {
    const saved = saveConfiguredCompanionEndpoint(nextEndpoint);
    if (saved.valid) {
      setCompanionEndpoint(saved.normalizedEndpoint);
    }
  }, []);
  const modelManagerRef = useRef(createSharedLocalModelLifecycleManager());
  const syncModelSnapshotToWorkflow = useCallback(() => {
    const snap = modelManagerRef.current.getSnapshot();
    setHasBrowserInstalledModel(Boolean(snap.activeModel));
    if (snap.activeModel && snap.runtimeReady) {
      setActiveFailure(null);
      setAsrInlineFeedback((prev) =>
        prev?.kind === 'MODEL_NOT_INSTALLED' ? null : prev,
      );
      workflowRef.current?.setAsrState({
        state: 'MODEL_READY',
        modelId: snap.activeModel.modelId,
        modelVersion: snap.activeModel.version,
        message: `مدل محلی ${snap.activeModel.modelId} (${snap.activeModel.version}) تأیید و در موتور استنتاج بارگذاری شده است.`,
      });
    } else if (snap.activeModel) {
      setActiveFailure(null);
      setAsrInlineFeedback((prev) =>
        prev?.kind === 'MODEL_NOT_INSTALLED' ? null : prev,
      );
      workflowRef.current?.setAsrState({
        state: 'MODEL_AVAILABLE',
        modelId: snap.activeModel.modelId,
        modelVersion: snap.activeModel.version,
        message: `مدل محلی ${snap.activeModel.modelId} (${snap.activeModel.version}) در OPFS ذخیره و تأیید شده است (در انتظار مقداردهی جلسه استنتاج).`,
      });
    } else if (snap.state === 'INTEGRITY_FAILURE') {
      workflowRef.current?.setAsrState({
        state: 'MODEL_INTEGRITY_FAILURE',
        modelId: null,
        modelVersion: null,
        message: snap.lastError ?? 'عدم تطابق امضای SHA-256 در فایل مدل ذخیره‌شده.',
      });
    } else if (shahabRuntimeStatusRef.current?.available) {
      workflowRef.current?.setAsrState({
        state: 'MODEL_READY',
        modelId: shahabRuntimeStatusRef.current.modelId,
        modelVersion: shahabRuntimeStatusRef.current.modelVersion,
        message: `موتور شهاب (${shahabRuntimeStatusRef.current.modelId}) متصل و آماده اجرا است.`,
      });
    } else {
      workflowRef.current?.setAsrState({
        state: 'MODEL_NOT_INSTALLED',
        modelId: null,
        modelVersion: null,
        message: 'مدل محلی نصب نشده است.',
      });
    }
  }, []);

  useEffect(() => {
    let active = true;
    const bootstrap = new ShahabBrowserModelBootstrap({
      modelManager: modelManagerRef.current,
      onSnapshot: (snap) => {
        if (!active) return;
        setShahabBrowserPrep(snap);
        if (isShahabBrowserPrepRunnable(snap.state)) {
          setHasBrowserInstalledModel(true);
          setIsInstallingBrowserModel(false);
          setBrowserModelInstallPct(null);
          syncModelSnapshotToWorkflow();
        } else if (
          snap.state === 'DOWNLOADING' ||
          snap.state === 'VERIFYING' ||
          snap.state === 'CHECKING'
        ) {
          setIsInstallingBrowserModel(snap.state !== 'CHECKING');
          setBrowserModelInstallPct(snap.progressPct);
        } else if (snap.state === 'FAILED' || snap.state === 'NOT_INSTALLED') {
          setIsInstallingBrowserModel(false);
          setBrowserModelInstallPct(null);
        }
      },
    });
    shahabBrowserBootstrapRef.current = bootstrap;

    void modelManagerRef.current
      .initialize()
      .then(() => {
        if (!active) return;
        syncModelSnapshotToWorkflow();
        // Product shell: background OPFS prep without blocking UI.
        void bootstrap.startBackgroundPrep();
      })
      .catch(() => {
        if (!active) return;
        syncModelSnapshotToWorkflow();
        void bootstrap.startBackgroundPrep();
      });
    return () => {
      active = false;
      bootstrap.dispose();
      if (shahabBrowserBootstrapRef.current === bootstrap) {
        shahabBrowserBootstrapRef.current = null;
      }
    };
  }, [syncModelSnapshotToWorkflow]);

  const executionModeStoreRef = useRef(new ExecutionModePreferenceStore());
  const [executionMode, setExecutionMode] = useState<ExecutionMode>(() =>
    executionModeStoreRef.current.getPreferredMode(),
  );
  const cloudAsrConfigured = false;
  const [activeFailure, setActiveFailure] = useState<UserFacingFailureModel | null>(null);
  const hamtaAlignmentResult = workflowState.hamtaState.lastResult;
  const hamtaCtcSessionRef = useRef<HamtaOnnxCtcEvidenceProvider | null>(null);
  const hamtaCtcAbortRef = useRef<AbortController | null>(null);
  const externalCtcJsonRef = useRef<CtcLogProbEvidence | null>(null);
  /** Last CTC frame evidence retained from Browser FastConformer ASR (single-window handoff). */
  const lastAsrCtcEvidenceRef = useRef<CtcLogProbEvidence | null>(null);
  /** Engine metadata for session word-timing capability (never flips product advertisement). */
  const lastAsrHandoffMetaRef = useRef<{
    architecture?: string | null;
    runtimeTarget?: string | null;
    modelId?: string | null;
    windowCount?: number | null;
  } | null>(null);
  const [hamtaCtcEvidenceLabel, setHamtaCtcEvidenceLabel] = useState<string | null>(null);
  const [hamtaAcousticPauses, setHamtaAcousticPauses] = useState<
    readonly StudioAcousticPauseMarker[]
  >([]);
  const [hamtaSessionHonestyNotice, setHamtaSessionHonestyNotice] = useState<string | null>(null);

  const transportRef = useRef<StudioAudioTransport | null>(null);
  const projectResourceLeaseRef = useRef<ProjectResourceLeaseSlot>(new ProjectResourceLeaseSlot());
  const projectOpenSequenceRef = useRef(0);
  const isMountedRef = useRef<boolean>(true);
  const activePlaybackScopeRef = useRef<'timeline' | 'selection'>('timeline');
  const playbackGenerationRef = useRef(0);
  const historyRef = useRef<TimelineHistoryManager>(new TimelineHistoryManager());
  const autosaveCoordinatorRef = useRef<AutosaveCoordinator<{
    readonly name: string;
    readonly tracks: Track[];
    readonly tokens: PersianWordToken[];
    readonly recommendations: SmartRecommendation[];
    readonly projectPreferences: Record<string, unknown>;
  }> | null>(null);
  const interactionModeControllerRef = useRef(new InteractionModeController());
  const [wordDeletionMode, setWordDeletionMode] = useState<'NAVIGATION' | 'EDIT'>(
    () => interactionModeControllerRef.current.getMode(),
  );
  const wordDeletionServiceRef = useRef<WordDeletionService | null>(null);
  const [wordDeletionDecisions, setWordDeletionDecisions] = useState<
    readonly WordDeletionDecision[]
  >([]);
  const [wordDeletionSnapshotDigest, setWordDeletionSnapshotDigest] = useState<string | null>(null);
  const [wordDeletionSnapshotId, setWordDeletionSnapshotId] = useState<string | null>(null);
  const [wordDeletionSnapshot, setWordDeletionSnapshot] = useState<WordDeletionSnapshot | null>(null);
  const [edlSoftDeleteOrigins, setEdlSoftDeleteOrigins] = useState<EngineIiiSoftDeleteOriginMap>({});
  const previewRevisionCacheRef = useRef(new PreviewRevisionCache());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const keydownHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});

  const sessionLockRef = useRef<CrashRecoveryAndSessionLock | null>(null);
  const lockLifecycleChainRef = useRef<Promise<void>>(Promise.resolve());
  const [projectLockState, setProjectLockState] = useState<ProjectLockState>('ACQUIRING');
  const [checkpointStatus, setCheckpointStatus] = useState<RecoveryWriteResult | null>(null);
  const [recoveryInspection, setRecoveryInspection] =
    useState<CrashRecoveryInspectionResult | null>(null);
  const [projectSessionNonce, setProjectSessionNonce] = useState(0);
  const pendingRestoreHamtaMetadataRef = useRef<HamtaProjectMetadataRecord | null>(null);
  const asrProjectEpochRef = useRef(0);

  useEffect(() => {
    setStudioNextStepPhase(
      resolveStudioNextStepPhase({
        tokenCount: tokens.length,
        hamtaStatus: workflowState.hamtaState.status,
        hasEdlSnapshot: workflowState.edlSnapshot !== null,
      }),
    );
    // Re-derive only when the Studio session identity changes (new/open/restore).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional session-boundary sync
  }, [projectSessionNonce]);

  const advanceProjectSession = (preserveActiveAsr = false) => {
    asrProjectEpochRef.current += 1;
    activeLocalWorkflowAbortRef.current?.abort();
    activeLocalWorkflowAbortRef.current = null;
    if (!preserveActiveAsr) {
      activeShahabTranscribeAbortRef.current?.abort();
      activeShahabTranscribeAbortRef.current = null;
      setIsTranscribingAsr(false);
    }
    hamtaCtcAbortRef.current?.abort();
    hamtaCtcAbortRef.current = null;
    workflowRef.current?.cancelHamtaAlignment();
    setIsAligningHamtaPrimary(false);
    setStudioNextStepPhase('SHAHAB_ASR');
    setProjectSessionNonce((nonce) => nonce + 1);
  };
  const projectRevisionRef = useRef<number>(1);
  const activeEditRevisionRef = useRef<number>(0);
  const latestTracksRef = useRef<Track[]>(tracks);
  latestTracksRef.current = tracks;
  const latestProjectRef = useRef<LoadedStudioProject>(project);
  latestProjectRef.current = project;

  const activeProjectId = useMemo(() => {
    const primaryAssetId = Object.keys(project.assets)[0];
    return primaryAssetId ? `avapardaz-${primaryAssetId.replace(/[^A-Za-z0-9_-]/g, '_')}` : 'avapardaz-demo-ep42';
  }, [project.assets]);

  const commitWordDeletionDurably = async (params: {
    readonly operationType: 'WORD_DELETE' | 'WORD_RESTORE' | 'BATCH_DELETE';
    readonly tokenIds: readonly string[];
    readonly decisionId: string | null;
    readonly snapshotId: string | null;
    readonly snapshotDigest: string | null;
    readonly sourceAssetId: string;
    readonly sourceAudioHash: string;
    readonly tracks: Track[];
    readonly nextTokens: PersianWordToken[];
    readonly nextRecommendations: SmartRecommendation[];
    readonly wordDeletionDecisions: readonly WordDeletionDecision[];
  }): Promise<
    | { readonly ok: true; readonly duplicate: boolean }
    | { readonly ok: false; readonly code: string; readonly message: string }
  > => {
    const previousRevision = activeEditRevisionRef.current;
    const nextRevision = previousRevision + 1;
    const transactionId =
      `edit_${activeProjectId}_${params.sourceAssetId}_${nextRevision}_${params.operationType}_${params.tokenIds.join('_')}`;
    const entry: DurableEditJournalEntry = {
      schemaVersion: '1.0.0',
      transactionId,
      projectId: activeProjectId,
      sourceAssetId: params.sourceAssetId,
      sourceAudioHash: params.sourceAudioHash,
      operationType: params.operationType,
      decisionId: params.decisionId,
      tokenIds: [...params.tokenIds],
      previousRevision,
      newRevision: nextRevision,
      snapshotId: params.snapshotId,
      snapshotDigest: params.snapshotDigest,
      payloadDigest: deterministicHexHash(
        JSON.stringify({
          operationType: params.operationType,
          decisionId: params.decisionId,
          tokenIds: params.tokenIds,
          snapshotDigest: params.snapshotDigest,
        }),
      ),
      createdAtMs: Date.now(),
      provenance: 'USER',
      validationStatus: 'VALID',
    };
    const result = await projectLibraryStore.commitDurableEdit({
      projectId: activeProjectId,
      sourceAssetId: params.sourceAssetId,
      sourceAudioHash: params.sourceAudioHash,
      entry,
      updatedProjectPatch: {
        tracks: params.tracks,
        tokens: params.nextTokens,
        recommendations: params.nextRecommendations,
        wordDeletionDecisions: params.wordDeletionDecisions,
      },
    });
    if (result.ok && !result.duplicate) {
      activeEditRevisionRef.current = nextRevision;
    }
    return result;
  };

  const handleWordInteractionModeChange = useCallback(
    (nextMode: 'NAVIGATION' | 'EDIT') => {
      const transition = interactionModeControllerRef.current.setMode(nextMode, {
        projectId: activeProjectId,
        transcriptAvailable: tokens.length > 0,
      });
      setWordDeletionMode(interactionModeControllerRef.current.getMode());
      if (transition) {
        setStatusNotice(
          nextMode === 'EDIT'
            ? 'حالت ویرایش فعال شد؛ تغییر فقط با اقدام صریح انجام می‌شود.'
            : 'حالت ناوبری فعال شد؛ عملیات ویرایش غیرفعال است.',
        );
      }
    },
    [activeProjectId, tokens.length],
  );

  const buildCanonicalProjectSnapshot = (
    projId: string,
    proj: LoadedStudioProject,
    currentTracks: Track[],
    revision: number,
  ): { doc: ProjectDocument; assetIdentities: AssetIdentityRecord[] } => {
    const canonicalTracks: TimelineTrack[] = currentTracks.map((tr) => ({
      id: tr.id,
      name: tr.name,
      syncGroupId: tr.syncGroupId ?? null,
      speakerId: null,
      muted: Boolean(tr.muted),
      solo: Boolean(tr.solo),
      clips: tr.clips.map((c) => {
        const timelineStart = Math.max(0, Math.round(c.timelineRange.startFlicks));
        const timelineEnd = Math.max(timelineStart + 1, Math.round(c.timelineRange.endFlicks));
        const clipDuration = timelineEnd - timelineStart;
        const sourceStart = Math.max(0, Math.round(c.sourceStartFlicks));
        return {
          id: c.id,
          trackId: tr.id,
          kind: c.kind === 'room-tone-fill' ? 'ROOM_TONE_FILL' : 'AUDIO_ASSET',
          assetId: c.assetId,
          sourceRange: {
            start: sourceStart,
            end: sourceStart + clipDuration,
          },
          timelineRange: {
            start: timelineStart,
            end: timelineEnd,
          },
          fadeInFlicks: Math.max(0, Math.round(msToFlicks(c.fadeInMs))),
          fadeOutFlicks: Math.max(0, Math.round(msToFlicks(c.fadeOutMs))),
          gainDb: Number.isFinite(c.gainDb) ? c.gainDb : 0,
        };
      }),
    }));

    const supportedRates = [16000, 22050, 24000, 32000, 44100, 48000, 96000] as const;
    const canonicalSampleRate = (
      supportedRates.includes(proj.sampleRate as (typeof supportedRates)[number])
        ? proj.sampleRate
        : 48000
    ) as SampleRate;

    const assetIdentities: AssetIdentityRecord[] = Object.values(proj.assets).map((asset) => {
      const pcm = proj.pcmSources[asset.id];
      return {
        assetId: asset.id,
        contentVersion: asset.contentVersion || 1,
        fullContentSha256: asset.contentHash || 'unhashed-local-asset',
        partialFingerprintSha256: asset.partialFingerprint || asset.contentHash || 'unhashed-local-asset',
        fileSize: Math.max(0, asset.fileSizeBytes),
        sampleRate: canonicalSampleRate,
        channelCount: asset.channelLayout === 'stereo' ? 2 : 1,
        sampleCount: pcm ? pcm.length : asset.exactSampleCount || 0,
        originalFileName: asset.name || 'audio.wav',
      };
    });

    return {
      doc: {
        projectId: projId,
        name: proj.projectName || 'پروژه آواپرداز',
        canonicalSampleRate,
        versions: {
          projectSchemaVersion: 2,
          audioEngineVersion: '1.2.0',
          processingNodeCatalogVersion: '1.2',
          activeModelBundleVersion: 'fa-asr-bundle-1.2',
        },
        revision,
        tracks: canonicalTracks,
        recommendations: [],
      },
      assetIdentities,
    };
  };

  const persistDirtyCheckpointForCurrentState = (nextTracks: Track[]) => {
    const lockMgr = sessionLockRef.current;
    if (!lockMgr || lockMgr.getLockState() !== 'LOCKED') return;
    projectRevisionRef.current += 1;
    const { doc, assetIdentities } = buildCanonicalProjectSnapshot(
      activeProjectId,
      latestProjectRef.current,
      nextTracks,
      projectRevisionRef.current,
    );
    void lockMgr
      .persistRecoveryCheckpoint(doc, {
        shutdownState: 'DIRTY_ACTIVE',
        requiredAssetIdentities: assetIdentities,
        requireHeldLock: true,
      })
      .then((res) => {
        setCheckpointStatus(res);
        if (!res.persisted) {
          setStatusNotice(
            `هشدار بازیابی بحران (${res.errorCode ?? 'STORAGE_ERROR'}): ذخیره Checkpoint پایدار ناموفق بود — پروژه در وضعیت محافظت‌نشده است.`,
          );
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    let cancelled = false;
    isMountedRef.current = true;
    const transport = new StudioAudioTransport();
    transportRef.current = transport;

    const broker = new StorageBrokerClient({
      mainThreadCacheBytes: AVAPARDAZ_AUDIO_CACHE_SPLIT.mainThreadBytes,
      workerCacheBytes: 0,
    });
    brokerRef.current = broker;

    const budgetManager = getSharedMemoryBudgetManager();
    const unregisterEviction = budgetManager.registerCacheEvictionCallback(() => {
      broker.lruCache.evictToBudget(0);
      if (!cancelled) {
        setTelemetry(broker.getTelemetry());
      }
    });

    const initPromise = broker.init();
    brokerReadyPromiseRef.current = initPromise;

    void initPromise
      .then((t) => {
        if (!cancelled) {
          setTelemetry(t);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setStatusNotice(
            `خطای راه‌اندازی Storage Broker: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      });

    // AUDIT-007: skip HTTP Shahab probes on public cloud hosts (no fetch / no 404 spam).
    void fetchShahabRuntimeStatusProbe()
      .then((probe) => {
        if (cancelled) return;
        setShahabStatusCheckedOnce(true);
        setShahabStatusLastCheckedMs(Date.now());
        setShahabProbeErrorCode(probe.errorCode ?? null);
        const status = probe.status;
        if (status) {
          shahabRuntimeStatusRef.current = status;
          setShahabRuntimeStatus(status);
          if (status.available) {
            workflowRef.current?.setAsrState({
              state: 'MODEL_READY',
              modelId: status.modelId,
              modelVersion: status.modelVersion,
              message: `موتور شهاب (${status.modelId}) متصل و آماده اجرا است.`,
            });
          }
        }
        // Initial runtime discovery is background health state, not an action
        // result. The SHAHAB status widget already renders OFFLINE / HOST_UNSUPPORTED
        // when local HTTP is absent; do not overwrite unrelated Studio notices.
      })
      .catch(() => {
        if (!cancelled) {
          setShahabStatusCheckedOnce(true);
          setShahabStatusLastCheckedMs(Date.now());
          setShahabProbeErrorCode('NETWORK');
        }
      });

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      asrProjectEpochRef.current += 1;
      activeImportAbortRef.current?.abort();
      activeImportAbortRef.current = null;
      shahabProbeAbortRef.current?.abort();
      shahabProbeAbortRef.current = null;
      activeShahabTranscribeAbortRef.current?.abort();
      activeShahabTranscribeAbortRef.current = null;
      activeLocalWorkflowAbortRef.current?.abort();
      activeLocalWorkflowAbortRef.current = null;
      isImportingAudioRef.current = false;
      brokerReadyPromiseRef.current = null;
      unregisterEviction();
      transport.stop();
      transport.dispose();
      void hamtaCtcSessionRef.current?.dispose();
      hamtaCtcSessionRef.current = null;
      projectResourceLeaseRef.current.clear();
      broker.dispose();
    };
  }, []);

  const refreshShahabRuntimeStatus = useCallback(async (showSpinner = false) => {
    const seq = ++shahabProbeSeqRef.current;
    shahabProbeAbortRef.current?.abort();
    const probeController = new AbortController();
    shahabProbeAbortRef.current = probeController;

    if (showSpinner) setIsRefreshingShahabStatus(true);
    try {
      const probe = await fetchShahabRuntimeStatusProbe(probeController.signal);
      if (!isMountedRef.current || seq !== shahabProbeSeqRef.current || probeController.signal.aborted) {
        return;
      }
      setShahabStatusCheckedOnce(true);
      setShahabStatusLastCheckedMs(Date.now());
      setShahabProbeErrorCode(probe.errorCode ?? null);
      const status = probe.status;
      shahabRuntimeStatusRef.current = status;
      setShahabRuntimeStatus(status);
      // Background health polling must not overwrite an active edit/render
      // notice. Explicit spinner-driven probes may surface their own failure.
      if (!status && probe.errorFa && showSpinner) {
        setStatusNotice(probe.errorFa);
      }
      if (status?.available) {
        const currentAsrState = workflowRef.current?.getState().asrState;
        if (currentAsrState === 'MODEL_NOT_INSTALLED' || currentAsrState === 'RUNTIME_UNAVAILABLE') {
          workflowRef.current?.setAsrState({
            state: 'MODEL_READY',
            modelId: status.modelId,
            modelVersion: status.modelVersion,
            message: `موتور شهاب (${status.modelId}) متصل و آماده اجرا است.`,
          });
        }
      }
    } finally {
      if (showSpinner && isMountedRef.current && seq === shahabProbeSeqRef.current) {
        setIsRefreshingShahabStatus(false);
      }
    }
  }, []);

  // Real-time live polling for SHAHAB engine status widget while on Studio tab.
  // AUDIT-007: never interval-poll HTTP Shahab on public Cloudflare hosts.
  useEffect(() => {
    if (activeTab !== 'studio') return;
    if (!shouldProbeShahabLocalHttp()) return;
    const intervalMs = isTranscribingAsr ? 1500 : 4000;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshShahabRuntimeStatus(false);
    }, intervalMs);
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void refreshShahabRuntimeStatus(false);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      window.clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [activeTab, isTranscribingAsr, refreshShahabRuntimeStatus]);

  // Real project session lock acquisition, crash recovery inspection, lock-loss guard & clean shutdown
  useEffect(() => {
    let cancelled = false;
    const sessionLock = new CrashRecoveryAndSessionLock();
    sessionLockRef.current = sessionLock;
    setProjectLockState('ACQUIRING');

    const unsubLockLost = sessionLock.onLockLost((ev) => {
      if (cancelled) return;
      setProjectLockState(ev.nextState);
      setStatusNotice(
        `قفل انحصاری پروژه از دست رفت (${ev.reasonCode}): حالت فقط‌خواندنی فعال شد تا از تداخل ویرایش جلوگیری شود.`,
      );
    });

    const acquireTask = lockLifecycleChainRef.current
      .catch(() => {})
      .then(async () => {
        if (cancelled) {
          return;
        }
        const lockRes = await sessionLock.acquireProjectLock(activeProjectId);
        if (cancelled) {
          await sessionLock.releaseProjectLockAsync();
          return;
        }
        setProjectLockState(lockRes.state);
        if (!lockRes.acquired) {
          if (lockRes.state === 'LOCK_UNAVAILABLE') {
            setStatusNotice(
              'حالت فقط‌خواندنی امن: مرورگر فعلی از قفل انحصاری (Web Locks / IndexedDB) پشتیبانی نمی‌کند.',
            );
          } else {
            setStatusNotice(
              'حالت فقط‌خواندنی: این پروژه هم‌اکنون در تب دیگری باز است و ویرایش هم‌زمان مسدود شد.',
            );
          }
          return;
        }

        const inspection = await sessionLock.inspectCrashRecovery(activeProjectId);
        if (cancelled) return;
        setRecoveryInspection(inspection);
        if (inspection.status === 'RECOVERY_CORRUPTED' || inspection.status === 'RECOVERY_INCOMPATIBLE') {
          setStatusNotice(
            `هشدار بازیابی (${inspection.status}): نقطه بازیابی ذخیره‌شده آسیب‌دیده یا ناسازگار است (${inspection.errorCode ?? 'UNKNOWN'}).`,
          );
        } else if (inspection.status === 'RECOVERY_STORAGE_UNAVAILABLE') {
          setStatusNotice(
            'هشدار ذخیره‌سازی: حافظه پایدار بازیابی بحران در این محیط در دسترس نیست.',
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProjectLockState('ERROR');
        }
      });

    lockLifecycleChainRef.current = acquireTask;

    const handlePageHide = () => {
      if (sessionLock.getLockState() === 'LOCKED') {
        const { doc, assetIdentities } = buildCanonicalProjectSnapshot(
          activeProjectId,
          latestProjectRef.current,
          latestTracksRef.current,
          projectRevisionRef.current,
        );
        void sessionLock.completeCleanShutdown(doc, assetIdentities).catch(() => {});
      } else {
        void sessionLock.releaseProjectLockAsync().catch(() => {});
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', handlePageHide);
    }

    return () => {
      cancelled = true;
      unsubLockLost();
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', handlePageHide);
      }
      const cleanupTask = acquireTask
        .catch(() => {})
        .then(async () => {
          if (sessionLock.getLockState() === 'LOCKED') {
            const { doc, assetIdentities } = buildCanonicalProjectSnapshot(
              activeProjectId,
              latestProjectRef.current,
              latestTracksRef.current,
              projectRevisionRef.current,
            );
            await sessionLock.completeCleanShutdown(doc, assetIdentities);
          } else {
            await sessionLock.releaseProjectLockAsync();
          }
        })
        .catch(() => {});
      lockLifecycleChainRef.current = cleanupTask;
    };
  }, [activeProjectId]);

  // Keep StudioWorkflowController subscribed for the full app lifetime
  useEffect(() => {
    const ctrl = workflowRef.current!;
    const unsub = ctrl.subscribe(setWorkflowState);
    return () => {
      unsub();
    };
  }, []);

  // Open project in StudioWorkflowController ONLY when a genuinely new project session loads
  // (never on in-place PCM edits like denoise/redaction/EQ/WSOLA or Undo/Redo!)
  // AUDIT-011: preconditions extracted to studio/projectOpenPreconditions.ts
  useEffect(() => {
    const ctrl = workflowRef.current!;
    const currentProject = latestProjectRef.current;
    const openGate = evaluateProjectOpenPreconditions(currentProject);
    if (!openGate.ready) return;

    const { primaryAsset, primaryPcm } = openGate;
    interactionModeControllerRef.current.reset({
      projectId: activeProjectId,
    });
    setWordDeletionMode('NAVIGATION');
    wordDeletionServiceRef.current = new WordDeletionService({
      projectId: activeProjectId,
      sourceAssetId: primaryAsset.id,
      sourceAudioHash: primaryAsset.contentHash,
      transcriptRevision: `tr_${projectSessionNonce}`,
      timelineRevision: projectRevisionRef.current,
      initialDecisions: wordDeletionDecisions,
    });
    ctrl.openProject({
      projectId: primaryAsset.id,
      projectName: currentProject.projectName,
      sourceAudio: {
        sourceAudioId: primaryAsset.id,
        sourceAudioHash: primaryAsset.contentHash,
        fileName: primaryAsset.name,
        format: primaryAsset.container,
        sampleRate: (currentProject.sampleRate as SampleRate) || 48000,
        channelCount: 1,
        bitDepth: 32,
        totalSamples: primaryPcm.length,
        durationSec: openGate.durationSec,
        fileSizeBytes: primaryAsset.fileSizeBytes,
        importStatus: openGate.importStatus,
        isDemoFixture: openGate.isDemoFixture,
      },
      initialSegments: buildTranscriptSegmentsFromTokens(
        currentProject.tokens,
        openGate.trackNameById,
      ),
    });
    const pendingHamtaMeta = pendingRestoreHamtaMetadataRef.current;
    pendingRestoreHamtaMetadataRef.current = null;
    if (pendingHamtaMeta) {
      ctrl.restoreHamtaMetadata(pendingHamtaMeta);
    }
  }, [activeProjectId, projectSessionNonce]);

  const handleUpdateGlobalSettings = useCallback((next: GlobalSettingsV1) => {
    setGlobalSettings((prev) => {
      if (next.playback.loopEnabledByDefault !== prev.playback.loopEnabledByDefault) {
        setLoopSelection(next.playback.loopEnabledByDefault);
      }
      return next;
    });
    setSettingsSaveStatus('saving');
    const saved = saveGlobalSettings(next);
    if (saved.ok) {
      setSettingsSaveStatus('saved');
      setSettingsSaveError(null);
    } else {
      setSettingsSaveStatus('error');
      setSettingsSaveError(saved.error ?? 'Failed to persist settings');
    }
    const effectiveTheme = resolveEffectiveTheme(next.appearance.theme);
    workflowRef.current?.setTheme(effectiveTheme);
    workflowRef.current?.setLocale(next.language.locale);
    setPlaybackRate(next.playback.defaultRate);
  }, []);

  const handleToggleThemeQuick = useCallback(() => {
    const currentEffective = resolveEffectiveTheme(globalSettings.appearance.theme);
    const nextTheme = currentEffective === 'dark' ? 'light' : 'dark';
    handleUpdateGlobalSettings({
      ...globalSettings,
      appearance: {
        ...globalSettings.appearance,
        theme: nextTheme,
      },
    });
  }, [globalSettings, handleUpdateGlobalSettings]);

  const handleToggleLocaleQuick = useCallback(
    (nextLocale?: WorkflowLocale) => {
      const target: WorkflowLocale =
        nextLocale ?? (globalSettings.language.locale === 'fa' ? 'en' : 'fa');
      handleUpdateGlobalSettings({
        ...globalSettings,
        language: {
          ...globalSettings.language,
          locale: target,
        },
      });
    },
    [globalSettings, handleUpdateGlobalSettings],
  );

  useEffect(() => {
    if (!isLabMode && activeTab !== 'studio') {
      setActiveTab('studio');
    }
  }, [activeTab, isLabMode]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const effectiveTheme = resolveEffectiveTheme(globalSettings.appearance.theme);
    applyThemeToDocument(effectiveTheme);
    applyAccessibilityAttributesToDocument({
      fontScale: globalSettings.workspace.transcriptFontScale,
      motionPreference: globalSettings.accessibility.motion,
      highContrast: globalSettings.accessibility.highContrast,
      density: globalSettings.workspace.density,
    });
    document.documentElement.lang = globalSettings.language.locale === 'fa' ? 'fa' : 'en';
    document.documentElement.dir = globalSettings.language.locale === 'fa' ? 'rtl' : 'ltr';
  }, [
    globalSettings.appearance.theme,
    globalSettings.language.locale,
    globalSettings.workspace.transcriptFontScale,
    globalSettings.workspace.density,
    globalSettings.accessibility.motion,
    globalSettings.accessibility.highContrast,
    workflowState.theme,
    workflowState.locale,
  ]);

  // Listen for OS theme changes ONLY when user explicitly selected 'system'
  useEffect(() => {
    if (globalSettings.appearance.theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const eff = resolveEffectiveTheme('system', mq.matches);
      applyThemeToDocument(eff);
      workflowRef.current?.setTheme(eff);
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [globalSettings.appearance.theme]);

  // Load persisted Projects Hub list from IndexedDB
  const refreshProjectsHub = useCallback(async () => {
    setHubLoading(true);
    setHubError(null);
    try {
      const res = await projectLibraryStore.listProjects();
      setHubProjects(res.projects);
      setHubCorruptedCount(res.corruptedCount);
    } catch (err) {
      setHubError(
        err instanceof Error
          ? err.message
          : 'بارگذاری فهرست پروژه‌های محلی با خطا مواجه شد.',
      );
    } finally {
      setHubLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshProjectsHub();
  }, [refreshProjectsHub]);

  const navigateRoute = useCallback(
    (
      target: {
        appView: 'projects' | 'studio';
        projectId?: string | null;
        activeTab?: WorkspaceTab;
      },
      options?: { replace?: boolean },
    ) => {
      if (typeof window === 'undefined') return;
      try {
        const nextUrl = buildStudioRouteUrl({
          appView: target.appView,
          projectId: target.projectId,
          activeTab: target.activeTab,
          preserveLabMode: isLabMode,
        });
        const currentRelative = `${window.location.pathname}${window.location.search}`;
        if (currentRelative === nextUrl) return;
        if (options?.replace) {
          window.history.replaceState({}, '', nextUrl);
        } else {
          window.history.pushState({}, '', nextUrl);
        }
      } catch {
        // Ignore restricted history APIs
      }
    },
    [isLabMode],
  );

  const handleOpenHubProject = useCallback(
    async (projectId: string, options?: { skipHistoryPush?: boolean; replaceHistory?: boolean }) => {
      const requestSequence = ++projectOpenSequenceRef.current;
      try {
        setStatusNotice('در حال بارگذاری پروژه از حافظه محلی...');
        const recovery = await projectLibraryStore.executeProjectRecovery(projectId);
        if (recovery.manualInterventionRequired) {
          setStatusNotice(
            `پروژه برای ایمنی از باز شدن مسدود شد: بازیابی نیازمند اقدام دستی است (${recovery.failureCode ?? 'UNKNOWN'}).`,
          );
          return;
        }
        const loadedRec = await projectLibraryStore.getProjectWithAudio(projectId);
        if (requestSequence !== projectOpenSequenceRef.current) return;

        if (activePersistedProjectId) {
          const persistedHistory = await projectLibraryStore.getProjectHistory(projectId);
          if (persistedHistory) {
            historyRef.current.restoreHistory(
              persistedHistory.undo,
              persistedHistory.redo,
            );
          }
        }

        const imported = await importAudioProject(loadedRec.audioFile, {
          broker: brokerRef.current,
          brokerReady: brokerReadyPromiseRef.current,
          memoryBudgetManager: getSharedMemoryBudgetManager(),
          retainActivePcmMirror:
            loadedRec.audioFile.size <= AVAPARDAZ_AUDIO_CACHE_SPLIT.mainThreadBytes,
        });
        if (requestSequence !== projectOpenSequenceRef.current) {
          imported.runtimeResourceLease?.dispose();
          return;
        }

        transportRef.current?.stop();
        setIsPlaying(false);
        projectResourceLeaseRef.current.replaceWith(imported.runtimeResourceLease ?? null);
        historyRef.current = new TimelineHistoryManager();

        const hydratedProject: LoadedStudioProject = {
          ...imported,
          projectName: loadedRec.record.name,
        };
        const hydratedTracks =
          loadedRec.record.tracks.length > 0
            ? cloneTracks(loadedRec.record.tracks)
            : cloneTracks(imported.tracks);
        const hydratedTokens = cloneTokens(loadedRec.record.tokens);
        const hydratedRecs = cloneRecommendations(loadedRec.record.recommendations);

        setProject(hydratedProject);
        advanceProjectSession();
        setTracks(hydratedTracks);
        setTokens(hydratedTokens);
        setRecommendations(hydratedRecs);
        setWordDeletionDecisions(
          loadedRec.record.wordDeletionDecisions
            ? [...loadedRec.record.wordDeletionDecisions]
            : [],
        );
        setEdlSoftDeleteOrigins({});
        setWordDeletionSnapshotId(null);
        setWordDeletionSnapshotDigest(null);
        setWordDeletionSnapshot(null);
        activeEditRevisionRef.current = loadedRec.record.editRevision ?? 0;
        projectRevisionRef.current = Math.max(1, loadedRec.record.editRevision ?? 1);
        void projectLibraryStore
          .getDurableEditJournal(loadedRec.record.id)
          .then((journalEntries) => {
            let expectedRevision = 0;
            for (const entry of journalEntries) {
              if (
                entry.projectId !== loadedRec.record.id ||
                entry.previousRevision !== expectedRevision ||
                entry.newRevision !== expectedRevision + 1
              ) {
                setStatusNotice('بازیابی تاریخچه ویرایش ناقص بود؛ تغییرات پایدار پیشین حفظ شدند.');
                return;
              }
              expectedRevision = entry.newRevision;
            }
            projectRevisionRef.current = Math.max(
              loadedRec.record.editRevision ?? 0,
              expectedRevision,
            );
            activeEditRevisionRef.current = expectedRevision;
          })
          .catch(() => {
            setStatusNotice('خواندن تاریخچه ویرایش پایدار ناموفق بود؛ پروژه به صورت ایمن باز شد.');
          });
        setWordDeletionMode(
          interactionModeControllerRef.current.reset({
            projectId: loadedRec.record.id,
          }).toMode,
        );
        setSelectedRecId(hydratedRecs[0]?.id ?? null);
        setSelection(null);
        setPlayheadSec(0);
        setLoopSelection(globalSettings.playback.loopEnabledByDefault);
        setZoom(
          globalSettings.workspace.resetZoomOnProjectOpen
            ? 1
            : loadedRec.record.projectPreferences?.zoomLevel || 1,
        );
        setCustomMarkers(
          (loadedRec.record.projectPreferences?.markers ?? []).map((m) => ({
            id: m.id,
            label: m.label,
            startSec: m.timeSec,
          })),
        );
        pendingRestoreHamtaMetadataRef.current =
          loadedRec.record.projectPreferences?.hamtaMetadata ?? null;
        setActivePersistedProjectId(loadedRec.record.id);
        setProjectSaveStatus('saved');
        setAppView('studio');
        setActiveTab('studio');
        if (!options?.skipHistoryPush) {
          navigateRoute(
            { appView: 'studio', projectId: loadedRec.record.id, activeTab: 'studio' },
            { replace: options?.replaceHistory },
          );
        }
        setStatusNotice(`پروژه «${loadedRec.record.name}» بارگذاری شد.`);
      } catch (err) {
        if (requestSequence !== projectOpenSequenceRef.current) return;
        const msg = err instanceof Error ? err.message : 'باز کردن پروژه ناموفق بود.';
        setHubError(msg);
        setStatusNotice(msg);
      }
    },
    [
      globalSettings.playback.loopEnabledByDefault,
      globalSettings.workspace.resetZoomOnProjectOpen,
      navigateRoute,
    ],
  );

  // Sync browser Back/Forward history navigation cleanly with Studio & Lab routes
  const activePersistedProjectIdRef = useRef<string | null>(activePersistedProjectId);
  activePersistedProjectIdRef.current = activePersistedProjectId;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const parsed = parseStudioRoute();
      if (parsed.appView !== 'studio' || !parsed.projectId) {
        projectOpenSequenceRef.current += 1;
      }
      setIsLabMode(parsed.isLabMode);
      setAppView(parsed.appView);
      setActiveTab(parsed.isLabMode ? parsed.activeTab : 'studio');
      if (parsed.appView === 'studio' && parsed.projectId) {
        if (parsed.projectId !== activePersistedProjectIdRef.current) {
          void handleOpenHubProject(parsed.projectId, { skipHistoryPush: true });
        } else {
          projectOpenSequenceRef.current += 1;
        }
      } else if (parsed.appView === 'studio' && !parsed.projectId) {
        setActivePersistedProjectId(null);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [handleOpenHubProject]);

  // Auto-open persisted project if URL contains /studio/:id or ?project=<id>
  const initialProjectLoadRef = useRef(false);
  useEffect(() => {
    if (initialProjectLoadRef.current) return;
    initialProjectLoadRef.current = true;
    if (activePersistedProjectId) {
      void handleOpenHubProject(activePersistedProjectId, { replaceHistory: true });
    }
  }, [activePersistedProjectId, handleOpenHubProject]);

  const handleCreateHubProject = useCallback(
    async (params: {
      name: string;
      file: File;
      detectedContainer: string;
      initialTranscriptText?: string;
    }) => {
      projectOpenSequenceRef.current += 1;
      const imported = await importAudioProject(params.file, {
        broker: brokerRef.current,
        brokerReady: brokerReadyPromiseRef.current,
        memoryBudgetManager: getSharedMemoryBudgetManager(),
        retainActivePcmMirror:
          params.file.size <= AVAPARDAZ_AUDIO_CACHE_SPLIT.mainThreadBytes,
      });

      const primaryAsset = Object.values(imported.assets)[0];
      const primaryPcm = primaryAsset ? imported.pcmSources[primaryAsset.id] : undefined;
      const durationSec = primaryPcm
        ? primaryPcm.length / Math.max(1, imported.sampleRate)
        : flicksToSeconds(computeTimelineDurationFlicks(imported.tracks));
      const previewPeaks = primaryPcm ? extractDownsampledWaveformPeaks(primaryPcm, 48) : null;

      const created = await projectLibraryStore.createProjectFromImportedAudio({
        name: params.name,
        file: params.file,
        detectedContainer: params.detectedContainer,
        durationSec,
        sampleRate: imported.sampleRate,
        tracks: imported.tracks,
        tokens: imported.tokens,
        recommendations: imported.recommendations,
        waveformPreviewPeaks: previewPeaks,
      });

      transportRef.current?.stop();
      setIsPlaying(false);
      projectResourceLeaseRef.current.replaceWith(imported.runtimeResourceLease ?? null);
      historyRef.current = new TimelineHistoryManager();

      setProject({ ...imported, projectName: created.name });
      pendingRestoreHamtaMetadataRef.current = null;
      advanceProjectSession();
      interactionModeControllerRef.current.reset({ projectId: created.id });
      setWordDeletionMode('NAVIGATION');
      setWordDeletionDecisions([]);
      setEdlSoftDeleteOrigins({});
      setWordDeletionSnapshotId(null);
      setWordDeletionSnapshotDigest(null);
      setWordDeletionSnapshot(null);
      // Project creation commits revision 1 and writes its PROJECT_CREATE journal entry.
      // Keep both live revision cursors aligned before the first autosave/edit/checkpoint.
      activeEditRevisionRef.current = 1;
      projectRevisionRef.current = 1;
      setTracks(cloneTracks(imported.tracks));
      let nextTokens = cloneTokens(imported.tokens);

      const initialScript = params.initialTranscriptText?.trim();
      const primaryTrack = imported.tracks[0];
      if (initialScript && primaryTrack && primaryAsset && primaryPcm && workflowRef.current) {
        try {
          let ctcEv: CtcLogProbEvidence | undefined = externalCtcJsonRef.current ?? undefined;
          if (!ctcEv && hamtaCtcSessionRef.current) {
            ctcEv = await hamtaCtcSessionRef.current.extractCtcEvidence({
              audioSamples: primaryPcm,
              sampleRateHz: imported.sampleRate,
            });
          }
          const outcome = await workflowRef.current.alignTrackWithHamta({
            trackId: primaryTrack.id,
            speakerName: primaryTrack.speakerLabel,
            request: {
              audioId: primaryAsset.id,
              audioSamples: primaryPcm,
              sampleRateHz: imported.sampleRate,
              originalSampleRateHz: primaryAsset.nativeSampleRate,
              transcriptText: initialScript,
              transcriptRevisionId: `handoff_${Date.now()}`,
              transcriptLayer: 'INDEPENDENT_SCRIPT',
              transcriptOrigin: 'INDEPENDENT_SCRIPT',
              ctcEvidence: ctcEv,
            },
          });
          if (outcome.ok && outcome.tokens.length > 0) {
            nextTokens = outcome.tokens;
            syncWorkflowTranscript(nextTokens, 'ورود نمونه از آزمایشگاه HAMTA و هم‌ترازی اولیه', {
              establishRawIfEmpty: true,
            });
            await projectLibraryStore.saveProjectEdits(created.id, {
              name: created.name,
              tracks: imported.tracks,
              tokens: nextTokens,
              recommendations: imported.recommendations,
              durationSec,
              projectPreferences: {
                hamtaMetadata: {
                  lastBackendMode: outcome.result?.backendMode,
                  lastEffectiveGranularity: outcome.result?.effectiveGranularity,
                  lastTimingClass: outcome.result?.timingClass,
                  modelId: outcome.result?.modelId,
                  modelRevision: outcome.result?.modelRevision,
                  pendingRealignmentTokenIds: [],
                  updatedAtMs: Date.now(),
                },
              },
              expectedRevision: 1,
            });
            activeEditRevisionRef.current = 2;
          }
        } catch {
          // Keep audio project open safely even if alignment fails
        }
      }

      setTokens(nextTokens);
      setRecommendations(cloneRecommendations(imported.recommendations));
      setSelectedRecId(imported.recommendations[0]?.id ?? null);
      setSelection(null);
      setPlayheadSec(0);
      setLoopSelection(globalSettings.playback.loopEnabledByDefault);
      if (globalSettings.workspace.resetZoomOnProjectOpen) {
        setZoom(1);
      } else {
        setZoom(1);
      }
      setCustomMarkers([]);
      setActivePersistedProjectId(created.id);
      setProjectSaveStatus('saved');
      setNewProjectModalOpen(false);
      setAppView('studio');
      setActiveTab('studio');
      navigateRoute({ appView: 'studio', projectId: created.id, activeTab: 'studio' });
      setStatusNotice(`پروژه «${created.name}» ایجاد و ذخیره شد.`);
      void refreshProjectsHub();
    },
    [
      globalSettings.playback.loopEnabledByDefault,
      globalSettings.workspace.resetZoomOnProjectOpen,
      navigateRoute,
      refreshProjectsHub,
    ],
  );

  const handleRenameHubProject = useCallback(
    async (projectId: string, nextName: string) => {
      await projectLibraryStore.renameProject(projectId, nextName);
      if (activePersistedProjectId === projectId) {
        setProject((prev) => ({ ...prev, projectName: nextName }));
      }
      await refreshProjectsHub();
    },
    [activePersistedProjectId, refreshProjectsHub],
  );

  const handleDuplicateHubProject = useCallback(
    async (projectId: string) => {
      await projectLibraryStore.duplicateProject(projectId);
      await refreshProjectsHub();
    },
    [refreshProjectsHub],
  );

  const handleDeleteHubProject = useCallback(
    async (projectId: string) => {
      await projectLibraryStore.deleteProject(projectId);
      if (activePersistedProjectId === projectId) {
        setActivePersistedProjectId(null);
        setProjectSaveStatus('sample');
      }
      await refreshProjectsHub();
    },
    [activePersistedProjectId, refreshProjectsHub],
  );

  const handleReturnToProjectsHub = useCallback(async () => {
    projectOpenSequenceRef.current += 1;
    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);
    if (activePersistedProjectId && globalSettings.storage.autoSaveProjectEdits) {
      try {
        await projectLibraryStore.saveProjectEdits(activePersistedProjectId, {
          name: project.projectName,
          tracks,
          tokens,
          recommendations,
          durationSec: flicksToSeconds(computeTimelineDurationFlicks(tracks)),
          projectPreferences: {
            zoomLevel: zoom,
            selectedTrackId: tracks[0]?.id ?? null,
            markers: customMarkers.map((m) => ({
              id: m.id,
              label: m.label,
              timeSec: m.startSec,
              kind: 'general' as const,
              createdAtMs: Date.now(),
            })),
            hamtaMetadata: {
              lastBackendMode: workflowState.hamtaState.backendMode ?? undefined,
              lastEffectiveGranularity: workflowState.hamtaState.effectiveGranularity ?? undefined,
              lastTimingClass: workflowState.hamtaState.lastResult?.timingClass,
              modelId: workflowState.hamtaState.lastResult?.modelId,
              modelRevision: workflowState.hamtaState.lastResult?.modelRevision,
              pendingRealignmentTokenIds: [
                ...workflowState.hamtaState.pendingRealignmentTokenIds,
              ],
              updatedAtMs: workflowState.hamtaState.updatedAtMs ?? undefined,
            },
          },
          wordDeletionDecisions,
        });
      } catch {
        // Keep user navigable even if storage temporarily fails
      }
    }
    setAppView('projects');
    navigateRoute({ appView: 'projects' });
    void refreshProjectsHub();
  }, [
    activePersistedProjectId,
    customMarkers,
    globalSettings.storage.autoSaveProjectEdits,
    navigateRoute,
    project.projectName,
    recommendations,
    refreshProjectsHub,
    tokens,
    tracks,
    zoom,
  ]);

  const handleOpenSampleStudio = useCallback(() => {
    projectOpenSequenceRef.current += 1;
    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    // A sample session must be reconstructed from its canonical fixture, never
    // inherited from the previously opened persisted project in React state.
    const sampleProject = buildDefaultPersianPodcastProject();
    projectResourceLeaseRef.current.replaceWith(sampleProject.runtimeResourceLease ?? null);
    historyRef.current = new TimelineHistoryManager();
    pendingRestoreHamtaMetadataRef.current = null;
    advanceProjectSession();
    projectRevisionRef.current = 1;
    setProject(sampleProject);
    setTracks(cloneTracks(sampleProject.tracks));
    setWordDeletionMode(
      interactionModeControllerRef.current.reset({
        projectId: `avapardaz-${Object.keys(sampleProject.assets)[0]?.replace(/[^A-Za-z0-9_-]/g, '_') ?? 'demo-ep42'}`,
      }).toMode,
    );
    setTokens(cloneTokens(sampleProject.tokens));
    setRecommendations(cloneRecommendations(sampleProject.recommendations));
    setSelectedRecId(sampleProject.recommendations[0]?.id ?? null);
    setActivePersistedProjectId(null);
    activeEditRevisionRef.current = 0;
    setWordDeletionDecisions([]);
    setEdlSoftDeleteOrigins({});
    setWordDeletionSnapshotId(null);
    setWordDeletionSnapshotDigest(null);
    setWordDeletionSnapshot(null);
    setSelection(null);
    setPlayheadSec(0);
    setCustomMarkers([]);
    setProjectSaveStatus('sample');
    setLoopSelection(globalSettings.playback.loopEnabledByDefault);
    setZoom(1);
    setAppView('studio');
    setActiveTab('studio');
    navigateRoute({ appView: 'studio', projectId: null, activeTab: 'studio' });
  }, [globalSettings.playback.loopEnabledByDefault, navigateRoute]);

  // Debounced autosave to IndexedDB for persisted projects
  const autosaveTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!autosaveCoordinatorRef.current) {
      autosaveCoordinatorRef.current = new AutosaveCoordinator<{
        readonly name: string;
        readonly tracks: Track[];
        readonly tokens: PersianWordToken[];
        readonly recommendations: SmartRecommendation[];
        readonly projectPreferences: Record<string, unknown>;
      }>(
        async (mutation) =>
          projectLibraryStore
            .saveProjectEdits(mutation.projectId, {
              name: mutation.value.name,
              tracks: mutation.value.tracks,
              tokens: mutation.value.tokens,
              recommendations: mutation.value.recommendations,
              durationSec: flicksToSeconds(
                computeTimelineDurationFlicks(mutation.value.tracks),
              ),
              projectPreferences: mutation.value.projectPreferences as never,
              expectedRevision: mutation.expectedRevision,
            })
            .then((saved) => saved !== null),
        (state) => {
          if (state === 'SAVING') setProjectSaveStatus('saving');
          else if (state === 'SAVED') setProjectSaveStatus('saved');
          else if (state === 'CLEAN') setProjectSaveStatus('saved');
          else setProjectSaveStatus('error');
        },
        { debounceMs: 650, maxDelayMs: 5000, maxRetries: 2 },
      );
    }
  }, []);

  useEffect(() => {
    if (
      !activePersistedProjectId ||
      appView !== 'studio' ||
      !globalSettings.storage.autoSaveProjectEdits
    ) {
      if (
        activePersistedProjectId &&
        appView === 'studio' &&
        !globalSettings.storage.autoSaveProjectEdits
      ) {
        setProjectSaveStatus('unsaved');
      }
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      return;
    }
    setProjectSaveStatus('saving');
    try {
      autosaveCoordinatorRef.current?.schedule({
      projectId: activePersistedProjectId,
      expectedRevision: activeEditRevisionRef.current,
      changeId: `${activePersistedProjectId}:${activeEditRevisionRef.current}:${Date.now()}`,
      value: {
        name: project.projectName,
        tracks,
        tokens,
        recommendations,
        projectPreferences: {
          zoomLevel: zoom,
          selectedTrackId: tracks[0]?.id ?? null,
          markers: customMarkers.map((m) => ({
            id: m.id,
            label: m.label,
            timeSec: m.startSec,
            kind: 'general' as const,
            createdAtMs: Date.now(),
          })),
          hamtaMetadata: {
            lastBackendMode: workflowState.hamtaState.backendMode ?? undefined,
            lastEffectiveGranularity: workflowState.hamtaState.effectiveGranularity ?? undefined,
            lastTimingClass: workflowState.hamtaState.lastResult?.timingClass,
            modelId: workflowState.hamtaState.lastResult?.modelId,
            modelRevision: workflowState.hamtaState.lastResult?.modelRevision,
            pendingRealignmentTokenIds: [
              ...workflowState.hamtaState.pendingRealignmentTokenIds,
            ],
            updatedAtMs: workflowState.hamtaState.updatedAtMs,
          },
        },
      },
      });
    } catch {
      setProjectSaveStatus('error');
    }

    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
    };
  }, [
    activePersistedProjectId,
    appView,
    globalSettings.storage.autoSaveProjectEdits,
    project.projectName,
    tracks,
    tokens,
    recommendations,
    customMarkers,
    zoom,
    wordDeletionDecisions,
  ]);

  const syncWorkflowTranscript = (
    nextTokens: readonly PersianWordToken[],
    changeSummary: string,
    options?: { establishRawIfEmpty?: boolean; targetTracks?: readonly Track[] },
  ) => {
    const ctrl = workflowRef.current;
    if (!ctrl) return;
    const speakerByTrackId = Object.fromEntries(
      (options?.targetTracks ?? tracks).map((tr) => [tr.id, tr.name]),
    );
    ctrl.syncTranscriptFromSegments({
      segments: buildTranscriptSegmentsFromTokens(nextTokens, speakerByTrackId),
      changeSummary,
      establishRawIfEmpty: options?.establishRawIfEmpty,
    });
  };

  const totalDurationFlicks = useMemo(() => computeTimelineDurationFlicks(tracks), [tracks]);
  const totalDurationSec = flicksToSeconds(totalDurationFlicks);

  /** Ephemeral EDL for transport only: ACTIVE soft-deletes → in-place silence. Persisted tracks unchanged. */
  const softDeletePlaybackTracks = useMemo(
    () =>
      buildSoftDeletePlaybackTracks({
        tracks,
        decisions: wordDeletionDecisions,
        tokens,
      }),
    [tracks, wordDeletionDecisions, tokens],
  );

  const handleStopAndReset = () => {
    playbackGenerationRef.current++;
    transportRef.current?.stop();
    activePlaybackScopeRef.current = 'timeline';
    setIsPlaying(false);
    setPreviewingId(null);
    setMeterDb({ peakDb: -60, rmsDb: -60 });
    setPlayheadSec(selection ? selection.startSec : 0);
  };

  const resyncActivePlayback = (overrides?: {
    tracks?: Track[];
    tokens?: PersianWordToken[];
    wordDeletionDecisions?: readonly WordDeletionDecision[];
    dspParams?: EphemeralDspParams;
    dspBypassFlags?: DspBypassFlags;
    startSec?: number;
    playbackRate?: number;
    loop?: boolean;
  }) => {
    if (!isPlaying || !transportRef.current) return;
    const playbackGeneration = playbackGenerationRef.current;
    const playbackSessionNonce = projectSessionNonce;
    const baseTracks = overrides?.tracks ?? tracks;
    const activeDecisions = overrides?.wordDeletionDecisions ?? wordDeletionDecisions;
    const activeTracks = buildSoftDeletePlaybackTracks({
      tracks: baseTracks,
      decisions: activeDecisions,
      tokens: overrides?.tokens ?? tokens,
    });
    const activeDurationSec = flicksToSeconds(computeTimelineDurationFlicks(activeTracks));
    const activeLoop = overrides?.loop ?? loopSelection;
    const inSelectionScope =
      activePlaybackScopeRef.current === 'selection' &&
      selection !== null &&
      selection.endSec - selection.startSec >= 0.05;

    let startSec: number;
    let endSec: number;
    let shouldLoop: boolean;

    if (inSelectionScope && selection) {
      endSec = Math.min(activeDurationSec, selection.endSec);
      const requestedStart = overrides?.startSec ?? playheadSec;
      startSec =
        requestedStart >= endSec - 0.01 || requestedStart < selection.startSec
          ? selection.startSec
          : requestedStart;
      shouldLoop = activeLoop;
    } else {
      endSec = activeDurationSec;
      const requestedStart = overrides?.startSec ?? playheadSec;
      startSec = Math.max(0, Math.min(activeDurationSec, requestedStart));
      shouldLoop = activeLoop && !selection;
    }

    const streamReadAssetRange = (assetId: string, startSample: number, length: number) => {
      const asset = project.assets[assetId];
      const fallback = project.pcmSources[assetId];
      const blockSize =
        asset?.blockSizeSamples ?? Math.max(1, (asset?.nativeSampleRate ?? project.sampleRate) * 4);
      if (brokerRef.current && !brokerRef.current.isDisposed()) {
        return brokerRef.current.streamReadRange(
          assetId,
          startSample,
          length,
          blockSize,
          fallback,
          'playback-feeder',
        );
      }
      if (fallback) {
        const s = Math.max(0, Math.min(fallback.length, Math.trunc(startSample)));
        const e = Math.max(s, Math.min(fallback.length, s + Math.trunc(length)));
        return Promise.resolve(fallback.slice(s, e));
      }
      return Promise.resolve(new Float32Array(0));
    };

    transportRef.current.playTimelineWindowed({
      tracks: activeTracks,
      assets: project.assets,
      pcmSources: project.pcmSources,
      readAssetRange: streamReadAssetRange,
      sampleRate: project.sampleRate,
      startTimelineSec: startSec,
      totalDurationSec: activeDurationSec,
      endTimelineSec: endSec,
      loop: shouldLoop,
      playbackRate: overrides?.playbackRate ?? playbackRate,
      dspParams: overrides?.dspParams ?? ephemeralDsp,
      dspBypassFlags: overrides?.dspBypassFlags ?? dspBypassFlags,
      onTick: (tSec) => {
        if (
          playbackGenerationRef.current === playbackGeneration &&
          projectSessionNonce === playbackSessionNonce
        ) {
          setPlayheadSec(Math.min(activeDurationSec, tSec));
        }
      },
      onMeter: (peakDb, rmsDb) => setMeterDb({ peakDb, rmsDb }),
      onEnded: () => {
        setIsPlaying(false);
        setMeterDb({ peakDb: -60, rmsDb: -60 });
      },
    });
  };

  const handleTogglePlay = () => {
    if (!transportRef.current) return;
    if (transportRef.current.getIsPlaying()) {
      playbackGenerationRef.current++;
      transportRef.current.stop();
      setIsPlaying(false);
      setPreviewingId(null);
      setMeterDb({ peakDb: -60, rmsDb: -60 });
      return;
    }

    activePlaybackScopeRef.current = 'timeline';
    playbackGenerationRef.current++;
    const playbackGeneration = playbackGenerationRef.current;
    const playbackSessionNonce = projectSessionNonce;
    const startSec = playheadSec >= totalDurationSec - 0.05 ? 0 : playheadSec;
    setIsPlaying(true);
    setPreviewingId(null);
    transportRef.current.playTimelineWindowed({
      tracks: softDeletePlaybackTracks,
      assets: project.assets,
      pcmSources: project.pcmSources,
      readAssetRange: (assetId, startSample, length) => {
        const asset = project.assets[assetId];
        const fallback = project.pcmSources[assetId];
        const blockSize =
          asset?.blockSizeSamples ?? Math.max(1, (asset?.nativeSampleRate ?? project.sampleRate) * 4);
        if (brokerRef.current && !brokerRef.current.isDisposed()) {
          return brokerRef.current.streamReadRange(
            assetId,
            startSample,
            length,
            blockSize,
            fallback,
            'playback-feeder',
          );
        }
        return Promise.resolve(fallback ? fallback.slice(startSample, startSample + length) : new Float32Array(0));
      },
      sampleRate: project.sampleRate,
      startTimelineSec: startSec,
      totalDurationSec,
      endTimelineSec: totalDurationSec,
      loop: loopSelection && !selection,
      playbackRate,
      dspParams: ephemeralDsp,
      dspBypassFlags,
      onTick: (tSec) => {
        if (
          playbackGenerationRef.current === playbackGeneration &&
          projectSessionNonce === playbackSessionNonce
        ) {
          setPlayheadSec(Math.min(totalDurationSec, tSec));
        }
      },
      onMeter: (peakDb, rmsDb) => setMeterDb({ peakDb, rmsDb }),
      onEnded: () => {
        setIsPlaying(false);
        setMeterDb({ peakDb: -60, rmsDb: -60 });
      },
    });
  };

  const handlePlaySelectionRange = (
    targetSel?: WaveformSelectionState | null,
    options?: { isPreview?: boolean },
  ) => {
    const activeSel = targetSel ?? selection;
    if (!transportRef.current || !activeSel || activeSel.endSec - activeSel.startSec < 0.05) {
      return;
    }
    const continuePastPreviewEnd =
      Boolean(options?.isPreview) && !globalSettings.playback.stopAtPreviewEnd;
    activePlaybackScopeRef.current = continuePastPreviewEnd ? 'timeline' : 'selection';
    playbackGenerationRef.current++;
    const playbackGeneration = playbackGenerationRef.current;
    const playbackSessionNonce = projectSessionNonce;
    setPlayheadSec(activeSel.startSec);
    setIsPlaying(true);
    if (!options?.isPreview) {
      setPreviewingId(null);
    }
    transportRef.current.playTimelineWindowed({
      tracks: softDeletePlaybackTracks,
      assets: project.assets,
      pcmSources: project.pcmSources,
      readAssetRange: (assetId, startSample, length) => {
        const asset = project.assets[assetId];
        const fallback = project.pcmSources[assetId];
        const blockSize =
          asset?.blockSizeSamples ?? Math.max(1, (asset?.nativeSampleRate ?? project.sampleRate) * 4);
        if (brokerRef.current && !brokerRef.current.isDisposed()) {
          return brokerRef.current.streamReadRange(
            assetId,
            startSample,
            length,
            blockSize,
            fallback,
            'playback-feeder',
          );
        }
        return Promise.resolve(fallback ? fallback.slice(startSample, startSample + length) : new Float32Array(0));
      },
      sampleRate: project.sampleRate,
      startTimelineSec: activeSel.startSec,
      totalDurationSec,
      endTimelineSec: continuePastPreviewEnd ? totalDurationSec : activeSel.endSec,
      loop: continuePastPreviewEnd ? false : loopSelection,
      playbackRate,
      dspParams: ephemeralDsp,
      dspBypassFlags,
      onTick: (tSec) => {
        if (
          playbackGenerationRef.current === playbackGeneration &&
          projectSessionNonce === playbackSessionNonce
        ) {
          setPlayheadSec(Math.min(totalDurationSec, tSec));
        }
      },
      onMeter: (peakDb, rmsDb) => setMeterDb({ peakDb, rmsDb }),
      onEnded: () => {
        setIsPlaying(false);
        setPreviewingId(null);
        setMeterDb({ peakDb: -60, rmsDb: -60 });
      },
    });
  };

  const handleSeekSec = (sec: number) => {
    playbackGenerationRef.current++;
    const clamped = Math.max(0, Math.min(totalDurationSec, sec));
    setPlayheadSec(clamped);
    if (isPlaying && transportRef.current) {
      if (
        activePlaybackScopeRef.current === 'selection' &&
        selection &&
        (clamped < selection.startSec || clamped >= selection.endSec - 0.01)
      ) {
        activePlaybackScopeRef.current = 'timeline';
      }
      resyncActivePlayback({ startSec: clamped });
    }
  };

  const getTrackPrimaryAssetId = (
    track: Track | undefined,
    fallbackRecord?: Record<string, unknown>,
  ): string | undefined => {
    const speechAsset = track?.clips.find((c) => c.kind === 'speech')?.assetId;
    if (speechAsset) return speechAsset;
    if (track?.clips[0]?.assetId) return track.clips[0].assetId;
    return fallbackRecord ? Object.keys(fallbackRecord)[0] : undefined;
  };

  const clampSelectionRange = (
    sel: WaveformSelectionState | null,
    maxDurationSec: number = totalDurationSec,
  ): WaveformSelectionState | null => {
    if (!sel) return null;
    const maxSec = Math.max(0.05, maxDurationSec);
    const startSec = Number(Math.max(0, Math.min(maxSec, sel.startSec)).toFixed(3));
    const endSec = Number(Math.max(startSec, Math.min(maxSec, sel.endSec)).toFixed(3));
    if (endSec - startSec < 0.01) return null;
    return { ...sel, startSec, endSec };
  };

  const clampPlaybackAndSelectionToTracks = (nextTracks: Track[]) => {
    playbackGenerationRef.current++;
    const nextDurationSec = flicksToSeconds(computeTimelineDurationFlicks(nextTracks));
    setPlayheadSec((prev) => (prev > nextDurationSec ? Math.max(0, nextDurationSec) : prev));
    setSelection((prev) => clampSelectionRange(prev, nextDurationSec));
  };

  const handleSetInAtPlayhead = () => {
    const maxSec = Math.max(0.1, totalDurationSec);
    const startSec = Number(Math.max(0, Math.min(maxSec - 0.05, playheadSec)).toFixed(2));
    const endSec =
      selection && selection.endSec > startSec + 0.05
        ? Math.min(maxSec, selection.endSec)
        : Number(Math.min(maxSec, startSec + 1.0).toFixed(2));
    setSelection(
      clampSelectionRange({
        startSec,
        endSec,
        trackId: selection?.trackId ?? tracks[0]?.id ?? 'track-host',
        scope: selection?.scope ?? 'all',
      }),
    );
  };

  const handleSetOutAtPlayhead = () => {
    const maxSec = Math.max(0.1, totalDurationSec);
    const endSec = Number(Math.min(maxSec, Math.max(0.05, playheadSec)).toFixed(2));
    const startSec =
      selection && selection.startSec < endSec - 0.05
        ? Math.max(0, selection.startSec)
        : Number(Math.max(0, endSec - 1.0).toFixed(2));
    setSelection(
      clampSelectionRange({
        startSec,
        endSec,
        trackId: selection?.trackId ?? tracks[0]?.id ?? 'track-host',
        scope: selection?.scope ?? 'all',
      }),
    );
  };

  const handlePreviewRecommendation = (rec: SmartRecommendation, mode: 'before' | 'after') => {
    if (!transportRef.current) return;
    transportRef.current.stop();
    setIsPlaying(false);

    const liveSafety = determineSyncSafeEditMode(
      tracks,
      rec.trackId,
      rec.boundary.snappedRange,
      tokens,
      project.pcmSources,
      project.sampleRate,
    );
    const effectiveMode: RecommendationActionMode =
      rec.recommendedMode === 'in-place-room-tone-suppression' ||
      liveSafety.mode === 'in-place-room-tone-suppression'
        ? 'in-place-room-tone-suppression'
        : 'sync-locked-ripple-cut';

    const previewTracksAfter = applySyncSafeCut(
      tracks,
      rec.trackId,
      rec.boundary.snappedRange,
      effectiveMode,
    );

    const buf = buildSplicePreviewBuffer({
      tracksBeforeEdit: tracks,
      tracksAfterEdit: previewTracksAfter,
      assets: project.assets,
      pcmSources: project.pcmSources,
      sampleRate: project.sampleRate,
      cutRange: rec.boundary.snappedRange,
      dspParams: ephemeralDsp,
      dspBypassFlags,
      mode,
    });

    const previewKey = `${rec.id}-${mode}`;
    setPreviewingId(previewKey);
    const startSec = Math.max(0, flicksToSeconds(rec.boundary.snappedRange.startFlicks) - 1.1);
    transportRef.current.playBuffer(
      buf,
      project.sampleRate,
      startSec,
      (tSec) => setPlayheadSec(Math.min(totalDurationSec, tSec)),
      () => setPreviewingId(null),
    );
  };

  /**
   * Unified non-destructive cut executor that updates tracks, shifts/updates word tokens,
   * updates recommendations, and records an atomic Undo/Redo transaction.
   */
  const isReadOnlyLocked = projectLockState !== 'LOCKED';

  const executeSynchronizedCut = (params: {
    targetTrackId: string;
    cutRange: FlickRange;
    mode: RecommendationActionMode;
    descriptionFa: string;
    affectedRecommendationId?: string;
    scope?: 'track' | 'all';
  }): boolean => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return false;
    }
    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    let nextTracks: Track[];
    let nextTokens: PersianWordToken[];
    let nextRecs: SmartRecommendation[];

    if (params.mode === 'in-place-room-tone-suppression' && params.scope === 'all') {
      const targetTrack = tracks.find((t) => t.id === params.targetTrackId);
      const targetSyncGroup = targetTrack?.syncGroupId;
      const affectedTracks = tracks.filter(
        (t) =>
          !t.muted &&
          (targetSyncGroup ? t.syncGroupId === targetSyncGroup : true),
      );
      const trackIdsToSuppress =
        affectedTracks.length > 0 ? affectedTracks.map((t) => t.id) : [params.targetTrackId];

      nextTracks = cloneTracks(tracks);
      nextTokens = cloneTokens(tokens);
      nextRecs = cloneRecommendations(recommendations);

      for (const tid of trackIdsToSuppress) {
        const prevTracksSnapshot = nextTracks;
        nextTracks = applySyncSafeCut(
          prevTracksSnapshot,
          tid,
          params.cutRange,
          'in-place-room-tone-suppression',
        );
        nextTokens = projectTokensAfterCut(
          nextTokens,
          prevTracksSnapshot,
          tid,
          params.cutRange,
          'in-place-room-tone-suppression',
        );
        nextRecs = projectRecommendationsAfterCut(
          nextRecs,
          prevTracksSnapshot,
          tid,
          params.cutRange,
          'in-place-room-tone-suppression',
          tid === params.targetTrackId ? params.affectedRecommendationId : undefined,
        );
      }
    } else {
      nextTracks = applySyncSafeCut(
        tracks,
        params.targetTrackId,
        params.cutRange,
        params.mode,
        params.scope,
      );
      nextTokens = projectTokensAfterCut(
        tokens,
        tracks,
        params.targetTrackId,
        params.cutRange,
        params.mode,
        params.scope,
      );
      nextRecs = projectRecommendationsAfterCut(
        recommendations,
        tracks,
        params.targetTrackId,
        params.cutRange,
        params.mode,
        params.affectedRecommendationId,
      );
    }

    const beforeSoftDeleteDecisions = cloneWordDeletionDecisions(wordDeletionDecisions);
    const remigrated = remigrateSoftDeleteDecisionsAfterCut({
      decisions: beforeSoftDeleteDecisions,
      afterTokens: nextTokens,
    });
    const afterSoftDeleteDecisions = remigrated.changed
      ? remigrated.decisions
      : beforeSoftDeleteDecisions;
    let afterSoftDeleteSnapshotDigest = wordDeletionSnapshotDigest ?? undefined;
    if (remigrated.changed) {
      wordDeletionServiceRef.current?.replaceDecisions(afterSoftDeleteDecisions);
      try {
        const snapshot = wordDeletionServiceRef.current?.createSnapshot(nextTokens);
        if (snapshot) {
          setWordDeletionSnapshot(snapshot);
          setWordDeletionSnapshotId(snapshot.snapshotId);
          setWordDeletionSnapshotDigest(snapshot.integrityDigest);
          afterSoftDeleteSnapshotDigest = snapshot.integrityDigest;
        }
      } catch {
        // Projection may still fail if service binding is stale; decisions are remigrated either way.
      }
      setWordDeletionDecisions([...afterSoftDeleteDecisions]);
    }

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type:
        params.mode === 'sync-locked-ripple-cut'
          ? 'sync-locked-ripple-cut'
          : 'in-place-room-tone-suppression',
      description: params.descriptionFa,
      beforeTracks: tracks,
      afterTracks: nextTracks,
      beforeTokens: tokens,
      afterTokens: nextTokens,
      beforeRecommendations: recommendations,
      afterRecommendations: nextRecs,
      affectedRecommendationId: params.affectedRecommendationId,
      beforeWordDeletionDecisions: beforeSoftDeleteDecisions,
      afterWordDeletionDecisions: [...afterSoftDeleteDecisions],
      beforeWordDeletionSnapshotDigest: wordDeletionSnapshotDigest ?? undefined,
      afterWordDeletionSnapshotDigest: afterSoftDeleteSnapshotDigest,
    });

    setTracks(nextTracks);
    setTokens(nextTokens);
    if (params.mode === 'sync-locked-ripple-cut') {
      const cutStartSec = flicksToSeconds(params.cutRange.startFlicks);
      const cutEndSec = flicksToSeconds(params.cutRange.endFlicks);
      const removedDurationSec = Math.max(0, cutEndSec - cutStartSec);
      setCustomMarkers((previous) =>
        previous
          .filter((marker) => marker.startSec < cutStartSec || marker.startSec >= cutEndSec)
          .map((marker) =>
            marker.startSec >= cutEndSec
              ? { ...marker, startSec: Math.max(0, Number((marker.startSec - removedDurationSec).toFixed(3))) }
              : marker,
          ),
      );
    }
    syncWorkflowTranscript(nextTokens, params.descriptionFa, { targetTracks: nextTracks });
    setRecommendations(nextRecs);
    persistDirtyCheckpointForCurrentState(nextTracks);
    clampPlaybackAndSelectionToTracks(nextTracks);
    if (remigrated.changed) {
      resyncActivePlayback({
        tracks: nextTracks,
        tokens: nextTokens,
        wordDeletionDecisions: afterSoftDeleteDecisions,
      });
    }
    setHistoryTick((v) => v + 1);
    return true;
  };

  const handleAcceptRecommendation = (rec: SmartRecommendation) => {
    // Re-evaluate sync safety against live tracks, tokens, and peer PCM energy so stale recommendations cannot break sync
    const liveSafety = determineSyncSafeEditMode(
      tracks,
      rec.trackId,
      rec.boundary.snappedRange,
      tokens,
      project.pcmSources,
      project.sampleRate,
    );
    const effectiveMode: RecommendationActionMode =
      rec.recommendedMode === 'in-place-room-tone-suppression' ||
      liveSafety.mode === 'in-place-room-tone-suppression'
        ? 'in-place-room-tone-suppression'
        : 'sync-locked-ripple-cut';

    const applied = executeSynchronizedCut({
      targetTrackId: rec.trackId,
      cutRange: rec.boundary.snappedRange,
      mode: effectiveMode,
      descriptionFa: `${
        effectiveMode === 'sync-locked-ripple-cut' ? 'برش هم‌زمان' : 'جایگزینی Room Tone'
      }: ${rec.relatedText}`,
      affectedRecommendationId: rec.id,
    });
    if (!applied) return;
    setStatusNotice(`تغییر «${rec.relatedText}» به‌صورت غیرمخرب و همگام با متن اعمال شد.`);
  };

  const handleDeleteWord = async (tokenId: string): Promise<boolean> => {
    const permission = interactionModeControllerRef.current.canPerform('WORD_DELETE', {
      projectAvailable: Boolean(activeProjectId),
      transcriptAvailable: tokens.length > 0,
      operationInProgress: false,
      hasUndo: historyRef.current.canUndo(),
      hasRedo: historyRef.current.canRedo(),
    });
    if (!permission.allowed) {
      setStatusNotice(`حذف واژه مجاز نیست: ${permission.reason}`);
      return false;
    }
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return false;
    }
    const service = wordDeletionServiceRef.current;
    if (!service) {
      setStatusNotice('تصمیم حذف واژه در این پروژه هنوز آماده نشده است.');
      return false;
    }
    const token = tokens.find((candidate) => candidate.id === tokenId);
    if (!token) {
      setStatusNotice('حذف واژه انجام نشد: شناسه واژه نامعتبر است.');
      return false;
    }
    const primaryAsset = Object.values(project.assets)[0];
    if (!primaryAsset) {
      setStatusNotice('حذف واژه انجام نشد: فایل منبع یافت نشد.');
      return false;
    }
    // Soft-delete only: mark transcript word deleted without mutating clip EDL / PCM.
    // Audio removal remains explicit via Ripple Cut / Room Tone.
    const beforeSnapshot = service.createSnapshot(tokens);
    const result = service.deleteTokens({
      tokens,
      tokenIds: [tokenId],
      expectedRevision: service.getRevision(),
    });
    if (!result.ok) {
      setStatusNotice(`حذف واژه انجام نشد: ${result.error.code}`);
      return false;
    }
    const nextDecisions = service.getDecisions();
    const durable = await commitWordDeletionDurably({
      operationType: 'WORD_DELETE',
      tokenIds: [tokenId],
      decisionId: nextDecisions.find(
        (decision) => decision.originalTokenId === tokenId && decision.state === 'ACTIVE',
      )?.decisionId ?? null,
      snapshotId: result.snapshot.snapshotId,
      snapshotDigest: result.snapshot.integrityDigest,
      sourceAssetId: primaryAsset.id,
      sourceAudioHash: primaryAsset.contentHash,
      tracks,
      nextTokens: tokens,
      nextRecommendations: recommendations,
      wordDeletionDecisions: nextDecisions,
    });
    if (!durable.ok) {
      service.replaceDecisions(wordDeletionDecisions);
      setStatusNotice(`حذف واژه پایدار نشد: ${durable.code}`);
      return false;
    }
    setWordDeletionDecisions(nextDecisions);
    setWordDeletionSnapshotDigest(result.snapshot.integrityDigest);
    setWordDeletionSnapshotId(result.snapshot.snapshotId);
    setWordDeletionSnapshot(result.snapshot);
    historyRef.current.commitTransaction({
      coalescingKey: `word-soft-delete:${tokenId}`,
      type: 'transcript-soft-delete',
      description: `علامت حذف واژه «${token.displayText}» (بدون تغییر صوت)`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: cloneTokens(tokens),
      afterTokens: cloneTokens(tokens),
      beforeRecommendations: cloneRecommendations(recommendations),
      afterRecommendations: cloneRecommendations(recommendations),
      beforeWordDeletionSnapshotDigest: beforeSnapshot.integrityDigest,
      afterWordDeletionSnapshotDigest: result.snapshot.integrityDigest,
      wordDeletionOperationId: result.snapshot.snapshotId,
    });
    persistDirtyCheckpointForCurrentState(tracks);
    setHistoryTick((value) => value + 1);
    resyncActivePlayback({ wordDeletionDecisions: nextDecisions });
    setStatusNotice(
      'واژه در رونویسی علامت حذف شد؛ منبع صوت بدون تغییر ماند و در پخش به‌صورت سکوت شنیده می‌شود. برای حذف از تایم‌لاین از برش Ripple یا Room Tone استفاده کنید.',
    );
    return true;
  };

  const handleRestoreWord = async (tokenId: string): Promise<boolean> => {
    const permission = interactionModeControllerRef.current.canPerform('WORD_RESTORE', {
      projectAvailable: Boolean(activeProjectId),
      transcriptAvailable: tokens.length > 0,
      operationInProgress: false,
      hasUndo: historyRef.current.canUndo(),
      hasRedo: historyRef.current.canRedo(),
      targetDeleted: wordDeletionDecisions.some(
        (decision) =>
          decision.originalTokenId === tokenId && decision.state === 'ACTIVE',
      ),
    });
    if (!permission.allowed) {
      setStatusNotice(`بازگردانی واژه مجاز نیست: ${permission.reason}`);
      return false;
    }
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return false;
    }
    const service = wordDeletionServiceRef.current;
    if (!service) return false;
    // Soft-restore only: flip deletion decision. Token identity/range and clip EDL stay put.
    if (!tokens.some((candidate) => candidate.id === tokenId)) {
      setStatusNotice('بازگردانی واژه انجام نشد: شناسه واژه در رونویسی موجود نیست.');
      return false;
    }
    const beforeSnapshot = service.createSnapshot(tokens);
    const result = service.restoreTokens({
      tokens,
      tokenIds: [tokenId],
      expectedRevision: service.getRevision(),
    });
    if (!result.ok) {
      setStatusNotice(`بازگرداندن واژه انجام نشد: ${result.error.code}`);
      return false;
    }
    const primaryAsset = Object.values(project.assets)[0];
    if (!primaryAsset) {
      setStatusNotice('بازگردانی واژه انجام نشد: فایل منبع یافت نشد.');
      return false;
    }
    const nextDecisions = service.getDecisions();
    const durable = await commitWordDeletionDurably({
      operationType: 'WORD_RESTORE',
      tokenIds: [tokenId],
      decisionId: nextDecisions.find(
        (decision) => decision.originalTokenId === tokenId,
      )?.decisionId ?? null,
      snapshotId: result.snapshot.snapshotId,
      snapshotDigest: result.snapshot.integrityDigest,
      sourceAssetId: primaryAsset.id,
      sourceAudioHash: primaryAsset.contentHash,
      tracks,
      nextTokens: tokens,
      nextRecommendations: recommendations,
      wordDeletionDecisions: nextDecisions,
    });
    if (!durable.ok) {
      service.replaceDecisions(wordDeletionDecisions);
      setStatusNotice(`بازگردانی واژه پایدار نشد: ${durable.code}`);
      return false;
    }
    setWordDeletionDecisions(nextDecisions);
    setWordDeletionSnapshotDigest(result.snapshot.integrityDigest);
    setWordDeletionSnapshotId(result.snapshot.snapshotId);
    setWordDeletionSnapshot(result.snapshot);
    const restoredLabel =
      tokens.find((token) => token.id === tokenId)?.displayText ?? tokenId;
    historyRef.current.commitTransaction({
      coalescingKey: `word-soft-restore:${tokenId}`,
      type: 'transcript-soft-delete',
      description: `بازگرداندن علامت حذف واژه «${restoredLabel}»`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: cloneTokens(tokens),
      afterTokens: cloneTokens(tokens),
      beforeRecommendations: cloneRecommendations(recommendations),
      afterRecommendations: cloneRecommendations(recommendations),
      beforeWordDeletionSnapshotDigest: beforeSnapshot.integrityDigest,
      afterWordDeletionSnapshotDigest: result.snapshot.integrityDigest,
      wordDeletionOperationId: result.snapshot.snapshotId,
    });
    persistDirtyCheckpointForCurrentState(tracks);
    setHistoryTick((value) => value + 1);
    resyncActivePlayback({ wordDeletionDecisions: nextDecisions });
    const { nextOrigins, proposalIdsToReopen } = takeOriginsOnRestore(edlSoftDeleteOrigins, [
      tokenId,
    ]);
    setEdlSoftDeleteOrigins(nextOrigins);
    reopenEdlProposalsAfterSoftRestore(proposalIdsToReopen);
    setStatusNotice('علامت حذف واژه برداشته شد؛ صوت بدون تغییر ماند.');
    return true;
  };

  const handleRestoreSelectedWords = async (tokenIds: readonly string[]): Promise<boolean> => {
    if (tokenIds.length === 0) return false;
    if (tokenIds.length === 1) {
      return handleRestoreWord(tokenIds[0]);
    }
    const permission = interactionModeControllerRef.current.canPerform('WORD_RESTORE', {
      projectAvailable: Boolean(activeProjectId),
      transcriptAvailable: tokens.length > 0,
      operationInProgress: false,
      hasUndo: historyRef.current.canUndo(),
      hasRedo: historyRef.current.canRedo(),
      targetDeleted: true,
    });
    if (!permission.allowed) {
      setStatusNotice(`بازگردانی دسته‌ای مجاز نیست: ${permission.reason}`);
      return false;
    }
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return false;
    }
    const service = wordDeletionServiceRef.current;
    if (!service) return false;
    const primaryAsset = Object.values(project.assets)[0];
    if (!primaryAsset) {
      setStatusNotice('بازگردانی دسته‌ای انجام نشد: فایل منبع یافت نشد.');
      return false;
    }
    const beforeSnapshot = service.createSnapshot(tokens);
    const result = service.restoreTokens({
      tokens,
      tokenIds,
      expectedRevision: service.getRevision(),
    });
    if (!result.ok) {
      setStatusNotice(`بازگردانی دسته‌ای انجام نشد: ${result.error.code}`);
      return false;
    }
    const nextDecisions = service.getDecisions();
    const durable = await commitWordDeletionDurably({
      operationType: 'WORD_RESTORE',
      tokenIds,
      decisionId: null,
      snapshotId: result.snapshot.snapshotId,
      snapshotDigest: result.snapshot.integrityDigest,
      sourceAssetId: primaryAsset.id,
      sourceAudioHash: primaryAsset.contentHash,
      tracks,
      nextTokens: tokens,
      nextRecommendations: recommendations,
      wordDeletionDecisions: nextDecisions,
    });
    if (!durable.ok) {
      service.replaceDecisions(wordDeletionDecisions);
      setStatusNotice(`بازگردانی دسته‌ای پایدار نشد: ${durable.code}`);
      return false;
    }
    setWordDeletionDecisions(nextDecisions);
    setWordDeletionSnapshotDigest(result.snapshot.integrityDigest);
    setWordDeletionSnapshotId(result.snapshot.snapshotId);
    setWordDeletionSnapshot(result.snapshot);
    historyRef.current.commitTransaction({
      coalescingKey: `word-soft-restore-batch:${tokenIds.join(',')}`,
      type: 'transcript-soft-delete',
      description: `بازگردانی ${tokenIds.length} واژه علامت‌حذف‌شده`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: cloneTokens(tokens),
      afterTokens: cloneTokens(tokens),
      beforeRecommendations: cloneRecommendations(recommendations),
      afterRecommendations: cloneRecommendations(recommendations),
      beforeWordDeletionSnapshotDigest: beforeSnapshot.integrityDigest,
      afterWordDeletionSnapshotDigest: result.snapshot.integrityDigest,
      wordDeletionOperationId: result.snapshot.snapshotId,
    });
    persistDirtyCheckpointForCurrentState(tracks);
    setHistoryTick((value) => value + 1);
    resyncActivePlayback({ wordDeletionDecisions: nextDecisions });
    const { nextOrigins, proposalIdsToReopen } = takeOriginsOnRestore(
      edlSoftDeleteOrigins,
      tokenIds,
    );
    setEdlSoftDeleteOrigins(nextOrigins);
    reopenEdlProposalsAfterSoftRestore(proposalIdsToReopen);
    setStatusNotice(`${tokenIds.length} واژه به جایگاه اصلی در رونویسی بازگردانده شدند.`);
    return true;
  };

  const reopenEdlProposalsAfterSoftRestore = (proposalIds: readonly string[]): void => {
    if (proposalIds.length === 0 || !workflowRef.current) return;
    for (const proposalId of proposalIds) {
      workflowRef.current.applyHumanDecision({
        action: 'REQUEST_REVIEW',
        proposalId,
        reason: 'Engine III restore reopened linked EDL proposal after soft-delete undo',
      });
    }
  };

  const handleConfirmApplyEdlTextDeletions = async (
    tokenIds: readonly string[],
    proposalIds: readonly string[],
  ): Promise<void> => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (tokenIds.length === 0) {
      setStatusNotice('هیچ واژه تأییدشده‌ای برای اعمال حذف متنی وجود ندارد.');
      return;
    }
    const ok = await handleDeleteSelectedWords(tokenIds);
    if (ok) {
      setEdlSoftDeleteOrigins((prev) =>
        recordEdlTextApplyOrigins(prev, { tokenIds, proposalIds }),
      );
      setStatusNotice(
        `حذف متنی ${tokenIds.length} واژه از ${proposalIds.length} پیشنهاد تأییدشده اعمال شد (بدون برش خودکار صوت).`,
      );
    }
  };

  const handleDeleteSelectedWords = async (tokenIds: readonly string[]): Promise<boolean> => {
    const permission = interactionModeControllerRef.current.canPerform('BATCH_DELETE', {
      projectAvailable: Boolean(activeProjectId),
      transcriptAvailable: tokens.length > 0,
      operationInProgress: isImportingAudioRef.current,
      hasUndo: historyRef.current.canUndo(),
      hasRedo: historyRef.current.canRedo(),
    });
    if (!permission.allowed) {
      setStatusNotice(`حذف دسته‌ای مجاز نیست: ${permission.reason}`);
      return false;
    }
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return false;
    }
    const service = wordDeletionServiceRef.current;
    if (!service || tokenIds.length === 0) return false;

    const primaryAsset = Object.values(project.assets)[0];
    if (!primaryAsset) {
      setStatusNotice('حذف دسته‌ای انجام نشد: فایل منبع یافت نشد.');
      return false;
    }

    // Soft-delete batch: decisions only — no clip EDL / token projection mutation.
    const beforeSnapshot = service.createSnapshot(tokens);
    const result = service.deleteTokens({
      tokens,
      tokenIds,
      expectedRevision: service.getRevision(),
    });
    if (!result.ok) {
      setStatusNotice(`حذف دسته‌ای انجام نشد: ${result.error.code}`);
      return false;
    }
    const nextDecisions = service.getDecisions();
    const durable = await commitWordDeletionDurably({
      operationType: 'BATCH_DELETE',
      tokenIds,
      decisionId: null,
      snapshotId: result.snapshot.snapshotId,
      snapshotDigest: result.snapshot.integrityDigest,
      sourceAssetId: primaryAsset.id,
      sourceAudioHash: primaryAsset.contentHash,
      tracks,
      nextTokens: tokens,
      nextRecommendations: recommendations,
      wordDeletionDecisions: nextDecisions,
    });
    if (!durable.ok) {
      service.replaceDecisions(wordDeletionDecisions);
      setStatusNotice(`حذف دسته‌ای پایدار نشد: ${durable.code}`);
      return false;
    }
    setWordDeletionDecisions(nextDecisions);
    setWordDeletionSnapshotDigest(result.snapshot.integrityDigest);
    setWordDeletionSnapshotId(result.snapshot.snapshotId);
    setWordDeletionSnapshot(result.snapshot);
    historyRef.current.commitTransaction({
      coalescingKey: `word-soft-delete-batch:${tokenIds.join(',')}`,
      type: 'transcript-soft-delete',
      description: `علامت حذف ${tokenIds.length} واژه (بدون تغییر صوت)`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: cloneTokens(tokens),
      afterTokens: cloneTokens(tokens),
      beforeRecommendations: cloneRecommendations(recommendations),
      afterRecommendations: cloneRecommendations(recommendations),
      beforeWordDeletionSnapshotDigest: beforeSnapshot.integrityDigest,
      afterWordDeletionSnapshotDigest: result.snapshot.integrityDigest,
      wordDeletionOperationId: result.snapshot.snapshotId,
    });
    persistDirtyCheckpointForCurrentState(tracks);
    setHistoryTick((value) => value + 1);
    resyncActivePlayback({ wordDeletionDecisions: nextDecisions });
    setStatusNotice(
      `${tokenIds.length} واژه در رونویسی علامت حذف شدند؛ صوت بدون تغییر ماند.`,
    );
    return true;
  };

  const handleCutSelectedWords = (
    selectedTokenIds: string[],
    explicitMode?: RecommendationActionMode,
  ): boolean => {
    const sampleRate = project.sampleRate;
    const totalSourceSamples = Math.max(
      1,
      Math.round((totalDurationSec || 1) * sampleRate),
    );
    const precisionCut = planPrecisionMultiWordCut({
      tokens,
      tokenIds: selectedTokenIds,
      sampleRate,
      totalSourceSamples,
    });
    if (precisionCut.status !== 'READY' || !precisionCut.refinedCutRange) {
      setStatusNotice(
        precisionCut.rejectionReason ??
          'برش متن‌محور رد شد: زمان‌بندی واژه‌ای برای برش امن کافی نیست.',
      );
      return false;
    }

    const decision = determineSyncSafeEditMode(
      tracks,
      precisionCut.trackId,
      precisionCut.refinedCutRange,
      tokens,
      project.pcmSources,
      project.sampleRate,
    );
    const modeToUse = explicitMode ?? decision.mode;

    const applied = executeSynchronizedCut({
      targetTrackId: precisionCut.trackId,
      cutRange: precisionCut.refinedCutRange,
      mode: modeToUse,
      descriptionFa: `${
        modeToUse === 'sync-locked-ripple-cut' ? 'برش متنی دقیق (Ripple)' : 'سکوت درجا دقیق (Room Tone)'
      }: «${precisionCut.combinedText}»`,
    });
    if (!applied) return false;

    setStatusNotice(
      `تدوین متن‌محور دقیق: «${precisionCut.combinedText}» با حالت ${
        modeToUse === 'sync-locked-ripple-cut'
          ? 'برش زمانی همگام (Ripple Cut)'
          : 'جایگزینی درجا با Room Tone'
      } اعمال شد.`,
    );
    return true;
  };

  const handleCutWaveformRange = (
    range: FlickRange,
    targetTrackId: string,
    mode: RecommendationActionMode,
    scope?: 'track' | 'all',
  ): boolean => {
    const startSec = flicksToSeconds(range.startFlicks).toFixed(2);
    const endSec = flicksToSeconds(range.endFlicks).toFixed(2);
    const applied = executeSynchronizedCut({
      targetTrackId,
      cutRange: range,
      mode,
      scope,
      descriptionFa: `${
        mode === 'sync-locked-ripple-cut' ? 'برش بازه موج صوت' : 'Room Tone بازه موج صوت'
      } [${startSec}s..${endSec}s]`,
    });
    if (!applied) return false;
    setStatusNotice(`بازه [${startSec}s تا ${endSec}s] با موفقیت تدوین و با واژگان همگام شد.`);
    return true;
  };

  const handleSplitAtPlayhead = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    const playheadFlicks = secondsToFlicks(playheadSec);
    const { tracks: nextTracks, splitCount } = splitTrackClipsAtPlayhead(tracks, playheadFlicks);
    if (splitCount === 0) {
      setStatusNotice('مکان‌نما را روی بخش میانی یک کلیپ صوتی قرار دهید تا برش (Split) انجام شود.');
      return;
    }

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'split',
      description: `برش کلیپ در مکان‌نما (${playheadSec.toFixed(2)}s)`,
      beforeTracks: tracks,
      afterTracks: nextTracks,
      beforeTokens: tokens,
      afterTokens: tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });

    setTracks(nextTracks);
    persistDirtyCheckpointForCurrentState(nextTracks);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `برش غیرمخرب (Split) در زمان ${playheadSec.toFixed(2)} ثانیه روی ${splitCount} ترک با Micro-Crossfade اعمال شد.`,
    );
  };

  const handleUpdateTokenDisplayText = (tokenId: string, newDisplayText: string) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    const existing = tokens.find((tok) => tok.id === tokenId);
    if (!existing || existing.displayText === newDisplayText) {
      return;
    }
    const beforeTokensSnapshot = cloneTokens(tokens);
    const candidateTokens = tokens.map((tok) =>
      tok.id === tokenId ? { ...tok, displayText: newDisplayText } : tok,
    );
    const reconciled = workflowRef.current!.markTokensEditedByUser({
      previousTokens: beforeTokensSnapshot,
      updatedTokens: candidateTokens,
      reason: 'USER_EDITED_NEEDS_REALIGNMENT',
    });
    const nextTokens = reconciled.tokens;
    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `ویرایش املای نمایشی واژه به «${newDisplayText}»`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: nextTokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });
    setTokens(nextTokens);
    syncWorkflowTranscript(nextTokens, `ویرایش املای نمایشی واژه به «${newDisplayText}»`);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      reconciled.invalidatedTokenIds.length > 0
        ? `واژه به «${newDisplayText}» ویرایش شد و نیازمند هم‌ترازی مجدد با همتا (HAMTA) است.`
        : `املای نمایشی واژه به «${newDisplayText}» با حفظ زمان‌بندی آکوستیک و لایه خام ASR به‌روزرسانی شد.`,
    );
  };

  const handleBatchUpdateTokenDisplayTexts = (
    updates: ReadonlyArray<{ tokenId: string; displayText: string }>,
    descriptionFa?: string,
  ) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (updates.length === 0) return;
    const updateMap = new Map(updates.map((u) => [u.tokenId, u.displayText]));
    let changed = false;
    const beforeTokensSnapshot = cloneTokens(tokens);
    const candidateTokens = tokens.map((tok) => {
      if (!updateMap.has(tok.id)) return tok;
      const nextText = updateMap.get(tok.id)!;
      if (tok.displayText !== nextText) {
        changed = true;
        return { ...tok, displayText: nextText };
      }
      return tok;
    });
    if (!changed) return;

    const reconciled = workflowRef.current!.markTokensEditedByUser({
      previousTokens: beforeTokensSnapshot,
      updatedTokens: candidateTokens,
      reason: 'USER_EDITED_NEEDS_REALIGNMENT',
    });
    const nextTokens = reconciled.tokens;
    const label = descriptionFa ?? 'به‌روزرسانی گروهی املای نمایشی واژه‌ها';
    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: label,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: nextTokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });
    setTokens(nextTokens);
    syncWorkflowTranscript(nextTokens, label);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      reconciled.invalidatedTokenIds.length > 0
        ? `${label} اعمال شد؛ ${reconciled.invalidatedTokenIds.length} واژه برای هم‌ترازی مجدد علامت‌گذاری شد.`
        : `${label} با حفظ زمان‌بندی و لایه خام ASR اعمال شد.`,
    );
  };

  const handleSplitToken = (tokenId: string, splitParts?: readonly [string, string]) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    const beforeTokensSnapshot = cloneTokens(tokens);
    const candidateTokens = applyTokenSplitEdit({ tokens: beforeTokensSnapshot, tokenId, splitParts });
    if (candidateTokens.length === beforeTokensSnapshot.length) return;
    const reconciled = workflowRef.current!.markTokensEditedByUser({
      previousTokens: beforeTokensSnapshot,
      updatedTokens: candidateTokens,
      reason: 'USER_EDITED_NEEDS_REALIGNMENT',
    });
    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: 'تقسیم واژه در متن رونویسی',
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: reconciled.tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });
    setTokens(reconciled.tokens);
    syncWorkflowTranscript(reconciled.tokens, 'تقسیم واژه در متن');
    setHistoryTick((v) => v + 1);
    setStatusNotice('واژه تقسیم شد و بخش‌های جدید نیازمند هم‌ترازی مجدد با همتا (HAMTA) هستند.');
  };

  const handleMergeSelectedTokens = (tokenIds: readonly string[], useZwnjJoin = false) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    const beforeTokensSnapshot = cloneTokens(tokens);
    const candidateTokens = applyTokenMergeEdit({ tokens: beforeTokensSnapshot, tokenIds, useZwnjJoin });
    if (candidateTokens.length >= beforeTokensSnapshot.length) return;
    const reconciled = workflowRef.current!.markTokensEditedByUser({
      previousTokens: beforeTokensSnapshot,
      updatedTokens: candidateTokens,
      reason: 'USER_EDITED_NEEDS_REALIGNMENT',
    });
    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: 'ادغام واژه‌ها در متن رونویسی',
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: reconciled.tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });
    setTokens(reconciled.tokens);
    syncWorkflowTranscript(reconciled.tokens, 'ادغام واژه‌ها در متن');
    setHistoryTick((v) => v + 1);
    setStatusNotice('واژه‌های انتخاب‌شده ادغام شدند و نیازمند هم‌ترازی مجدد با همتا (HAMTA) هستند.');
  };

  const handleInsertTokenAfter = (afterTokenId: string | null, text: string) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    const beforeTokensSnapshot = cloneTokens(tokens);
    const anchor = afterTokenId ? beforeTokensSnapshot.find((t) => t.id === afterTokenId) : tracks[0] ? undefined : undefined;
    const candidateTokens = applyTokenInsertAfterEdit({
      tokens: beforeTokensSnapshot,
      afterTokenId,
      text,
      trackId: anchor?.trackId ?? tracks[0]?.id,
      speakerName: anchor?.speakerName ?? tracks[0]?.speakerLabel,
    });
    if (candidateTokens.length === beforeTokensSnapshot.length) return;
    const reconciled = workflowRef.current!.markTokensEditedByUser({
      previousTokens: beforeTokensSnapshot,
      updatedTokens: candidateTokens,
      reason: 'USER_EDITED_NEEDS_REALIGNMENT',
    });
    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `درج واژه جدید «${text}»`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: reconciled.tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });
    setTokens(reconciled.tokens);
    syncWorkflowTranscript(reconciled.tokens, `درج واژه جدید «${text}»`);
    setHistoryTick((v) => v + 1);
    setStatusNotice(`واژه «${text}» اضافه شد و نیازمند هم‌ترازی مجدد با همتا (HAMTA) است.`);
  };

  const resolveTrackAssetAndPcm = async (targetTrack: Track | undefined) => {
    if (!targetTrack) return null;
    const primaryAssetId = getTrackPrimaryAssetId(targetTrack, project.assets);
    if (!primaryAssetId) return null;
    const asset = project.assets[primaryAssetId];
    if (!asset) return null;

    let pcm = project.pcmSources[primaryAssetId];
    // AC-13-006 — long-form stays windowed/lazy; full resident PCM only under short-clip ceiling.
    const SHORT_CLIP_FULL_PCM_MAX_SAMPLES = 16_000 * 120;
    if (!pcm && brokerRef.current && asset.exactSampleCount > 0) {
      if (asset.exactSampleCount > SHORT_CLIP_FULL_PCM_MAX_SAMPLES) {
        // Refuse full-asset materialization; Studio windowed playback/readAssetRange remains available.
        return null;
      }
      const blockSize = asset.blockSizeSamples ?? Math.max(1, asset.nativeSampleRate * 4);
      pcm = await brokerRef.current.streamReadRange(
        primaryAssetId,
        0,
        asset.exactSampleCount,
        blockSize,
        undefined,
        'io-broker',
      );
    }
    if (!pcm || pcm.length === 0) return null;
    return { targetTrack, primaryAssetId, asset, pcm };
  };

  const applyHamtaToAsrTokens = async (params: {
    audioId: string;
    pcm: Float32Array;
    sampleRateHz: number;
    originalSampleRateHz?: number;
    shahabTokens: PersianWordToken[];
    transcriptRevisionId: string;
    trackId?: string;
  }): Promise<PersianWordToken[]> => {
    if (params.shahabTokens.length === 0) return [];
    const workflow = workflowRef.current;
    if (!workflow) return params.shahabTokens;

    // Priority: user-loaded JSON → user-loaded CTC ONNX → ASR single-window FastConformer frames.
    let resolvedCtcEvidence: CtcLogProbEvidence | undefined = externalCtcJsonRef.current ?? undefined;
    let ctcSource: 'USER_JSON' | 'USER_ONNX' | 'ASR_HANDOFF' | 'NONE' = resolvedCtcEvidence
      ? 'USER_JSON'
      : 'NONE';
    if (!resolvedCtcEvidence && hamtaCtcSessionRef.current) {
      try {
        resolvedCtcEvidence = await hamtaCtcSessionRef.current.extractCtcEvidence({
          audioSamples: params.pcm,
          sampleRateHz: params.sampleRateHz,
        });
        if (resolvedCtcEvidence) ctcSource = 'USER_ONNX';
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setStatusNotice(
          `استخراج CTC برای مسیر اصلی همتا ناموفق بود (${msg})؛ ادامه با شواهد ASR یا لنگر قطعه VAD.`,
        );
      }
    }
    if (!resolvedCtcEvidence && lastAsrCtcEvidenceRef.current) {
      const candidate = lastAsrCtcEvidenceRef.current;
      const meta = lastAsrHandoffMetaRef.current;
      const session = resolveSessionWordTimingCapability({
        architecture: meta?.architecture ?? 'FASTCONFORMER_CTC',
        runtimeTarget: meta?.runtimeTarget ?? 'BROWSER_WASM_CPU',
        modelId: meta?.modelId,
        ctcEvidence: candidate,
        windowCount: meta?.windowCount ?? 1,
      });
      // Defense-in-depth: only auto-handoff when session capability + verified ASR provenance agree.
      if (session.mayProduceWordLevelThisSession && canAutoHandoffAsrEvidenceToHamta(candidate)) {
        resolvedCtcEvidence = candidate;
        ctcSource = 'ASR_HANDOFF';
      }
    }

    // Bind to Studio TranscriptVersionRecord via ensureTranscriptVersionForAlignment —
    // never pass Date.now() surrogates as revision IDs on the primary path.
    const outcome = await applyHamtaToAsrTokensCore({
      audioId: params.audioId,
      pcm: params.pcm,
      sampleRateHz: params.sampleRateHz,
      originalSampleRateHz: params.originalSampleRateHz,
      shahabTokens: params.shahabTokens,
      transcriptChangeSummary: 'ASR transcript revision for HAMTA alignment (studio primary path)',
      asrRuntimeProvider: 'BROWSER_ONNX',
      ctcEvidence: resolvedCtcEvidence,
      workflow,
    });
    if (!outcome.hamta.ok && outcome.hamta.status !== 'SKIPPED_EMPTY') {
      setStatusNotice(
        outcome.hamta.status === 'CANCELLED'
          ? 'هم‌ترازی همتا لغو شد؛ رونویسی موتور شهاب بدون زمان‌بندی واژه‌ای جدید حفظ شد.'
          : 'هم‌ترازی همتا ناموفق بود؛ رونویسی موتور شهاب حفظ شد و می‌توانید دوباره تلاش کنید.',
      );
    } else if (outcome.hamta.ok) {
      const pauses = deriveStudioAcousticPauses({
        pcm: params.pcm,
        sampleRateHz: params.sampleRateHz,
        trackId: params.trackId ?? params.shahabTokens[0]?.trackId ?? 'track-host',
      });
      setHamtaAcousticPauses(pauses);
      const notice = buildHamtaSessionStatusNotice({
        isFa: true,
        effectiveGranularity: outcome.result?.effectiveGranularity,
        tokens: outcome.tokens,
        hadCtcEvidence: Boolean(resolvedCtcEvidence),
        ctcSource,
      });
      setHamtaSessionHonestyNotice(notice);
      setStatusNotice(notice);
    }
    return outcome.tokens;
  };

  const handleLoadExternalCtcOnnx = async (onnxFile: File, tokensFile: File) => {
    try {
      const [onnxBuf, tokensText] = await Promise.all([
        onnxFile.arrayBuffer(),
        tokensFile.text(),
      ]);
      await hamtaCtcSessionRef.current?.dispose();
      hamtaCtcSessionRef.current = await HamtaOnnxCtcEvidenceProvider.create({
        modelBytes: new Uint8Array(onnxBuf),
        tokensText,
        modelId: onnxFile.name.replace(/\.onnx$/i, '') || 'user-ctc-onnx',
        modelRevision: 'user-loaded',
        wasmPaths: '/ort/',
      });
      externalCtcJsonRef.current = null;
      const label = `${onnxFile.name} (${hamtaCtcSessionRef.current.vocab.vocabSize} توکن)`;
      setHamtaCtcEvidenceLabel(label);
      setStatusNotice(`مدل CTC مستقل برای همتا بارگذاری شد: ${label}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusNotice(`خطا در بارگذاری مدل CTC همتا: ${msg}`);
    }
  };

  const handleLoadExternalCtcJson = async (jsonFile: File) => {
    try {
      const raw = await jsonFile.text();
      const parsed = parseExternalCtcEvidenceJson(raw);
      await hamtaCtcSessionRef.current?.dispose();
      hamtaCtcSessionRef.current = null;
      externalCtcJsonRef.current = parsed;
      const label = `${parsed.modelId} (${parsed.logProbsPerFrame.length} فریم JSON)`;
      setHamtaCtcEvidenceLabel(label);
      setStatusNotice(`شواهد فریم CTC برای همتا آماده شد: ${label}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusNotice(`خطا در خواندن فایل شواهد CTC: ${msg}`);
    }
  };

  const handleClearExternalCtc = async () => {
    await hamtaCtcSessionRef.current?.dispose();
    hamtaCtcSessionRef.current = null;
    externalCtcJsonRef.current = null;
    const asrCtc = lastAsrCtcEvidenceRef.current;
    if (asrCtc) {
      const frames = asrCtc.logProbsPerFrame?.length ?? 0;
      setHamtaCtcEvidenceLabel(`ASR CTC · retained · ${frames} frames`);
      setStatusNotice(
        'شواهد CTC خارجی پاک شد؛ شواهد CTC باقی‌مانده از رونویسی محلی مرورگر برای همتا حفظ شد.',
      );
    } else {
      setHamtaCtcEvidenceLabel(null);
      setStatusNotice(
        'شواهد CTC خارجی پاک شد؛ بدون CTC، همتا از لنگرگذاری VAD قطعه‌ای استفاده می‌کند.',
      );
    }
  };

  const handleCancelHamtaAlignment = () => {
    hamtaCtcAbortRef.current?.abort();
    hamtaCtcAbortRef.current = null;
    workflowRef.current?.cancelHamtaAlignment();
    setStatusNotice('فرایند هم‌ترازی همتا (HAMTA) توسط کاربر لغو شد.');
  };

  const handleRunForcedAlignment = async (customPersianScript: string, targetTrackId: string) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      setAsrInlineFeedback({
        kind: 'READ_ONLY',
        titleFa: 'ویرایش غیرفعال است',
        messageFa: 'پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.',
      });
      return;
    }
    const targetTrack = tracks.find((t) => t.id === targetTrackId) ?? tracks[0];
    if (!targetTrack) return;
    const resolved = await resolveTrackAssetAndPcm(targetTrack);
    if (!resolved) {
      setStatusNotice('بافر صوتی ترک انتخاب‌شده در دسترس نیست؛ لطفاً فایل صوتی را دوباره وارد کنید.');
      setAsrInlineFeedback({
        kind: 'AUDIO_MISSING',
        titleFa: 'داده صوتی برای هم‌ترازی در دسترس نیست',
        messageFa: 'فایل صوتی این ترک در حافظه فعال یافت نشد.',
      });
      return;
    }
    const { asset, pcm } = resolved;

    hamtaCtcAbortRef.current?.abort();
    const ctcAbortCtrl = new AbortController();
    hamtaCtcAbortRef.current = ctcAbortCtrl;

    let resolvedCtcEvidence: CtcLogProbEvidence | undefined = externalCtcJsonRef.current ?? undefined;
    if (!resolvedCtcEvidence && hamtaCtcSessionRef.current) {
      try {
        workflowRef.current!.setHamtaProgress({
          status: 'RUNNING',
          progressPct: 5,
          activeTrackId: targetTrack.id,
          message: 'در حال استخراج فریم‌های آکوستیک CTC برای همتا...',
        });
        resolvedCtcEvidence = await hamtaCtcSessionRef.current.extractCtcEvidence({
          audioSamples: pcm,
          sampleRateHz: project.sampleRate,
          abortSignal: ctcAbortCtrl.signal,
          onProgress: ({ completedChunks, totalChunks }) => {
            const ratio = totalChunks > 0 ? completedChunks / totalChunks : 0;
            workflowRef.current?.setHamtaProgress({
              status: 'RUNNING',
              progressPct: 5 + Math.round(ratio * 75),
              activeTrackId: targetTrack.id,
              message: `استخراج فریم‌های CTC همتا (${Math.round(ratio * 100)}٪)...`,
            });
          },
        });
      } catch (err) {
        if (ctcAbortCtrl.signal.aborted) {
          workflowRef.current?.cancelHamtaAlignment();
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        setStatusNotice(`استخراج فریم‌های CTC با خطا مواجه شد (${msg})؛ تلاش با شواهد ASR یا لنگر VAD.`);
      }
    }
    if (!resolvedCtcEvidence && lastAsrCtcEvidenceRef.current) {
      const candidate = lastAsrCtcEvidenceRef.current;
      const meta = lastAsrHandoffMetaRef.current;
      const session = resolveSessionWordTimingCapability({
        architecture: meta?.architecture ?? 'FASTCONFORMER_CTC',
        runtimeTarget: meta?.runtimeTarget ?? 'BROWSER_WASM_CPU',
        modelId: meta?.modelId,
        ctcEvidence: candidate,
        windowCount: meta?.windowCount ?? 1,
      });
      if (session.mayProduceWordLevelThisSession && canAutoHandoffAsrEvidenceToHamta(candidate)) {
        resolvedCtcEvidence = candidate;
      }
    }

    if (ctcAbortCtrl.signal.aborted) {
      return;
    }

    const previousTrackTokens = tokens.filter((t) => t.trackId === targetTrack.id);
    const alignOutcome = await workflowRef.current!.alignTrackWithHamta({
      trackId: targetTrack.id,
      speakerName: targetTrack.speakerLabel,
      previousTrackTokens,
      abortSignal: ctcAbortCtrl.signal,
      request: {
        audioId: asset.id,
        audioSamples: pcm,
        sampleRateHz: project.sampleRate,
        originalSampleRateHz: asset.nativeSampleRate,
        transcriptText: customPersianScript,
        transcriptRevisionId: `ui_align_${Date.now()}`,
        transcriptLayer: tokens.length > 0 ? 'USER_CORRECTED' : 'INDEPENDENT_SCRIPT',
        transcriptOrigin: tokens.length > 0 ? 'USER_CORRECTED' : 'INDEPENDENT_SCRIPT',
        ctcEvidence: resolvedCtcEvidence,
      },
    });

    if (hamtaCtcAbortRef.current === ctcAbortCtrl) {
      hamtaCtcAbortRef.current = null;
    }
    if (alignOutcome.cancelled || !alignOutcome.result) {
      return;
    }

    const hamtaResult = alignOutcome.result;

    if (!alignOutcome.ok) {
      const reasonText =
        alignOutcome.errorMessage ??
        hamtaResult.mismatchReasons[0] ??
        'موتور همتا (HAMTA) فعالیت گفتاری مطابقی در فایل صوتی تشخیص نداد.';
      setAsrInlineFeedback({
        kind: 'NO_SPEECH',
        titleFa: 'هم‌ترازی همتا (HAMTA): عدم تطابق صوت و متن',
        messageFa: `${reasonText} زمان‌بندی و متن قبلی ویرایشگر بدون تغییر حفظ شد.`,
      });
      setStatusNotice(`همتا (HAMTA): ${reasonText}`);
      return;
    }

    if (alignOutcome.preservedPreviousTiming) {
      const notice =
        workflowRef.current!.getState().hamtaState.preservedValidTimingWarning ??
        'زمان‌بندی دقیق واژگانی قبلی حفظ شد.';
      setAsrInlineFeedback({
        kind: 'NO_SPEECH',
        titleFa: 'حفظ زمان‌بندی آکوستیک قبلی در همتا (HAMTA)',
        messageFa: notice,
      });
      setStatusNotice(`همتا (HAMTA): ${notice}`);
      return;
    }

    const beforeTokensSnapshot = cloneTokens(tokens);
    const beforeRecsSnapshot = cloneRecommendations(recommendations);

    const hamtaTokens = alignOutcome.tokens;
    const otherTrackTokens = tokens.filter((t) => t.trackId !== targetTrack.id);
    const mergedTokens = [...otherTrackTokens, ...hamtaTokens].sort(
      (a, b) => a.range.startFlicks - b.range.startFlicks,
    );

    const otherTrackRecs = recommendations.filter((r) => r.trackId !== targetTrack.id);

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `هم‌ترازی همتا HAMTA (${hamtaTokens.length} واژه)`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: mergedTokens,
      beforeRecommendations: beforeRecsSnapshot,
      afterRecommendations: otherTrackRecs,
    });

    setTokens(mergedTokens);
    syncWorkflowTranscript(
      mergedTokens,
      `هم‌ترازی همتا HAMTA (${hamtaTokens.length} واژه)`,
      { establishRawIfEmpty: true },
    );
    setRecommendations(otherTrackRecs);
    setSelectedRecId(otherTrackRecs[0]?.id ?? null);
    setActiveFailure(null);
    const pauses = deriveStudioAcousticPauses({
      pcm,
      sampleRateHz: project.sampleRate,
      trackId: targetTrack.id,
    });
    setHamtaAcousticPauses(pauses);
    const honesty = buildHamtaSessionStatusNotice({
      isFa: true,
      effectiveGranularity: hamtaResult.effectiveGranularity,
      tokens: hamtaTokens,
      hadCtcEvidence: Boolean(resolvedCtcEvidence),
      ctcSource: resolvedCtcEvidence
        ? externalCtcJsonRef.current
          ? 'USER_JSON'
          : hamtaCtcSessionRef.current
            ? 'USER_ONNX'
            : 'ASR_HANDOFF'
        : 'NONE',
    });
    setHamtaSessionHonestyNotice(honesty);
    const hamtaSummaryNotice =
      hamtaResult.confidenceSummary?.summaryNoticeFa ??
      'لنگرگذاری قطعه گفتار توسط همتا (HAMTA) انجام شد.';
    const hasWordLevelTiming =
      hamtaResult.effectiveGranularity === 'WORD_LEVEL' ||
      hamtaResult.effectiveGranularity === 'TOKEN_LEVEL';
    setAsrInlineFeedback({
      kind: 'SUCCESS',
      titleFa: 'هم‌ترازی متن با صوت — همتا (HAMTA)',
      messageFa: hasWordLevelTiming
        ? `${hamtaSummaryNotice} (${hamtaResult.coverage.alignedWordCount} از ${hamtaTokens.length} واژه با زمان‌بندی آکوستیک هم‌تراز شدند).`
        : `${hamtaSummaryNotice} (${hamtaTokens.length} نشانگر ناوبری قطعه برای حرکت در ویرایشگر چیدمان شدند؛ زمان‌بندی دقیق واژگانی نیازمند شواهد آکوستیک CTC یا Transducer است).`,
    });
    persistDirtyCheckpointForCurrentState(tracks);
    setHistoryTick((v) => v + 1);
    setStatusNotice(honesty);
  };

  const handleChangeExecutionMode = (nextMode: ExecutionMode) => {
    executionModeStoreRef.current.setPreferredMode(
      nextMode,
      nextMode === 'CLOUD' ? { explicitCloudOptIn: true } : undefined,
    );
    setExecutionMode(nextMode);
    if (nextMode === 'LOCAL' && asrInlineFeedback?.kind === 'CLOUD_UNCONFIGURED') {
      setAsrInlineFeedback(null);
      setActiveFailure(null);
    }
    setStatusNotice(
      nextMode === 'LOCAL'
        ? 'مسیر پردازش روی حالت محلی (پیش‌فرض Local-First) تنظیم شد. این تغییر فقط روی کارهای جدید اعمال می‌شود.'
        : cloudAsrConfigured
          ? 'مسیر پردازش به‌صورت صریح روی حالت ابری (Gemini ASR) تنظیم شد.'
          : 'مسیر پردازش به‌صورت صریح روی حالت ابری (اختیاری) تنظیم شد. هیچ سرویس‌دهنده ابری متصل نیست و بازگشت خودکار پنهان انجام نمی‌شود.',
    );
  };

  const handleRunAcousticSegmentation = async () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      setAsrInlineFeedback({
        kind: 'READ_ONLY',
        titleFa: 'ویرایش غیرفعال است',
        messageFa: 'پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.',
      });
      return;
    }

    setIsTranscribingAsr(true);
    try {
      const resolved = await resolveTrackAssetAndPcm(tracks[0]);
      if (!resolved) {
        setStatusNotice('فایل صوتی قابل پردازش روی ترک اصلی یافت نشد.');
        setAsrInlineFeedback({
          kind: 'AUDIO_MISSING',
          titleFa: 'فایل صوتی یافت نشد',
          messageFa: 'برای تحلیل و هم‌ترازی آوایی، ابتدا یک فایل صوتی وارد یا ضبط کنید.',
        });
        return;
      }

      const { targetTrack, asset, pcm } = resolved;
      const beforeTokensSnapshot = cloneTokens(tokens);
      const beforeRecsSnapshot = cloneRecommendations(recommendations);

      const segResult = buildHonestAcousticSpeechSegments({
        pcm,
        sampleRate: project.sampleRate,
        trackId: targetTrack.id,
        speakerName: targetTrack.speakerLabel,
        acousticProfile: asset.acousticProfile,
      });

      if (segResult.burstCount === 0 || segResult.tokens.length === 0) {
        workflowRef.current?.setAsrState({
          state: 'NO_SPEECH_DETECTED',
          message: 'در این سیگنال صوتی بخش گفتاری فعال بالاتر از کف نویز اتاق شناسایی نشد.',
        });
        setAsrInlineFeedback({
          kind: 'NO_SPEECH',
          titleFa: 'گفتاری بالاتر از کف نویز شناسایی نشد',
          messageFa:
            'فایل صوتی بررسی شد اما بازه گفتاری فعالی با مدت حداقل ۹۰ میلی‌ثانیه بالاتر از سطح سکوت پیدا نشد.',
        });
        setStatusNotice('در تحلیل آوایی، بخش گفتاری فعالی بالاتر از کف نویز شناسایی نشد.');
        return;
      }

      const otherTrackTokens = tokens.filter((t) => t.trackId !== targetTrack.id);
      const mergedTokens = [...otherTrackTokens, ...segResult.tokens].sort(
        (a, b) => a.range.startFlicks - b.range.startFlicks,
      );
      const otherTrackRecs = recommendations.filter((r) => r.trackId !== targetTrack.id);
      const mergedRecs = [...otherTrackRecs, ...segResult.recommendations];

      historyRef.current.commitTransaction({
        coalescingKey: '',
        type: 'dsp-parameter-change',
        description: `بخش‌بندی و هم‌ترازی آوایی (${segResult.tokens.length} قطعه گفتاری)`,
        beforeTracks: tracks,
        afterTracks: tracks,
        beforeTokens: beforeTokensSnapshot,
        afterTokens: mergedTokens,
        beforeRecommendations: beforeRecsSnapshot,
        afterRecommendations: mergedRecs,
      });

      setTokens(mergedTokens);
      syncWorkflowTranscript(
        mergedTokens,
        `بخش‌بندی و هم‌ترازی آوایی (${segResult.tokens.length} قطعه گفتاری)`,
        { establishRawIfEmpty: true },
      );
      setRecommendations(mergedRecs);
      setSelectedRecId(mergedRecs[0]?.id ?? null);
      setActiveFailure(null);
      setAsrInlineFeedback({
        kind: 'SUCCESS',
        titleFa: 'بخش‌بندی و هم‌ترازی آوایی محلی انجام شد',
        messageFa: `${segResult.tokens.length} قطعه گفتار آوایی از روی انرژی موج صوت استخراج و به مرزهای عبور از صفر اسنپ شد (بدون نیاز به مدل ONNX؛ برای متن دقیق واژگان می‌توانید از «هم‌ترازی با متن دلخواه» یا نصب مدل ONNX استفاده کنید).`,
      });
      persistDirtyCheckpointForCurrentState(tracks);
      setHistoryTick((v) => v + 1);
      setStatusNotice(
        `بخش‌بندی آوایی محلی تکمیل شد: ${segResult.tokens.length} قطعه گفتاری هم‌تراز‌شده و ${segResult.recommendations.length} پیشنهاد تدوین شناسایی شد.`,
      );
    } finally {
      setIsTranscribingAsr(false);
    }
  };

  const handleRunPersianAsr = async () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      setAsrInlineFeedback({
        kind: 'READ_ONLY',
        titleFa: 'ویرایش غیرفعال است',
        messageFa: 'پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.',
      });
      return;
    }

    // Primary CTA gate: wait for shell-load OPFS prep when install is in flight.
    const prep = shahabBrowserBootstrapRef.current;
    const prepSnap = prep?.getSnapshot() ?? shahabBrowserPrep;
    if (
      prep &&
      !isShahabBrowserPrepRunnable(prepSnap.state) &&
      (prepSnap.state === 'CHECKING' ||
        prepSnap.state === 'DOWNLOADING' ||
        prepSnap.state === 'VERIFYING' ||
        prepSnap.state === 'NOT_INSTALLED' ||
        prep.isBusy())
    ) {
      setStatusNotice(prepSnap.messageFa || 'در حال آماده‌سازی موتور شهاب…');
      await prep.startBackgroundPrep();
      const after = prep.getSnapshot();
      if (!isShahabBrowserPrepRunnable(after.state) && after.state === 'FAILED') {
        setAsrInlineFeedback({
          kind: 'MODEL_NOT_INSTALLED',
          titleFa: 'آماده‌سازی موتور شهاب ناموفق بود',
          messageFa: after.messageFa,
        });
        setStatusNotice(after.messageFa);
        return;
      }
    }

    const primaryTrack = tracks[0];
    const primaryAssetId = primaryTrack ? getTrackPrimaryAssetId(primaryTrack, project.assets) : null;
    if (!primaryTrack || !primaryAssetId || !project.assets[primaryAssetId]) {
      setStatusNotice('فایل صوتی قابل پردازش روی ترک اصلی یافت نشد.');
      setAsrInlineFeedback({
        kind: 'AUDIO_MISSING',
        titleFa: 'فایل صوتی یافت نشد',
        messageFa: 'برای اجرای تبدیل صوت به متن و هم‌ترازی آوایی، ابتدا یک فایل صوتی معتبر وارد کنید.',
      });
      return;
    }

    if (executionMode === 'CLOUD') {
      const readiness = evaluateLocalAsrExecutionReadiness({
        hasInstalledModelWeights: false,
        hasVerifiedInferenceEngine: false,
        requestedCloudMode: true,
      });
      const err = classifyError(new Error(readiness.reasonEn), { subsystem: 'ASR_RUNTIME' });
      getSharedDiagnosticLogger().log({
        severity: 'WARNING',
        subsystem: 'ASR_RUNTIME',
        code: readiness.code,
        message: readiness.reasonEn,
      });
      setActiveFailure(buildUserFacingFailure(err, workflowState.locale));
      setAsrInlineFeedback({
        kind: 'CLOUD_UNCONFIGURED',
        titleFa: readiness.titleFa,
        messageFa: readiness.messageFa,
      });
      setStatusNotice(readiness.titleFa);
      return;
    }

    const requestProjectEpoch = asrProjectEpochRef.current;
    const isCurrentAsrRequest = () =>
      isMountedRef.current && asrProjectEpochRef.current === requestProjectEpoch;

    const resolved = await resolveTrackAssetAndPcm(primaryTrack);
    if (!isCurrentAsrRequest()) return;
    if (!resolved) {
      setStatusNotice('داده‌های صوتی PCM برای ترک اصلی در دسترس نیست.');
      return;
    }

    // Primary local ASR path: Real SHAHAB Zipformer-Transducer engine on local runtime
    const liveShahab = shahabRuntimeStatus ?? (await fetchShahabRuntimeStatus());
    if (!isCurrentAsrRequest()) return;
    if (liveShahab && !shahabRuntimeStatus) {
      setShahabRuntimeStatus(liveShahab);
    }

    if (liveShahab?.available && import.meta.env.VITE_ENABLE_EXPERIMENTAL_ZIPFORMER_STUDIO === 'true') {
      const speakerLabel = primaryTrack.speakerLabel || primaryTrack.name || 'گوینده ۱';
      setIsTranscribingAsr(true);
      setActiveFailure(null);
      setAsrInlineFeedback(null);
      setStatusNotice(
        'در حال اجرای موتور محلی شهاب (SHAHAB Zipformer INT8) روی صدای ترک اصلی...',
      );

      const transcribeAbort = new AbortController();
      activeShahabTranscribeAbortRef.current?.abort();
      activeShahabTranscribeAbortRef.current = transcribeAbort;

      try {
        const { response, tokens: nextTokens } = await transcribePcmWithShahabLocal({
          pcm: resolved.pcm,
          sampleRate: project.sampleRate,
          trackId: primaryTrack.id,
          speakerName: speakerLabel,
          filename: resolved.asset.name || 'studio-track.wav',
          decodePolicy: 'BALANCED',
          signal: transcribeAbort.signal,
          onProgress: (p) => {
            if (isCurrentAsrRequest() && p.totalChunks > 1) {
              setStatusNotice(
                `در حال رونویسی با موتور شهاب — قطعه ${p.currentChunk} از ${p.totalChunks} (${p.percent}٪)...`,
              );
            }
          },
        });
        if (!isCurrentAsrRequest()) return;

        await refreshShahabRuntimeStatus(false);
        if (!isCurrentAsrRequest()) return;

        if (nextTokens.length === 0) {
          workflowRef.current?.setAsrState({
            state: 'NO_SPEECH_DETECTED',
            modelId: response.transcript.modelId,
            modelVersion: response.transcript.modelVersion,
            message: `موتور شهاب (${response.transcript.modelId}) گفتار فارسی قابل تشخیصی در این سیگنال صوتی پیدا نکرد.`,
          });
          setAsrInlineFeedback({
            kind: 'NO_SPEECH',
            titleFa: 'گفتار فارسی در این ترک صوتی تشخیص داده نشد',
            messageFa:
              'موتور شهاب (Zipformer INT8) صوت فعلی را پردازش کرد اما گفتار انسانی فارسی نیافت (پروژه پیش‌فرض دارای موج مصنوعی آزمایشی است). برای تست واقعی، دکمه «تست با نمونه صوت واقعی فارسی» را بزنید یا فایل صوتی خود را وارد کنید.',
          });
          setStatusNotice(
            `موتور شهاب گفتاری در این فایل تشخیص نداد (${response.transcript.modelId} | RTF=${response.metrics.realTimeFactor}).`,
          );
          return;
        }

        // Primary CTA progression: ASR only here — Hamta is the next «مرحله بعدی».
        const beforeTokensSnapshot = cloneTokens(tokens);
        historyRef.current.commitTransaction({
          coalescingKey: '',
          type: 'restore-clip',
          description: `رونویسی محلی با موتور شهاب (${response.transcript.modelId})`,
          beforeTracks: tracks,
          afterTracks: tracks,
          beforeTokens: beforeTokensSnapshot,
          afterTokens: nextTokens,
          beforeRecommendations: recommendations,
          afterRecommendations: recommendations,
        });
        setTokens(nextTokens);
        syncWorkflowTranscript(nextTokens, `رونویسی محلی شهاب (${response.transcript.modelId})`);
        setHistoryTick((v) => v + 1);
        setStudioNextStepPhase('HAMTA_ALIGN');

        workflowRef.current?.setAsrState({
          state: 'TRANSCRIPTION_COMPLETED',
          modelId: response.transcript.modelId,
          modelVersion: response.transcript.modelVersion,
          message: `رونویسی با موتور شهاب انجام شد (${nextTokens.length} واژه | RTF=${response.metrics.realTimeFactor}). مرحله بعد: هم‌ترازی همتا.`,
        });
        setAsrInlineFeedback(null);
        setStatusNotice(
          `رونویسی موتور شهاب کامل شد (${nextTokens.length} واژه). برای تراز متن با صوت، «مرحله بعدی · همتا» را بزنید.`,
        );
        return;
      } catch (err) {
        if (!isCurrentAsrRequest()) return;
        const msg = err instanceof Error ? err.message : String(err);
        workflowRef.current?.setAsrState({
          state: 'INFERENCE_FAILED',
          message: msg,
        });
        const classified = classifyError(err, { subsystem: 'ASR_RUNTIME' });
        getSharedDiagnosticLogger().log({
          severity: 'ERROR',
          subsystem: 'ASR_RUNTIME',
          code: 'SHAHAB_INFERENCE_FAILED',
          message: msg,
        });
        setActiveFailure(buildUserFacingFailure(classified, workflowState.locale));
        setAsrInlineFeedback({
          kind: 'INFERENCE_ERROR',
          titleFa: 'خطا در اجرای موتور شهاب',
          messageFa: msg,
        });
        setStatusNotice(`خطا در اجرای موتور شهاب: ${msg}`);
        return;
      } finally {
        const ownsActiveShahabRequest =
          activeShahabTranscribeAbortRef.current === transcribeAbort;
        if (ownsActiveShahabRequest) {
          activeShahabTranscribeAbortRef.current = null;
          if (isCurrentAsrRequest()) setIsTranscribingAsr(false);
        }
      }
    }

    const browserAdapter = new BrowserOnnxAsrRuntimeAdapter({
      modelManager: modelManagerRef.current,
      memoryBudgetManager: getSharedMemoryBudgetManager(),
      wasmAssetsBasePath: '/ort/',
    });
    const nativeAdapter = new NativeCompanionAsrRuntimeAdapter({
      companionClient: new CompanionWebClient(companionEndpoint),
      memoryBudgetManager: getSharedMemoryBudgetManager(),
    });

    const mapOutcomeCodeToFailureCode = (
      code?: string,
    ): NonNullable<Parameters<typeof classifyError>[1]>['defaultCode'] => {
      switch (code) {
        case 'MODEL_NOT_INSTALLED':
          return 'MODEL_NOT_INSTALLED';
        case 'MODEL_INTEGRITY_FAILURE':
          return 'MODEL_CHECKSUM_MISMATCH';
        case 'MODEL_INCOMPATIBLE':
          return 'MODEL_LOAD_FAILED';
        case 'WORKER_CRASHED':
          return 'WORKER_CRASHED';
        case 'INFERENCE_TIMEOUT':
          return 'WORKER_TIMEOUT';
        case 'RESOURCE_LIMIT_EXCEEDED':
          return 'MEMORY_BUDGET_EXCEEDED';
        case 'RUNTIME_UNAVAILABLE':
          return 'ASR_RUNTIME_UNAVAILABLE';
        default:
          return 'ASR_INFERENCE_FAILED';
      }
    };

    if (!modelManagerRef.current.getSnapshot().initialized) {
      await modelManagerRef.current.initialize();
      if (!isCurrentAsrRequest()) return;
      syncModelSnapshotToWorkflow();
    }

    const localWorkflowAbort = new AbortController();
    activeLocalWorkflowAbortRef.current?.abort();
    activeLocalWorkflowAbortRef.current = localWorkflowAbort;

    // If no local model is installed in browser OPFS yet and Companion is not active,
    // automatically provision and SHA-256-verify Shenava-Rizeh INT8 ONNX + tokens.txt.
    if (!modelManagerRef.current.getSnapshot().activeModel) {
      let companionAvailable = false;
      try {
        const cap = await nativeAdapter.probeCapabilities();
        companionAvailable = cap.available;
      } catch {
        companionAvailable = false;
      }
      if (!isCurrentAsrRequest() || localWorkflowAbort.signal.aborted) return;

      if (!companionAvailable) {
        setIsInstallingBrowserModel(true);
        setBrowserModelInstallPct(0);
        setActiveFailure(null);
        setAsrInlineFeedback(null);
        setStatusNotice(
          'در حال نصب خودکار و راستی‌آزمایی مدل فارسی محلی در مرورگر (شناوا ریزه · ۳۶ مگابایت)...',
        );
        try {
          const installOutcome = await installShenavaRizehInBrowser({
            modelManager: modelManagerRef.current,
            abortSignal: localWorkflowAbort.signal,
            onProgress: (pct, stage) => {
              if (!isCurrentAsrRequest() || localWorkflowAbort.signal.aborted) return;
              setBrowserModelInstallPct(pct);
              const stageFa =
                stage === 'PREPARING'
                  ? 'آماده‌سازی فایل‌های مدل فارسی'
                  : stage === 'VERIFYING_TOKENS'
                    ? 'راستی‌آزمایی فایل واژگان tokens.txt'
                    : stage === 'STREAMING_ONNX'
                      ? 'دریافت و ذخیره مدل .onnx در OPFS مرورگر'
                      : 'تکمیل نصب مدل فارسی';
              setStatusNotice(`${stageFa} (${pct}٪)...`);
            },
          });
          if (!isCurrentAsrRequest() || localWorkflowAbort.signal.aborted) return;
          syncModelSnapshotToWorkflow();

          if (!installOutcome.ok) {
            if (activeLocalWorkflowAbortRef.current === localWorkflowAbort) {
              activeLocalWorkflowAbortRef.current = null;
            }
            const msgFa =
              installOutcome.errorMessageFa ??
              'نصب خودکار مدل فارسی محلی ناموفق بود. می‌توانید فایل .onnx و tokens.txt را به‌صورت دستی وارد کنید.';
            workflowRef.current?.setAsrState({
              state: 'MODEL_NOT_INSTALLED',
              message: msgFa,
            });
            setAsrInlineFeedback({
              kind: 'MODEL_NOT_INSTALLED',
              titleFa: 'نصب خودکار مدل فارسی محلی ناموفق بود',
              messageFa: msgFa,
            });
            setActiveFailure(
              buildUserFacingFailure(
                classifyError(new Error('MODEL_NOT_INSTALLED'), {
                  subsystem: 'ASR_MODEL',
                  defaultCode: 'MODEL_NOT_INSTALLED',
                }),
                workflowState.locale,
              ),
            );
            setStatusNotice(msgFa);
            return;
          }
        } finally {
          if (isMountedRef.current) {
            setIsInstallingBrowserModel(false);
            setBrowserModelInstallPct(null);
          }
        }
      }
    }

    if (!isCurrentAsrRequest() || localWorkflowAbort.signal.aborted) return;

    const workflowService = new UnifiedLocalAsrWorkflowService({
      browserAdapter,
      nativeCompanionAdapter: nativeAdapter,
      modelManager: modelManagerRef.current,
    });

    const jobId = `studio_asr_${Date.now()}`;
    const speakerLabel = primaryTrack.speakerLabel || primaryTrack.name || 'گوینده ۱';
    const pcmData = resolved.pcm;

    setIsTranscribingAsr(true);
    setActiveFailure(null);
    setAsrInlineFeedback(null);
    setStatusNotice('در حال آماده‌سازی و اجرای موتور محلی مرورگر (ONNX/WASM)...');

    try {
      // Browser ONNX / Companion local runtime
      const outcome = await workflowService.runTranscription({
        jobId,
        projectId: workflowState.projectId,
        trackId: primaryTrack.id,
        speakerName: speakerLabel,
        sourceAssetId: resolved.asset.id,
        sourceAssetSha256: workflowState.sourceAudio?.sourceAudioHash ?? resolved.asset.id,
        fileName: resolved.asset.name || 'studio-track.wav',
        sampleRate: project.sampleRate,
        totalSamples: pcmData.length,
        readSourceRange: async (startSample, count) => {
          const safeStart = Math.max(0, Math.min(pcmData.length, Math.floor(startSample)));
          const safeEnd = Math.max(safeStart, Math.min(pcmData.length, safeStart + Math.floor(count)));
          return pcmData.subarray(safeStart, safeEnd);
        },
        preference: 'AUTO_LOCAL',
        // Browser-first primary path: Companion remains Advanced/fallback only.
        preferNativeCompanionWhenReady: false,
        requestedCloudMode: false,
        languageHint: 'fa',
        signal: localWorkflowAbort.signal,
        onProgress: (ev) => {
          if (!localWorkflowAbort.signal.aborted && isMountedRef.current) {
            setStatusNotice(`${ev.messageFa} (${ev.percent}٪)`);
          }
        },
      });

      if (localWorkflowAbort.signal.aborted || !isCurrentAsrRequest()) return;

      // WASM-F008: sanitized branch selection diagnostics (no audio/transcript/tokens).
      getSharedDiagnosticLogger().log({
        severity: 'INFO',
        subsystem: 'ASR_RUNTIME',
        code: 'SHAHAB_RUNTIME_BRANCH',
        message: JSON.stringify({
          preference: 'AUTO_LOCAL',
          preferNativeCompanionWhenReady: false,
          experimentalZipformerFlag: String(
            (import.meta as { env?: { VITE_ENABLE_EXPERIMENTAL_ZIPFORMER_STUDIO?: string } }).env
              ?.VITE_ENABLE_EXPERIMENTAL_ZIPFORMER_STUDIO ?? 'unset',
          ),
          ok: outcome.ok,
          runtimeTarget: outcome.result?.runtimeTarget ?? null,
          modelId: outcome.result?.modelId ?? null,
          errorCode: outcome.errorCode ?? null,
          shahabPrepState: shahabBrowserBootstrapRef.current?.getSnapshot().state ?? null,
          persistGranted: shahabBrowserBootstrapRef.current?.getSnapshot().persistGranted ?? null,
        }),
      });

      if (!outcome.ok || !outcome.result) {
        const isNotInstalled = outcome.errorCode === 'MODEL_NOT_INSTALLED';
        const isRuntimeUnavailable = outcome.errorCode === 'RUNTIME_UNAVAILABLE';
        const isWasmInit =
          outcome.errorCode === 'RUNTIME_INITIALIZATION_FAILED' ||
          /WASM_|COMPILE|magic/i.test(String(outcome.errorCode ?? outcome.errorMessageEn ?? ''));
        workflowRef.current?.setAsrState({
          state: isNotInstalled
            ? 'MODEL_NOT_INSTALLED'
            : isRuntimeUnavailable
              ? 'RUNTIME_UNAVAILABLE'
              : 'INFERENCE_FAILED',
          message: outcome.errorMessageFa ?? outcome.errorMessageEn ?? 'Local ASR failed.',
        });
        const err = classifyError(
          new Error(outcome.errorMessageEn ?? outcome.errorCode ?? 'LOCAL_ASR_FAILED'),
          {
            subsystem: isNotInstalled ? 'ASR_MODEL' : 'ASR_RUNTIME',
            defaultCode: mapOutcomeCodeToFailureCode(outcome.errorCode),
          },
        );
        getSharedDiagnosticLogger().log({
          severity: isNotInstalled ? 'INFO' : 'ERROR',
          subsystem: isNotInstalled ? 'ASR_MODEL' : 'ASR_RUNTIME',
          code: outcome.errorCode ?? (isWasmInit ? 'WASM_INITIALIZATION_FAILED' : 'LOCAL_ASR_FAILED'),
          message: outcome.errorMessageEn ?? 'Local ASR execution could not proceed.',
        });
        setActiveFailure(buildUserFacingFailure(err, workflowState.locale));
        setAsrInlineFeedback({
          kind: isNotInstalled ? 'MODEL_NOT_INSTALLED' : 'INFERENCE_ERROR',
          titleFa: outcome.errorTitleFa ?? 'خطا در اجرای موتور محلی',
          messageFa: outcome.errorMessageFa ?? outcome.errorMessageEn ?? 'اجرای محلی ناموفق بود.',
        });
        setStatusNotice(outcome.errorTitleFa ?? 'اجرای موتور محلی ناموفق بود.');
        return;
      }

      const result = outcome.result;
      const nextTokens = outcome.tokens;

      if (nextTokens.length === 0) {
        workflowRef.current?.setAsrState({
          state: 'NO_SPEECH_DETECTED',
          modelId: result.modelId,
          modelVersion: result.modelVersion,
          message: `موتور محلی ${result.modelId} (${result.runtimeTarget}) گفتار انسانی قابل تشخیصی در این سیگنال صوتی پیدا نکرد.`,
        });
        setAsrInlineFeedback({
          kind: 'NO_SPEECH',
          titleFa: 'گفتاری توسط موتور محلی تشخیص داده نشد',
          messageFa: `موتور ${result.modelId} فایل صوتی را بررسی کرد اما کلمه گفتاری قابل تشخیصی نیافت (فایل پیش‌فرض شامل موج آزمایشی است). برای تست واقعی، دکمه «تست با نمونه صوت واقعی فارسی» را بزنید یا فایل گفتار فارسی خود را وارد کنید.`,
        });
        setStatusNotice(
          `گفتاری در این فایل صوتی تشخیص داده نشد (${result.modelId} | RTF=${result.realTimeFactor}).`,
        );
        return;
      }

      // Retain ASR CTC frames for the next primary Hamta step (single-window FastConformer).
      const asrCtc = outcome.ctcEvidence ?? null;
      lastAsrCtcEvidenceRef.current = asrCtc;
      // Evidence is only present when Browser adapter already applied SINGLE_WINDOW_ONLY policy.
      lastAsrHandoffMetaRef.current = {
        architecture: result.architecture,
        runtimeTarget: result.runtimeTarget,
        modelId: result.modelId,
        windowCount: asrCtc ? 1 : null,
      };
      if (asrCtc && !externalCtcJsonRef.current && !hamtaCtcSessionRef.current) {
        const frames = asrCtc.logProbsPerFrame?.length ?? 0;
        const session = resolveSessionWordTimingCapability({
          architecture: result.architecture,
          runtimeTarget: result.runtimeTarget,
          modelId: result.modelId,
          ctcEvidence: asrCtc,
          windowCount: 1,
        });
        setHamtaCtcEvidenceLabel(
          session.mayProduceWordLevelThisSession
            ? `ASR CTC · ${result.modelId} · ${frames} frame${frames === 1 ? '' : 's'} · session WORD_LEVEL eligible`
            : `ASR CTC retained but session segment-only · ${result.modelId}`,
        );
      } else if (!asrCtc && !externalCtcJsonRef.current && !hamtaCtcSessionRef.current) {
        setHamtaCtcEvidenceLabel(null);
      }

      // Primary CTA progression: ASR only — next click runs Hamta.
      const beforeTokensSnapshot = cloneTokens(tokens);
      historyRef.current.commitTransaction({
        coalescingKey: '',
        type: 'restore-clip',
        description: `رونویسی محلی عصبی (${result.modelId} / ${result.runtimeTarget})`,
        beforeTracks: tracks,
        afterTracks: tracks,
        beforeTokens: beforeTokensSnapshot,
        afterTokens: nextTokens,
        beforeRecommendations: recommendations,
        afterRecommendations: recommendations,
      });
      setTokens(nextTokens);
      syncWorkflowTranscript(nextTokens, `رونویسی محلی با ${result.modelId}`);
      setHistoryTick((v) => v + 1);
      setStudioNextStepPhase('HAMTA_ALIGN');

      workflowRef.current?.setAsrState({
        state: 'TRANSCRIPTION_COMPLETED',
        modelId: result.modelId,
        modelVersion: result.modelVersion,
        message: `رونویسی محلی با ${result.modelId} (${result.runtimeTarget}) انجام شد (${nextTokens.length} واژه | RTF=${result.realTimeFactor}). مرحله بعد: هم‌ترازی همتا.`,
      });
      setAsrInlineFeedback(null);
      setStatusNotice(
        asrCtc
          ? `رونویسی ۱۰۰٪ محلی کامل شد (${nextTokens.length} واژه) با شواهد CTC قابل تحویل به همتا. «مرحله بعدی · همتا» را بزنید.`
          : `رونویسی ۱۰۰٪ محلی کامل شد (${nextTokens.length} واژه؛ بدون CTC قابلی — همتا قطعه‌ای خواهد بود مگر مدل/شواهد CTC بارگذاری شود). «مرحله بعدی · همتا» را بزنید.`,
      );
    } finally {
      await browserAdapter.dispose().catch(() => {});
      const ownsActiveLocalRequest = activeLocalWorkflowAbortRef.current === localWorkflowAbort;
      if (ownsActiveLocalRequest) {
        activeLocalWorkflowAbortRef.current = null;
        if (isCurrentAsrRequest()) setIsTranscribingAsr(false);
      }
    }
  };

  const handleInstallBrowserPersianModel = async (autoRunAfter = true) => {
    if (isInstallingBrowserModel || isTranscribingAsr) return;
    setIsInstallingBrowserModel(true);
    setBrowserModelInstallPct(0);
    setActiveFailure(null);
    setStatusNotice(
      'در حال نصب خودکار و راستی‌آزمایی مدل فارسی محلی در مرورگر (شناوا ریزه · ۳۶ مگابایت)...',
    );
    let installedOk = false;
    try {
      const res = await installShenavaRizehInBrowser({
        modelManager: modelManagerRef.current,
        onProgress: (pct) => {
          setBrowserModelInstallPct(pct);
          setStatusNotice(`در حال نصب مدل فارسی در مرورگر (${pct}٪)...`);
        },
      });
      syncModelSnapshotToWorkflow();
      if (res.ok) {
        installedOk = true;
        setAsrInlineFeedback(null);
        setStatusNotice(
          `مدل فارسی محلی (${res.modelId}) با ${res.tokenCount ?? 0} توکن نصب و تأیید شد.`,
        );
      } else {
        const msgFa =
          res.errorMessageFa ??
          'نصب خودکار مدل فارسی محلی ناموفق بود. لطفاً دوباره تلاش کنید یا فایل مدل را دستی وارد کنید.';
        setAsrInlineFeedback({
          kind: 'MODEL_NOT_INSTALLED',
          titleFa: 'نصب خودکار مدل فارسی محلی ناموفق بود',
          messageFa: msgFa,
        });
        setStatusNotice(msgFa);
      }
    } finally {
      setIsInstallingBrowserModel(false);
      setBrowserModelInstallPct(null);
    }

    if (installedOk && autoRunAfter) {
      await handleRunPersianAsr();
    }
  };

  const handleLoadAndTranscribeSamplePersianAudio = async () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (isTranscribingAsr || isImportingAudio) return;

    setIsTranscribingAsr(true);
    setActiveFailure(null);
    setAsrInlineFeedback(null);

    const sampleAbort = new AbortController();
    activeShahabTranscribeAbortRef.current?.abort();
    activeShahabTranscribeAbortRef.current = sampleAbort;

    let browserAdapter: BrowserOnnxAsrRuntimeAdapter | null = null;
    try {
      const liveShahab = shahabRuntimeStatus ?? (await fetchShahabRuntimeStatus());
      if (liveShahab && !shahabRuntimeStatus) {
        setShahabRuntimeStatus(liveShahab);
      }

      const useShahabServer =
        Boolean(liveShahab?.available) &&
        import.meta.env.VITE_ENABLE_EXPERIMENTAL_ZIPFORMER_STUDIO === 'true';
      setStatusNotice(
        useShahabServer
          ? 'در حال بارگذاری نمونه صوتی واقعی فارسی و اجرای موتور شهاب (Zipformer INT8)...'
          : 'در حال بارگذاری نمونه صوتی واقعی فارسی برای اجرای محلی در مرورگر...',
      );

      let sampleFile: File;
      if (useShahabServer) {
        sampleFile = await fetchShahabSampleAudioFile(sampleAbort.signal);
      } else {
        const bundled = await fetchBundledBrowserSampleWav({ signal: sampleAbort.signal });
        const wavCopy = new Uint8Array(bundled.wavBytes.byteLength);
        wavCopy.set(bundled.wavBytes);
        sampleFile = new File([wavCopy], bundled.filename, { type: bundled.mimeType });
      }

      const loaded = await importAudioProject(sampleFile, {
        broker: brokerRef.current,
        brokerReady: brokerReadyPromiseRef.current,
        memoryBudgetManager: getSharedMemoryBudgetManager(),
        retainActivePcmMirror: true,
      });

      const primaryAsset = Object.values(loaded.assets)[0];
      const primaryTrack = loaded.tracks[0];
      const samplePcm = primaryAsset ? loaded.pcmSources[primaryAsset.id] : undefined;
      if (!primaryAsset || !primaryTrack || !samplePcm) {
        loaded.runtimeResourceLease?.dispose();
        throw new Error('بارگذاری داده‌های PCM فایل صوتی نمونه ناموفق بود.');
      }

      transportRef.current?.stop();
      setIsPlaying(false);
      projectResourceLeaseRef.current.replaceWith(loaded.runtimeResourceLease ?? null);
      historyRef.current = new TimelineHistoryManager();
      const nextTracks = cloneTracks(loaded.tracks);
      const nextRecs = cloneRecommendations(loaded.recommendations);
      setProject(loaded);
      advanceProjectSession(true);
      setTracks(nextTracks);
      setTokens([]);
      setRecommendations(nextRecs);
      setSelectedRecId(nextRecs[0]?.id ?? null);
      setSelection(null);
      setPlayheadSec(0);
      setEphemeralDsp(DEFAULT_DSP_PARAMS);
      setCommittedDsp(DEFAULT_DSP_PARAMS);
      setEqResponseCurveDb(null);
      setHistoryTick((v) => v + 1);

      if (useShahabServer) {
        setStatusNotice('فایل نمونه صوتی فارسی بارگذاری شد — در حال استنتاج با موتور شهاب (Zipformer INT8)...');

        const { response, tokens: nextTokens } = await transcribePcmWithShahabLocal({
          pcm: samplePcm,
          sampleRate: loaded.sampleRate,
          trackId: primaryTrack.id,
          speakerName: primaryTrack.speakerLabel || primaryTrack.name || 'گوینده فارسی',
          filename: sampleFile.name,
          decodePolicy: 'BALANCED',
          signal: sampleAbort.signal,
        });

        await refreshShahabRuntimeStatus(false);

        const alignedSampleTokens =
          nextTokens.length > 0
            ? await applyHamtaToAsrTokens({
                audioId: primaryAsset.id,
                pcm: samplePcm,
                sampleRateHz: loaded.sampleRate,
                originalSampleRateHz: primaryAsset.nativeSampleRate,
                shahabTokens: nextTokens,
                transcriptRevisionId: `shahab_sample_${Date.now()}`,
              })
            : nextTokens;
        setTokens(alignedSampleTokens);
        syncWorkflowTranscript(alignedSampleTokens, `رونویسی شهاب روی نمونه صوتی فارسی (${response.transcript.modelId})`);
        workflowRef.current?.setAsrState({
          state: nextTokens.length > 0 ? 'TRANSCRIPTION_COMPLETED' : 'NO_SPEECH_DETECTED',
          modelId: response.transcript.modelId,
          modelVersion: response.transcript.modelVersion,
          message: `رونویسی شهاب و بررسی هم‌ترازی همتا انجام شد (${nextTokens.length} واژه | RTF=${response.metrics.realTimeFactor}).`,
        });
        setStatusNotice(
          `رونویسی موتور شهاب کامل شد (${nextTokens.length} واژه | ${response.transcript.modelId} | RTF=${response.metrics.realTimeFactor})`,
        );
      } else {
        if (!modelManagerRef.current.getSnapshot().initialized) {
          await modelManagerRef.current.initialize();
          syncModelSnapshotToWorkflow();
        }
        if (!modelManagerRef.current.getSnapshot().activeModel) {
          setIsInstallingBrowserModel(true);
          try {
            const installOutcome = await installShenavaRizehInBrowser({
              modelManager: modelManagerRef.current,
              abortSignal: sampleAbort.signal,
              onProgress: (pct) => {
                setBrowserModelInstallPct(pct);
                setStatusNotice(`در حال نصب مدل فارسی در مرورگر (${pct}٪)...`);
              },
            });
            syncModelSnapshotToWorkflow();
            if (!installOutcome.ok) {
              throw new Error(
                installOutcome.errorMessageFa ?? installOutcome.errorMessageEn ?? 'MODEL_NOT_INSTALLED',
              );
            }
          } finally {
            setIsInstallingBrowserModel(false);
            setBrowserModelInstallPct(null);
          }
        }

        browserAdapter = new BrowserOnnxAsrRuntimeAdapter({
          modelManager: modelManagerRef.current,
          memoryBudgetManager: getSharedMemoryBudgetManager(),
          wasmAssetsBasePath: '/ort/',
        });
        const nativeAdapter = new NativeCompanionAsrRuntimeAdapter({
          companionClient: new CompanionWebClient(companionEndpoint),
          memoryBudgetManager: getSharedMemoryBudgetManager(),
        });
        const workflowService = new UnifiedLocalAsrWorkflowService({
          browserAdapter,
          nativeCompanionAdapter: nativeAdapter,
          modelManager: modelManagerRef.current,
        });

        setStatusNotice('فایل نمونه صوتی فارسی بارگذاری شد — در حال رونویسی محلی با ONNX/WASM...');
        const outcome = await workflowService.runTranscription({
          jobId: `sample_asr_${Date.now()}`,
          projectId: loaded.projectName,
          trackId: primaryTrack.id,
          speakerName: primaryTrack.speakerLabel || primaryTrack.name || 'گوینده فارسی',
          sourceAssetId: primaryAsset.id,
          sourceAssetSha256: primaryAsset.contentHash,
          fileName: sampleFile.name,
          sampleRate: loaded.sampleRate,
          totalSamples: samplePcm.length,
          readSourceRange: async (startSample, count) => {
            const safeStart = Math.max(0, Math.min(samplePcm.length, Math.floor(startSample)));
            const safeEnd = Math.max(safeStart, Math.min(samplePcm.length, safeStart + Math.floor(count)));
            return samplePcm.subarray(safeStart, safeEnd);
          },
          preference: 'BROWSER_ONLY',
          requestedCloudMode: false,
          languageHint: 'fa',
          signal: sampleAbort.signal,
          onProgress: (ev) => {
            setStatusNotice(`${ev.messageFa} (${ev.percent}٪)`);
          },
        });

        if (!outcome.ok || !outcome.result) {
          throw new Error(outcome.errorMessageFa ?? outcome.errorMessageEn ?? 'Local ASR failed.');
        }

        const nextTokens = outcome.tokens;
        const alignedSampleTokens =
          nextTokens.length > 0
            ? await applyHamtaToAsrTokens({
                audioId: primaryAsset.id,
                pcm: samplePcm,
                sampleRateHz: loaded.sampleRate,
                originalSampleRateHz: primaryAsset.nativeSampleRate,
                shahabTokens: nextTokens,
                transcriptRevisionId: `shahab_local_${Date.now()}`,
              })
            : nextTokens;
        setTokens(alignedSampleTokens);
        syncWorkflowTranscript(alignedSampleTokens, `رونویسی محلی روی نمونه فارسی (${outcome.result.modelId})`);
        workflowRef.current?.setAsrState({
          state: nextTokens.length > 0 ? 'TRANSCRIPTION_COMPLETED' : 'NO_SPEECH_DETECTED',
          modelId: outcome.result.modelId,
          modelVersion: outcome.result.modelVersion,
          message: `رونویسی محلی انجام شد (${nextTokens.length} واژه | RTF=${outcome.result.realTimeFactor}).`,
        });
        setStatusNotice(
          `رونویسی نمونه فارسی کامل شد (${nextTokens.length} واژه | ${outcome.result.modelId} | RTF=${outcome.result.realTimeFactor})`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      workflowRef.current?.setAsrState({
        state: 'INFERENCE_FAILED',
        message: msg,
      });
      setAsrInlineFeedback({
        kind: 'INFERENCE_ERROR',
        titleFa: 'خطا در اجرای نمونه صوتی محلی',
        messageFa: msg,
      });
      setStatusNotice(`خطا در اجرای نمونه صوتی: ${msg}`);
    } finally {
      await browserAdapter?.dispose().catch(() => {});
      if (activeShahabTranscribeAbortRef.current === sampleAbort) {
        activeShahabTranscribeAbortRef.current = null;
      }
      setIsTranscribingAsr(false);
    }
  };

  const handleRestoreProsodicPunctuation = async () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (tokens.length === 0) return;
    const resolved = await resolveTrackAssetAndPcm(tracks[0]);
    if (!resolved) return;
    const { pcm } = resolved;

    const beforeTokensSnapshot = cloneTokens(tokens);
    const nextTokens = restorePersianProsodicPunctuation(tokens, pcm, project.sampleRate);

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: 'بازسازی علائم نگارشی فارسی از روی آهنگ صدا (F0 Pitch & Pause)',
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: nextTokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });

    setTokens(nextTokens);
    syncWorkflowTranscript(nextTokens, 'بازسازی علائم نگارشی فارسی از روی آهنگ صدا');
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      'علائم نگارشی فارسی (، . ؟) بر اساس مکث‌ها و شیب فرکانس پایه (F0) در لایه نمایشی بازسازی شد.',
    );
  };

  const handleConvertColloquialToFormal = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (tokens.length === 0) return;
    const beforeTokensSnapshot = cloneTokens(tokens);
    const { tokens: nextTokens, convertedCount } = convertTranscriptColloquialToFormal(tokens);

    if (convertedCount === 0) {
      setStatusNotice('تمام واژگان فعلی در لایه نمایشی از قبل به فرم معیار فارسی هستند.');
      return;
    }

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `تبدیل غیرمخرب ${convertedCount} واژه محاوره‌ای به فارسی معیار`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: nextTokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });

    setTokens(nextTokens);
    syncWorkflowTranscript(nextTokens, `تبدیل ${convertedCount} واژه محاوره‌ای به معیار`);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `${convertedCount} واژه/فعل محاوره‌ای در لایه نمایشی به فارسی معیار تبدیل شد (با حفظ متن خام ASR و زمان‌بندی).`,
    );
  };

  const handleNormalizeNumbersAndCompounds = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (tokens.length === 0) return;
    const beforeTokensSnapshot = cloneTokens(tokens);
    const { tokens: nextTokens, updatedCount } = normalizeNumbersAndCompoundsInTranscript(tokens);

    if (updatedCount === 0) {
      setStatusNotice('اعداد، مبالغ و ترکیبات نیم‌فاصله در لایه نمایشی از قبل استاندارد هستند.');
      return;
    }

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `اصلاح اعداد و نیم‌فاصله ترکیبات فارسی (${updatedCount} مورد)`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: nextTokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });

    setTokens(nextTokens);
    syncWorkflowTranscript(nextTokens, `اصلاح اعداد و نیم‌فاصله ترکیبات (${updatedCount} مورد)`);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `اصلاح اعداد، مبالغ و ترکیبات دووجهی/نیم‌فاصله روی ${updatedCount} بخش انجام شد.`,
    );
  };

  const handleRedactSelectedWords = (
    selectedTokenIds: string[],
    maskMode: AudioRedactionMaskMode,
  ): boolean => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return false;
    }
    if (selectedTokenIds.length === 0) return false;
    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    const beforeTokensSnapshot = cloneTokens(tokens);
    const beforePcmSourcesSnapshot = { ...project.pcmSources };
    const beforeAssetsSnapshot = { ...project.assets };
    const updatedPcmSources = { ...project.pcmSources };
    const updatedAssets = { ...project.assets };
    let currentTokens = cloneTokens(tokens);
    let totalRedacted = 0;

    for (const trk of tracks) {
      const trkTokenIds = selectedTokenIds.filter((id) =>
        currentTokens.some((tok) => tok.id === id && tok.trackId === trk.id),
      );
      if (trkTokenIds.length === 0) continue;
      const assetId = getTrackPrimaryAssetId(trk);
      const pcm = assetId ? updatedPcmSources[assetId] : undefined;
      const asset = assetId ? updatedAssets[assetId] : undefined;
      if (!assetId || !pcm || !asset) continue;

      const res = redactSelectedTokensInAudioAndTranscript({
        pcm,
        roomToneSample: asset.acousticProfile.roomToneSample,
        sampleRate: project.sampleRate,
        tokens: currentTokens,
        selectedTokenIds: trkTokenIds,
        mode: maskMode,
      });
      updatedPcmSources[assetId] = res.redactedPcm;
      // Working PCM mirror only — never rebind import contentHash (soft-delete source identity).
      updatedAssets[assetId] = preserveImportSourceIdentityOnAsset(asset, {
        peakPyramid: buildPeakPyramid(assetId, [res.redactedPcm], project.sampleRate),
      });
      currentTokens = res.updatedTokens;
      totalRedacted += res.redactedCount;
    }

    if (totalRedacted === 0) return false;

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `پوشش صوتی امنیتی (${maskMode === 'BROADCAST_BLEEP_1KHZ' ? 'بوق ۱ کیلوهرتز' : 'مات‌سازی فرکانس پایین'}) روی ${totalRedacted} واژه`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: currentTokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
      beforePcmSources: beforePcmSourcesSnapshot,
      afterPcmSources: updatedPcmSources,
      beforeAssets: beforeAssetsSnapshot,
      afterAssets: updatedAssets,
    });

    setProject((prev) => ({
      ...prev,
      pcmSources: updatedPcmSources,
      assets: updatedAssets,
    }));
    setTokens(currentTokens);
    syncWorkflowTranscript(currentTokens, `پوشش صوتی امنیتی روی ${totalRedacted} واژه`);
    persistDirtyCheckpointForCurrentState(tracks);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `پوشش صوتی (${
        maskMode === 'BROADCAST_BLEEP_1KHZ'
          ? 'بوق استاندارد پخش ۱kHz'
          : 'فیلتر مات‌سازی صدا (210Hz Low-Pass)'
      }) با شیب ۱۵ms روی ${totalRedacted} واژه اعمال شد.`,
    );
    return true;
  };

  const handleApplySpectralWienerDenoise = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    const beforePcmSourcesSnapshot = { ...project.pcmSources };
    const beforeAssetsSnapshot = { ...project.assets };
    const updatedPcmSources = { ...project.pcmSources };
    const updatedAssets = { ...project.assets };
    let avgFloorDropDb = 0;
    let count = 0;

    for (const [assetId, pcm] of Object.entries(updatedPcmSources)) {
      const asset = updatedAssets[assetId];
      if (!pcm || !asset) continue;
      const denoised = applySpectralWienerDenoiseToPcm({
        pcm,
        roomToneSample: asset.acousticProfile.roomToneSample,
      });
      updatedPcmSources[assetId] = denoised.denoisedPcm;
      // Working PCM mirror only — never rebind import contentHash (soft-delete source identity).
      updatedAssets[assetId] = preserveImportSourceIdentityOnAsset(asset, {
        peakPyramid: buildPeakPyramid(assetId, [denoised.denoisedPcm], project.sampleRate),
      });
      avgFloorDropDb += Math.max(0.5, denoised.beforeRmsDb - denoised.afterRmsDb);
      count++;
    }

    if (count === 0) return;
    const meanSnrGain = (avgFloorDropDb / count).toFixed(1);

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `حذف نویز طیفی تطبیقی Wiener (-${meanSnrGain} dB)`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: tokens,
      afterTokens: tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
      beforePcmSources: beforePcmSourcesSnapshot,
      afterPcmSources: updatedPcmSources,
      beforeAssets: beforeAssetsSnapshot,
      afterAssets: updatedAssets,
    });

    setProject((prev) => ({
      ...prev,
      pcmSources: updatedPcmSources,
      assets: updatedAssets,
    }));
    persistDirtyCheckpointForCurrentState(tracks);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `حذف نویز طیفی تطبیقی (Decision-Directed Wiener Denoiser) روی تمام ترک‌ها اعمال شد (کاهش کف نویز: -${meanSnrGain} dB).`,
    );
  };

  const prosodyAndChaptersReport = useMemo(() => {
    const primaryTrack = tracks[0];
    const primaryAssetId = getTrackPrimaryAssetId(primaryTrack, project.pcmSources);
    const pcm = primaryAssetId ? project.pcmSources[primaryAssetId] : undefined;
    if (!pcm || tokens.length === 0) return null;
    return analyzeTranscriptProsodyAndChapters({
      tokens,
      pcm,
      sampleRate: project.sampleRate,
    });
  }, [tokens, tracks, project.pcmSources, project.sampleRate]);

  const handleApplyCustomLexicon = (customVocabularyCsv: string) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (tokens.length === 0) return;
    const beforeTokensSnapshot = cloneTokens(tokens);
    const { tokens: nextTokens, correctedCount } =
      applyCustomLexiconAndPhoneticCorrections({
        tokens,
        customVocabularyCsv,
      });

    if (correctedCount === 0) {
      setStatusNotice(
        'واژه‌نامه اختصاصی ثبت شد؛ تمامی واژگان فعلی با املای استاندارد واژه‌نامه منطبق هستند.',
      );
      return;
    }

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `اصلاح هم‌آواها با واژه‌نامه اختصاصی (${correctedCount} واژه)`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: nextTokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });

    setTokens(nextTokens);
    syncWorkflowTranscript(nextTokens, `اصلاح هم‌آواها با واژه‌نامه اختصاصی (${correctedCount} واژه)`);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `واژه‌نامه اختصاصی اعمال شد: ${correctedCount} واژه هم‌آوا/تخصصی به املای استاندارد اصلاح گردید.`,
    );
  };

  const handleOptimizeTrilingualAsr = async (nextMode: EnglishScriptRenderMode) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (tokens.length === 0) return;
    const resolved = await resolveTrackAssetAndPcm(tracks[0]);
    if (!resolved) return;
    const { pcm } = resolved;

    const beforeTokensSnapshot = cloneTokens(tokens);
    const report = optimizeAndAnalyzeTrilingualAsrTranscript({
      tokens,
      pcm,
      sampleRate: project.sampleRate,
      englishRenderMode: nextMode,
      preserveArabicOrthography: true,
    });

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `بهینه‌سازی سه‌زبانه ASR (FA:${report.stats.persianCount} · EN:${report.stats.englishCount} · AR:${report.stats.arabicCount})`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: report.tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });

    setEnglishRenderMode(nextMode);
    setTokens(report.tokens);
    syncWorkflowTranscript(report.tokens, `بهینه‌سازی سه‌زبانه ASR (${nextMode})`);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `موتور سه‌زبانه ASR (فارسی/انگلیسی/عربی) و بازامتیازدهی هم‌آواها اجرا شد: ${report.stats.persianCount} واژه فارسی، ${report.stats.englishCount} واژه انگلیسی (${
        nextMode === 'LATIN_TECHNICAL' ? 'نگارش Latin' : 'نگارش فارسی'
      }) و ${report.stats.arabicCount} واژه عربی شناسایی شد (اطمینان کالیبره‌شده Platt: ${(
        report.stats.meanCalibratedConfidence * 100
      ).toFixed(1)}٪).`,
    );
  };

  const handleWsolaTimeStretchSelectedWords = (
    selectedTokenIds: string[],
    tempoRatio: number,
  ): boolean => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return false;
    }
    if (selectedTokenIds.length === 0) return false;
    const firstTok = tokens.find((t) => selectedTokenIds.includes(t.id));
    if (!firstTok) return false;
    const targetTrack = tracks.find((t) => t.id === firstTok.trackId);
    const assetId = getTrackPrimaryAssetId(targetTrack);
    const pcm = assetId ? project.pcmSources[assetId] : undefined;
    const asset = assetId ? project.assets[assetId] : undefined;
    if (!targetTrack || !assetId || !pcm || !asset) return false;

    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    const beforeTracksSnapshot = cloneTracks(tracks);
    const beforeTokensSnapshot = cloneTokens(tokens);
    const beforePcmSourcesSnapshot = { ...project.pcmSources };
    const beforeAssetsSnapshot = { ...project.assets };

    const stretched = applyWsolaTimeStretchToSelectedTokens({
      pcm,
      sampleRate: project.sampleRate,
      tokens,
      tracks,
      targetTrackId: targetTrack.id,
      selectedTokenIds,
      tempoRatio,
    });

    const updatedPcmSources = {
      ...project.pcmSources,
      [assetId]: stretched.stretchedPcm,
    };
    const updatedAssets = {
      ...project.assets,
      [assetId]: preserveImportSourceIdentityOnAsset(asset, {
        exactSampleCount: stretched.stretchedPcm.length,
        durationFlicks: secondsToFlicks(stretched.stretchedPcm.length / project.sampleRate),
        peakPyramid: buildPeakPyramid(
          assetId,
          [stretched.stretchedPcm],
          project.sampleRate,
        ),
      }),
    };

    const beforeSoftDeleteDecisions = cloneWordDeletionDecisions(wordDeletionDecisions);
    const rebased = rebaseSoftDeleteDecisionsToTokenSources({
      decisions: beforeSoftDeleteDecisions,
      tokens: stretched.updatedTokens,
    });
    const afterSoftDeleteDecisions = rebased.changed
      ? rebased.decisions
      : beforeSoftDeleteDecisions;
    let afterSoftDeleteSnapshotDigest = wordDeletionSnapshotDigest ?? undefined;
    if (rebased.changed) {
      wordDeletionServiceRef.current?.replaceDecisions(afterSoftDeleteDecisions);
      try {
        const snapshot = wordDeletionServiceRef.current?.createSnapshot(
          stretched.updatedTokens,
        );
        if (snapshot) {
          setWordDeletionSnapshot(snapshot);
          setWordDeletionSnapshotId(snapshot.snapshotId);
          setWordDeletionSnapshotDigest(snapshot.integrityDigest);
          afterSoftDeleteSnapshotDigest = snapshot.integrityDigest;
        }
      } catch {
        // Decisions rebased even if snapshot rebuild fails.
      }
      setWordDeletionDecisions([...afterSoftDeleteDecisions]);
    }

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `تغییر سرعت بیان بدون تغییر زیر و بمی (WSOLA ${tempoRatio}x)`,
      beforeTracks: beforeTracksSnapshot,
      afterTracks: stretched.updatedTracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: stretched.updatedTokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
      beforePcmSources: beforePcmSourcesSnapshot,
      afterPcmSources: updatedPcmSources,
      beforeAssets: beforeAssetsSnapshot,
      afterAssets: updatedAssets,
      beforeWordDeletionDecisions: beforeSoftDeleteDecisions,
      afterWordDeletionDecisions: [...afterSoftDeleteDecisions],
      beforeWordDeletionSnapshotDigest: wordDeletionSnapshotDigest ?? undefined,
      afterWordDeletionSnapshotDigest: afterSoftDeleteSnapshotDigest,
    });

    setProject((prev) => ({
      ...prev,
      pcmSources: updatedPcmSources,
      assets: updatedAssets,
    }));
    setTracks(stretched.updatedTracks);
    setTokens(stretched.updatedTokens);
    syncWorkflowTranscript(
      stretched.updatedTokens,
      `کشش زمانی WSOLA (${tempoRatio}x)`,
      { targetTracks: stretched.updatedTracks },
    );
    persistDirtyCheckpointForCurrentState(stretched.updatedTracks);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `کشش/فشرده‌سازی زمانی بدون تغییر زیر و بمی صدا (WSOLA ${tempoRatio}x) روی واژگان انتخاب‌شده اعمال شد (تغییر زمان: ${
        stretched.deltaDurationSec >= 0 ? '+' : ''
      }${stretched.deltaDurationSec}s).`,
    );
    return true;
  };

  const acousticAdvisor = useMemo(() => {
    const primaryTrack = tracks[0];
    const primaryAssetId = getTrackPrimaryAssetId(primaryTrack, project.pcmSources);
    const pcm = primaryAssetId ? project.pcmSources[primaryAssetId] : undefined;
    const asset = primaryAssetId ? project.assets[primaryAssetId] : undefined;
    if (!pcm || !asset) return null;
    return analyzeStudioRecordingAcoustics({
      pcm,
      roomToneSample: asset.acousticProfile.roomToneSample,
      sampleRate: project.sampleRate,
    });
  }, [tracks, project.pcmSources, project.assets, project.sampleRate]);

  const handleApplyAcousticAdvisorPreset = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (!acousticAdvisor) return;
    const beforeDspSnapshot = { ...committedDsp };
    const nextDsp = acousticAdvisor.recommendedDsp;
    setEphemeralDsp(nextDsp);
    setCommittedDsp(nextDsp);
    setIsGestureActive(false);

    historyRef.current.commitTransaction({
      coalescingKey: 'dsp-acoustic-advisor',
      type: 'dsp-parameter-change',
      description: `کالیبراسیون خودکار DSP بر اساس مشاور آکوستیک (HPF ${nextDsp.highPassHz}Hz · Comp ${nextDsp.compressorThresholdDb}dB)`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: tokens,
      afterTokens: tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
      beforeDsp: beforeDspSnapshot,
      afterDsp: { ...nextDsp },
    });
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `کالیبراسیون خودکار DSP اعمال شد: فیلتر بالاگذر ${nextDsp.highPassHz}Hz، کمپرسور ${nextDsp.compressorThresholdDb}dB (${nextDsp.compressorRatio}:1) و گیت ${nextDsp.noiseGateThresholdDb}dB (SNR فعلی: ${acousticAdvisor.report.signalToNoiseRatioDb}dB).`,
    );
  };

  const phaseDiagnostic = useMemo(() => {
    const pcmList = Object.values(project.pcmSources);
    if (pcmList.length < 2) return null;
    return analyzeMultiTrackPhaseCompatibility({
      pcmA: pcmList[0],
      pcmB: pcmList[1],
      sampleRate: project.sampleRate,
    });
  }, [project.pcmSources, project.sampleRate]);

  const handleApply8BandPersianVoiceEq = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    const beforePcmSourcesSnapshot = { ...project.pcmSources };
    const beforeAssetsSnapshot = { ...project.assets };
    const updatedPcmSources = { ...project.pcmSources };
    const updatedAssets = { ...project.assets };
    let latestCurve: { freqHz: number; gainDb: number }[] | null = null;
    let processedTracks = 0;

    for (const [assetId, pcm] of Object.entries(updatedPcmSources)) {
      const asset = updatedAssets[assetId];
      if (!pcm || !asset) continue;
      const res = applyPersianVoice8BandEqToPcm({
        pcm,
        sampleRate: project.sampleRate,
      });
      updatedPcmSources[assetId] = res.eqPcm;
      updatedAssets[assetId] = preserveImportSourceIdentityOnAsset(asset, {
        peakPyramid: buildPeakPyramid(assetId, [res.eqPcm], project.sampleRate),
      });
      latestCurve = res.responseCurveDb;
      processedTracks++;
    }

    if (processedTracks === 0) return;

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: 'اکوالایزر پارامتریک ۸ بانده ویژه کلام فارسی',
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: tokens,
      afterTokens: tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
      beforePcmSources: beforePcmSourcesSnapshot,
      afterPcmSources: updatedPcmSources,
      beforeAssets: beforeAssetsSnapshot,
      afterAssets: updatedAssets,
      beforeEqResponseCurveDb: eqResponseCurveDb,
      afterEqResponseCurveDb: latestCurve,
    });

    setProject((prev) => ({
      ...prev,
      pcmSources: updatedPcmSources,
      assets: updatedAssets,
    }));
    setEqResponseCurveDb(latestCurve);
    persistDirtyCheckpointForCurrentState(tracks);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      'اکوالایزر پارامتریک ۸ بانده ویژه کلام فارسی (حذف هام ۵۰Hz، شفافیت همخوان ۳.۲kHz و مهار صفیر ۶.۵kHz) اعمال شد.',
    );
  };

  const handlePunchInSpectralMatchSelectedWords = (selectedTokenIds: string[]): boolean => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return false;
    }
    if (selectedTokenIds.length === 0) return false;
    const firstTok = tokens.find((t) => selectedTokenIds.includes(t.id));
    if (!firstTok) return false;
    const targetTrack = tracks.find((t) => t.id === firstTok.trackId);
    const assetId = getTrackPrimaryAssetId(targetTrack);
    const pcm = assetId ? project.pcmSources[assetId] : undefined;
    const asset = assetId ? project.assets[assetId] : undefined;
    if (!targetTrack || !assetId || !pcm || !asset) return false;

    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    const beforeTokensSnapshot = cloneTokens(tokens);
    const beforePcmSourcesSnapshot = { ...project.pcmSources };
    const beforeAssetsSnapshot = { ...project.assets };
    const res = applyPunchInSpectralMatchAndWatermarkToSelectedTokens({
      pcm,
      roomToneSample: asset.acousticProfile.roomToneSample,
      sampleRate: project.sampleRate,
      tokens,
      selectedTokenIds,
    });

    const updatedPcmSources = {
      ...project.pcmSources,
      [assetId]: res.matchedPcm,
    };
    const updatedAssets = {
      ...project.assets,
      [assetId]: preserveImportSourceIdentityOnAsset(asset, {
        peakPyramid: buildPeakPyramid(assetId, [res.matchedPcm], project.sampleRate),
      }),
    };

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `تطبیق طیفی ۴ بانده و واترمارک ۱۹kHz BPSK روی ${selectedTokenIds.length} واژه`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: res.updatedTokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
      beforePcmSources: beforePcmSourcesSnapshot,
      afterPcmSources: updatedPcmSources,
      beforeAssets: beforeAssetsSnapshot,
      afterAssets: updatedAssets,
    });

    setProject((prev) => ({
      ...prev,
      pcmSources: updatedPcmSources,
      assets: updatedAssets,
    }));
    setTokens(res.updatedTokens);
    syncWorkflowTranscript(res.updatedTokens, `تطبیق طیفی ۴ بانده روی ${selectedTokenIds.length} واژه`);
    persistDirtyCheckpointForCurrentState(tracks);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `تطبیق طیفی ۴ بانده (4-Band Spectral EQ Match) با رنگ صدای استودیو و درج واترمارک اصالت ۱۹kHz BPSK روی ${selectedTokenIds.length} واژه انجام شد (تأیید واترمارک: ${
        res.isWatermarked ? 'معتبر ✓' : 'نامشخص'
      }).`,
    );
    return true;
  };

  const handleSoftenBreathsAndCoughs = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    const beforePcmSourcesSnapshot = { ...project.pcmSources };
    const beforeAssetsSnapshot = { ...project.assets };
    const updatedPcmSources = { ...project.pcmSources };
    const updatedAssets = { ...project.assets };
    let totalBreaths = 0;
    let totalCoughs = 0;
    let processedCount = 0;

    for (const trk of tracks) {
      const assetId = getTrackPrimaryAssetId(trk);
      const pcm = assetId ? updatedPcmSources[assetId] : undefined;
      const asset = assetId ? updatedAssets[assetId] : undefined;
      if (!assetId || !pcm || !asset) continue;

      const res = attenuateBreathsAndCoughsInAudio({
        pcm,
        roomToneSample: asset.acousticProfile.roomToneSample,
        sampleRate: project.sampleRate,
        tokens,
        trackId: trk.id,
      });

      updatedPcmSources[assetId] = res.processedPcm;
      updatedAssets[assetId] = preserveImportSourceIdentityOnAsset(asset, {
        peakPyramid: buildPeakPyramid(
          assetId,
          [res.processedPcm],
          project.sampleRate,
        ),
      });
      totalBreaths += res.attenuatedBreathCount;
      totalCoughs += res.suppressedCoughCount;
      processedCount++;
    }

    if (processedCount === 0) return;

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: `کنترل تنفس و سرفه (${totalBreaths} نفس · ${totalCoughs} سرفه)`,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: tokens,
      afterTokens: tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
      beforePcmSources: beforePcmSourcesSnapshot,
      afterPcmSources: updatedPcmSources,
      beforeAssets: beforeAssetsSnapshot,
      afterAssets: updatedAssets,
    });

    setProject((prev) => ({
      ...prev,
      pcmSources: updatedPcmSources,
      assets: updatedAssets,
    }));
    persistDirtyCheckpointForCurrentState(tracks);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `کنترل غیرکلامی تنفس و سرفه اعمال شد: ${totalBreaths} نفس پیش از جمله با شیب ۱۵ms به میزان -10dB نرم‌سازی شد${
        totalCoughs > 0 ? ` و ${totalCoughs} سرفه با Room Tone جایگزین گردید` : ''
      }.`,
    );
  };

  const handleScanMultiTrackCrosstalk = () => {
    const res = analyzeMultiTrackCrosstalkAndDiarization({
      tracks,
      pcmSources: project.pcmSources,
      sampleRate: project.sampleRate,
      existingRecommendations: recommendations,
    });
    setRecommendations(res.recommendations);
    setStatusNotice(
      `تفکیک چندگوینده و نشت میکروفون (Normalized Cross-Correlation): ${res.primarySpeechSegments} قطعه گفتار اصلی، ${res.overlappingSegments} هم‌پوشانی هم‌زمان و ${res.micBleedSegments} قطعه نشت صدا شناسایی شد.`,
    );
  };

  const handleBatchAcceptAllSafe = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    const beforeTracksSnapshot = cloneTracks(tracks);
    const beforeTokensSnapshot = cloneTokens(tokens);
    const beforeRecsSnapshot = cloneRecommendations(recommendations);

    const batchResult = applyBatchRecommendationsAtomically({
      tracks,
      tokens,
      recommendations,
      pcmSources: project.pcmSources,
      sampleRate: project.sampleRate,
    });

    if (batchResult.appliedCount === 0) {
      setStatusNotice('هیچ پیشنهاد ایمنی برای پاک‌سازی دسته‌ای در انتظار نیست.');
      return;
    }

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'sync-locked-ripple-cut',
      description: `پاک‌سازی هوشمند دسته‌ای (${batchResult.appliedCount} تپق/مکث/نشت صدا)`,
      beforeTracks: beforeTracksSnapshot,
      afterTracks: batchResult.tracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: batchResult.tokens,
      beforeRecommendations: beforeRecsSnapshot,
      afterRecommendations: batchResult.recommendations,
    });

    setTracks(batchResult.tracks);
    setTokens(batchResult.tokens);
    syncWorkflowTranscript(
      batchResult.tokens,
      `پاک‌سازی هوشمند دسته‌ای (${batchResult.appliedCount} مورد)`,
      { targetTracks: batchResult.tracks },
    );
    setRecommendations(batchResult.recommendations);
    persistDirtyCheckpointForCurrentState(batchResult.tracks);
    clampPlaybackAndSelectionToTracks(batchResult.tracks);
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `پاک‌سازی دسته‌ای انجام شد: ${batchResult.appliedCount} مورد (${batchResult.rippleCutCount} برش زمانی و ${batchResult.roomToneCount} جایگزینی Room Tone) در یک تراکنش واحد اعمال شد.`,
    );
  };

  const handleRescanDeepDisfluencies = () => {
    let updatedRecs = cloneRecommendations(recommendations);
    let addedTotal = 0;

    for (const trk of tracks) {
      const assetId = getTrackPrimaryAssetId(trk);
      const pcm = assetId ? project.pcmSources[assetId] : undefined;
      if (!pcm) continue;
      const beforeLen = updatedRecs.length;
      updatedRecs = analyzeDeepPersianDisfluenciesAndRetakes({
        tokens,
        pcm,
        sampleRate: project.sampleRate,
        trackId: trk.id,
        existingRecommendations: updatedRecs,
      });
      addedTotal += updatedRecs.length - beforeLen;
    }

    setRecommendations(updatedRecs);
    setStatusNotice(
      addedTotal > 0
        ? `اسکن عمیق تپق، مکث میانی و تکرار معنایی انجام شد: ${addedTotal} پیشنهاد جدید به لیست اضافه شد.`
        : 'اسکن عمیق انجام شد: تمام تپق‌ها، مکث‌ها و تکرارهای معنایی فعلی در لیست پیشنهادها پوشش داده شده‌اند.',
    );
  };

  const handleRecordStudioMicTake = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    const { pcm, defaultScript } = buildSyntheticMicRecordingPcm(48_000);
    const recordedProject = ingestRecordedPcmTake({
      pcm,
      sampleRate: 48_000,
      takeName: 'Mic_Studio_Take_48k.wav',
      transcriptHint: defaultScript,
    });

    projectResourceLeaseRef.current.replaceWith(recordedProject.runtimeResourceLease ?? null);
    setProject(recordedProject);
    advanceProjectSession();
    setTracks(cloneTracks(recordedProject.tracks));
    setTokens(cloneTokens(recordedProject.tokens));
    setRecommendations(cloneRecommendations(recordedProject.recommendations));
    setSelectedRecId(recordedProject.recommendations[0]?.id ?? null);
    setSelection(null);
    setPlayheadSec(0);
    setLoopSelection(globalSettings.playback.loopEnabledByDefault);
    if (globalSettings.workspace.resetZoomOnProjectOpen) {
      setZoom(1);
    }
    setAsrInlineFeedback(null);
    setActiveFailure(null);
    setEphemeralDsp(DEFAULT_DSP_PARAMS);
    setCommittedDsp(DEFAULT_DSP_PARAMS);
    setEqResponseCurveDb(null);
    setDetectedSyncOffsetMs(0);
    setDetectedClockDriftPpm(0);
    historyRef.current = new TimelineHistoryManager();
    setHistoryTick((v) => v + 1);
    setStatusNotice(
      `برداشت صوتی استودیو ضبط و هم‌ترازی آوایی شد: ${recordedProject.tokens.length} واژه فارسی و ${recordedProject.recommendations.length} پیشنهاد تپق/مکث استخراج گردید.`,
    );
  };

  const handleRejectRecommendation = (id: string) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    setRecommendations((prev) =>
      prev.map((r) => (r.id === id ? { ...r, status: 'Rejected' } : r)),
    );
  };

  const handleNudgeBoundary = (id: string, deltaMs: number) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    const deltaFlicks = msToFlicks(deltaMs);
    setRecommendations((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const nextStart = Math.max(0, r.boundary.snappedRange.startFlicks + deltaFlicks);
        if (nextStart >= r.boundary.snappedRange.endFlicks - msToFlicks(120)) return r;
        const nextRange = {
          startFlicks: nextStart,
          endFlicks: r.boundary.snappedRange.endFlicks,
        };
        return {
          ...r,
          range: nextRange,
          boundary: {
            ...r.boundary,
            snappedRange: nextRange,
            rmsValleyShiftMs: r.boundary.rmsValleyShiftMs + deltaMs,
          },
        };
      }),
    );
  };

  const persistTimelineHistory = () => {
    if (!activePersistedProjectId) return;
    void projectLibraryStore.saveProjectHistory(activePersistedProjectId, {
      schemaVersion: '1.0.0',
      projectId: activePersistedProjectId,
      revision: activeEditRevisionRef.current,
      undo: historyRef.current.getUndoStack(),
      redo: historyRef.current.getRedoStack(),
      updatedAtMs: Date.now(),
    }).catch(() => {
      setStatusNotice('تاریخچهٔ Undo/Redo به‌طور موقت ذخیره نشد؛ وضعیت فعلی پروژه حفظ می‌شود.');
    });
  };

  const handleUndo = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    const tx = historyRef.current.undo();
    if (!tx) return;
    if (tx.wordDeletionOperationId) {
      const undoResult = wordDeletionServiceRef.current?.undo(tokens);
      if (undoResult?.ok) {
        setWordDeletionDecisions(wordDeletionServiceRef.current?.getDecisions() ?? []);
        setWordDeletionSnapshotDigest(undoResult.snapshot.integrityDigest);
        setWordDeletionSnapshotId(undoResult.snapshot.snapshotId);
        setWordDeletionSnapshot(undoResult.snapshot);
      }
    } else if (tx.beforeWordDeletionDecisions) {
      const restoredDecisions = cloneWordDeletionDecisions(
        tx.beforeWordDeletionDecisions as WordDeletionDecision[],
      );
      wordDeletionServiceRef.current?.replaceDecisions(restoredDecisions);
      setWordDeletionDecisions(restoredDecisions);
      if (tx.beforeWordDeletionSnapshotDigest !== undefined) {
        setWordDeletionSnapshotDigest(tx.beforeWordDeletionSnapshotDigest ?? null);
      }
      if (tx.beforeTokens) {
        try {
          const snapshot = wordDeletionServiceRef.current?.createSnapshot(tx.beforeTokens);
          if (snapshot) {
            setWordDeletionSnapshot(snapshot);
            setWordDeletionSnapshotId(snapshot.snapshotId);
            setWordDeletionSnapshotDigest(snapshot.integrityDigest);
          }
        } catch {
          setWordDeletionSnapshot(null);
          setWordDeletionSnapshotId(null);
        }
      }
    }
    transportRef.current?.stop();
    setIsPlaying(false);
    const restoredTracks = cloneTracks(tx.beforeTracks);
    setTracks(restoredTracks);
    if (tx.beforeTokens) {
      const restoredTokens = cloneTokens(tx.beforeTokens);
      setTokens(restoredTokens);
      syncWorkflowTranscript(restoredTokens, `Undo: ${tx.description}`, {
        targetTracks: restoredTracks,
      });
    }
    if (tx.beforeRecommendations) {
      setRecommendations(cloneRecommendations(tx.beforeRecommendations));
    } else if (tx.affectedRecommendationId) {
      setRecommendations((prev) =>
        prev.map((r) =>
          r.id === tx.affectedRecommendationId ? { ...r, status: 'Pending' } : r,
        ),
      );
    }
    if (tx.beforeDsp) {
      setEphemeralDsp({ ...tx.beforeDsp });
      setCommittedDsp({ ...tx.beforeDsp });
      setIsGestureActive(false);
    }
    if (tx.beforePcmSources || tx.beforeAssets) {
      setProject((prev) => ({
        ...prev,
        pcmSources: tx.beforePcmSources ? { ...tx.beforePcmSources } : prev.pcmSources,
        assets: tx.beforeAssets ? { ...tx.beforeAssets } : prev.assets,
      }));
    }
    if (tx.beforeEqResponseCurveDb !== undefined) {
      setEqResponseCurveDb(tx.beforeEqResponseCurveDb);
    }
    persistDirtyCheckpointForCurrentState(restoredTracks);
    clampPlaybackAndSelectionToTracks(restoredTracks);
    setHistoryTick((v) => v + 1);
    persistTimelineHistory();
    setStatusNotice(`تراکنش «${tx.description}» بازگردانی شد (Undo).`);
  };

  const handleRedo = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    const tx = historyRef.current.redo();
    if (!tx) return;
    if (tx.wordDeletionOperationId) {
      const redoResult = wordDeletionServiceRef.current?.redo(tokens);
      if (redoResult?.ok) {
        setWordDeletionDecisions(wordDeletionServiceRef.current?.getDecisions() ?? []);
        setWordDeletionSnapshotDigest(redoResult.snapshot.integrityDigest);
        setWordDeletionSnapshotId(redoResult.snapshot.snapshotId);
        setWordDeletionSnapshot(redoResult.snapshot);
      }
    } else if (tx.afterWordDeletionDecisions) {
      const restoredDecisions = cloneWordDeletionDecisions(
        tx.afterWordDeletionDecisions as WordDeletionDecision[],
      );
      wordDeletionServiceRef.current?.replaceDecisions(restoredDecisions);
      setWordDeletionDecisions(restoredDecisions);
      if (tx.afterWordDeletionSnapshotDigest !== undefined) {
        setWordDeletionSnapshotDigest(tx.afterWordDeletionSnapshotDigest ?? null);
      }
      if (tx.afterTokens) {
        try {
          const snapshot = wordDeletionServiceRef.current?.createSnapshot(tx.afterTokens);
          if (snapshot) {
            setWordDeletionSnapshot(snapshot);
            setWordDeletionSnapshotId(snapshot.snapshotId);
            setWordDeletionSnapshotDigest(snapshot.integrityDigest);
          }
        } catch {
          setWordDeletionSnapshot(null);
          setWordDeletionSnapshotId(null);
        }
      }
    }
    transportRef.current?.stop();
    setIsPlaying(false);
    const restoredTracks = cloneTracks(tx.afterTracks);
    setTracks(restoredTracks);
    if (tx.afterTokens) {
      const restoredTokens = cloneTokens(tx.afterTokens);
      setTokens(restoredTokens);
      syncWorkflowTranscript(restoredTokens, `Redo: ${tx.description}`, {
        targetTracks: restoredTracks,
      });
    }
    if (tx.afterRecommendations) {
      setRecommendations(cloneRecommendations(tx.afterRecommendations));
    } else if (tx.affectedRecommendationId) {
      setRecommendations((prev) =>
        prev.map((r) =>
          r.id === tx.affectedRecommendationId ? { ...r, status: 'Accepted' } : r,
        ),
      );
    }
    if (tx.afterDsp) {
      setEphemeralDsp({ ...tx.afterDsp });
      setCommittedDsp({ ...tx.afterDsp });
      setIsGestureActive(false);
    }
    if (tx.afterPcmSources || tx.afterAssets) {
      setProject((prev) => ({
        ...prev,
        pcmSources: tx.afterPcmSources ? { ...tx.afterPcmSources } : prev.pcmSources,
        assets: tx.afterAssets ? { ...tx.afterAssets } : prev.assets,
      }));
    }
    if (tx.afterEqResponseCurveDb !== undefined) {
      setEqResponseCurveDb(tx.afterEqResponseCurveDb);
    }
    persistDirtyCheckpointForCurrentState(restoredTracks);
    clampPlaybackAndSelectionToTracks(restoredTracks);
    setHistoryTick((v) => v + 1);
    persistTimelineHistory();
    setStatusNotice(`تراکنش «${tx.description}» دوباره اعمال شد (Redo).`);
  };

  const handleEphemeralDspChange = (next: EphemeralDspParams) => {
    setIsGestureActive(true);
    setEphemeralDsp(next);
  };

  const handleCommitDspGesture = (coalescingKey: string, labelFa: string) => {
    setIsGestureActive(false);
    if (isReadOnlyLocked) {
      setEphemeralDsp(committedDsp);
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (JSON.stringify(ephemeralDsp) === JSON.stringify(committedDsp)) return;
    const beforeDspSnapshot = { ...committedDsp };
    const afterDspSnapshot = { ...ephemeralDsp };
    setCommittedDsp(afterDspSnapshot);
    historyRef.current.commitTransaction({
      coalescingKey,
      type: 'dsp-parameter-change',
      description: labelFa,
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: tokens,
      afterTokens: tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
      beforeDsp: beforeDspSnapshot,
      afterDsp: afterDspSnapshot,
    });
    setHistoryTick((v) => v + 1);
    resyncActivePlayback({ dspParams: afterDspSnapshot });
  };

  const handleResetDsp = () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (JSON.stringify(committedDsp) === JSON.stringify(DEFAULT_DSP_PARAMS)) {
      setEphemeralDsp(DEFAULT_DSP_PARAMS);
      setIsGestureActive(false);
      return;
    }
    const beforeDspSnapshot = { ...committedDsp };
    const nextDsp = { ...DEFAULT_DSP_PARAMS };
    setEphemeralDsp(nextDsp);
    setCommittedDsp(nextDsp);
    setIsGestureActive(false);
    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'dsp-parameter-change',
      description: 'بازنشانی تنظیمات DSP به مقادیر پیش‌فرض',
      beforeTracks: tracks,
      afterTracks: tracks,
      beforeTokens: tokens,
      afterTokens: tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
      beforeDsp: beforeDspSnapshot,
      afterDsp: nextDsp,
    });
    setHistoryTick((v) => v + 1);
    resyncActivePlayback({ dspParams: nextDsp });
    setStatusNotice('تنظیمات DSP به مقادیر پیش‌فرض بازنشانی شد (قابل بازگردانی با Undo).');
  };

  const handleToggleTrackMute = (trackId: string) => {
    const nextTracks = tracks.map((t) => (t.id === trackId ? { ...t, muted: !t.muted } : t));
    setTracks(nextTracks);
    resyncActivePlayback({ tracks: nextTracks });
  };

  const handleToggleTrackSolo = (trackId: string) => {
    const nextTracks = tracks.map((t) => (t.id === trackId ? { ...t, solo: !t.solo } : t));
    setTracks(nextTracks);
    resyncActivePlayback({ tracks: nextTracks });
  };

  const applySyncedTrackTimelineShiftMs = (shiftMs: number, descriptionFa: string): boolean => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return false;
    }
    const hasSyncedPeerTrack = tracks.some((t, idx) => idx > 0 && Boolean(t.syncGroupId));
    if (!hasSyncedPeerTrack) {
      setStatusNotice('در پروژه تک‌ترک، ترک همگام دومی برای جابجایی زمانی وجود ندارد.');
      return false;
    }
    const deltaFlicks = msToFlicks(shiftMs);
    const nextTracks = tracks.map((trk, idx) => {
      if (idx === 0 || !trk.syncGroupId) return trk;
      return {
        ...trk,
        clips: trk.clips.map((c) => {
          const nextStart = Math.max(0, c.timelineRange.startFlicks + deltaFlicks);
          const duration = c.timelineRange.endFlicks - c.timelineRange.startFlicks;
          return {
            ...c,
            timelineRange: {
              startFlicks: nextStart,
              endFlicks: nextStart + duration,
            },
          };
        }),
      };
    });

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'move',
      description: descriptionFa,
      beforeTracks: tracks,
      afterTracks: nextTracks,
      beforeTokens: tokens,
      afterTokens: tokens,
      beforeRecommendations: recommendations,
      afterRecommendations: recommendations,
    });

    setTracks(nextTracks);
    persistDirtyCheckpointForCurrentState(nextTracks);
    clampPlaybackAndSelectionToTracks(nextTracks);
    setHistoryTick((v) => v + 1);
    return true;
  };

  const handleAutoAlignSyncedTracks = () => {
    const offsetToCorrect = -detectedSyncOffsetMs;
    const applied = applySyncedTrackTimelineShiftMs(
      offsetToCorrect,
      `هم‌ترازسازی خودکار ترک‌های همگام (${detectedSyncOffsetMs.toFixed(1)}ms و جبران دریفت ${detectedClockDriftPpm.toFixed(1)}ppm)`,
    );
    if (!applied) return;
    setDetectedSyncOffsetMs(0);
    setDetectedClockDriftPpm(0);
    setStatusNotice(
      'انحراف زمانی و دریفت کلاک ترک‌های همگام به‌صورت غیرمخرب اصلاح و هم‌تراز شد (0.0 ms).',
    );
  };

  const handleNudgeSyncedTracksMs = (deltaMs: number) => {
    const applied = applySyncedTrackTimelineShiftMs(
      deltaMs,
      `جابجایی دستی زمان‌بندی ترک همگام (${deltaMs > 0 ? '+' : ''}${deltaMs}ms)`,
    );
    if (!applied) return;
    setDetectedSyncOffsetMs((prev) => Number((prev + deltaMs).toFixed(1)));
    setStatusNotice(
      `زمان‌بندی ترک همگام به میزان ${deltaMs > 0 ? '+' : ''}${deltaMs} میلی‌ثانیه جابجا شد (Nudge).`,
    );
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (isImportingAudioRef.current) {
      setStatusNotice('عملیات ورود فایل صوتی دیگری در حال اجرا است؛ لطفاً تا تکمیل آن صبر کنید.');
      return;
    }

    const MAX_BROWSER_UPLOAD_BYTES = 256 * 1024 * 1024;
    const lowerName = file.name.toLowerCase();
    const allowedExt = /\.(wav|wave|mp3|ogg|m4a|webm|flac|aac)$/i;

    if (file.size === 0) {
      const err = classifyError(new Error('AUDIO_DECODE_FAILED: File is empty (0 bytes).'), {
        subsystem: 'AUDIO_IMPORT',
      });
      setActiveFailure(buildUserFacingFailure(err, workflowState.locale));
      setStatusNotice('خطا: فایل انتخاب‌شده خالی (۰ بایت) است. جلسه فعلی دست‌نخورده باقی ماند.');
      return;
    }

    if (file.size > MAX_BROWSER_UPLOAD_BYTES) {
      const err = classifyError(
        new Error(`MEMORY_LIMIT_EXCEEDED: File exceeds 256 MiB browser ingest limit (${file.size} B).`),
        { subsystem: 'AUDIO_IMPORT' },
      );
      setActiveFailure(buildUserFacingFailure(err, workflowState.locale));
      setStatusNotice('خطا: حجم فایل از سقف ایمن ورود در مرورگر بیشتر است. جلسه فعلی حفظ شد.');
      return;
    }

    if (!allowedExt.test(lowerName) && !file.type.startsWith('audio/')) {
      const err = classifyError(
        new Error(`UNSUPPORTED_AUDIO_FORMAT: Unsupported file type "${file.name}".`),
        { subsystem: 'AUDIO_IMPORT' },
      );
      setActiveFailure(buildUserFacingFailure(err, workflowState.locale));
      setStatusNotice('خطا: فرمت فایل پشتیبانی نمی‌شود. فقط فایل‌های صوتی معتبر (WAV/MP3/OGG/FLAC/M4A/WebM) مجاز هستند.');
      return;
    }

    const abortController = new AbortController();
    activeImportAbortRef.current = abortController;
    isImportingAudioRef.current = true;
    setIsImportingAudio(true);
    setActiveFailure(null);
    setStatusNotice('در حال ذخیره‌سازی جریانی و تحلیل آوایی فایل صوتی انتخاب‌شده...');

    try {
      const shouldRetainActiveMirror =
        file.size <= AVAPARDAZ_AUDIO_CACHE_SPLIT.mainThreadBytes;
      const loaded = await importAudioProject(file, {
        broker: brokerRef.current,
        brokerReady: brokerReadyPromiseRef.current,
        memoryBudgetManager: getSharedMemoryBudgetManager(),
        retainActivePcmMirror: shouldRetainActiveMirror,
        abortSignal: abortController.signal,
        onProgress: (progress) => {
          if (!isMountedRef.current || abortController.signal.aborted) return;
          if (progress.phase === 'persisting' && progress.percent % 20 === 0) {
            setStatusNotice(`در حال ذخیره‌سازی جریانی فایل صوتی (${progress.percent}٪)...`);
          }
        },
      });

      if (!isMountedRef.current || abortController.signal.aborted) {
        loaded.runtimeResourceLease?.dispose();
        return;
      }

      const primaryAsset = Object.values(loaded.assets)[0];
      const hasValidAudioBacking = Boolean(
        primaryAsset &&
          (loaded.pcmSources[primaryAsset.id] || primaryAsset.storageLifecycle === 'ready'),
      );
      if (!primaryAsset || !hasValidAudioBacking) {
        loaded.runtimeResourceLease?.dispose();
        throw new AudioImportCoordinatorError(
          'IMPORT_MANIFEST_INVALID',
          'Imported project is missing a verified primary asset or durable OPFS/resident audio backing.',
        );
      }

      // Persist a source replacement before swapping the live editor session. The source
      // blob, project metadata, revision, journal and ref-count update commit atomically.
      if (activePersistedProjectId) {
        try {
          const persisted = await projectLibraryStore.replaceProjectSourceAudio({
            projectId: activePersistedProjectId,
            expectedRevision: activeEditRevisionRef.current,
            file,
            detectedContainer: primaryAsset.container,
            durationSec: flicksToSeconds(primaryAsset.durationFlicks),
            sampleRate: primaryAsset.nativeSampleRate,
            tracks: loaded.tracks,
            tokens: loaded.tokens,
            recommendations: loaded.recommendations,
            waveformPreviewPeaks: extractRealWaveformPreviewPeaks(loaded.pcmSources[primaryAsset.id]),
            name: loaded.projectName,
          });
          activeEditRevisionRef.current = persisted.editRevision ?? activeEditRevisionRef.current + 1;
          projectRevisionRef.current += 1;
          setProjectSaveStatus('saved');
          void refreshProjectsHub();
        } catch (persistError) {
          loaded.runtimeResourceLease?.dispose();
          throw persistError;
        }
      }

      // Transaction-safe activation commit: stop existing playback and replace lease/state
      // ONLY after full ingestion, OPFS manifest verification, and memory ownership succeed.
      transportRef.current?.stop();
      setIsPlaying(false);
      projectResourceLeaseRef.current.replaceWith(loaded.runtimeResourceLease ?? null);
      historyRef.current = new TimelineHistoryManager();
      setProject(loaded);
      advanceProjectSession();
      interactionModeControllerRef.current.reset({ projectId: activeProjectId });
      setWordDeletionMode('NAVIGATION');
      setWordDeletionDecisions([]);
      setEdlSoftDeleteOrigins({});
      setWordDeletionSnapshotId(null);
      setWordDeletionSnapshotDigest(null);
      setWordDeletionSnapshot(null);
      setCustomMarkers([]);
      setTracks(cloneTracks(loaded.tracks));
      setTokens(cloneTokens(loaded.tokens));
      setRecommendations(cloneRecommendations(loaded.recommendations));
      setSelectedRecId(loaded.recommendations[0]?.id ?? null);
      setSelection(null);
      setPlayheadSec(0);
      setLoopSelection(globalSettings.playback.loopEnabledByDefault);
      if (globalSettings.workspace.resetZoomOnProjectOpen) {
        setZoom(1);
      }
      setAsrInlineFeedback(null);
      setEphemeralDsp(DEFAULT_DSP_PARAMS);
      setCommittedDsp(DEFAULT_DSP_PARAMS);
      setEqResponseCurveDb(null);
      setDetectedSyncOffsetMs(0);
      setDetectedClockDriftPpm(0);
      setHistoryTick((v) => v + 1);

      if (brokerRef.current && !brokerRef.current.isDisposed()) {
        setTelemetry(brokerRef.current.getTelemetry());
      }

      const persistenceBadge =
        primaryAsset.storageLifecycle === 'ready'
          ? `ذخیره‌سازی پایدار ${primaryAsset.storageBackend ?? 'OPFS'}`
          : 'حالت حافظه موقت (بدون OPFS)';

      setStatusNotice(
        `فایل «${file.name}» وارد شد (${persistenceBadge} • ${loaded.tokens.length} بخش آوایی و ${loaded.recommendations.length} پیشنهاد تدوین).`,
      );
    } catch (err) {
      if (!isMountedRef.current) return;

      if (brokerRef.current && !brokerRef.current.isDisposed()) {
        setTelemetry(brokerRef.current.getTelemetry());
      }

      if (err instanceof IngestAbortedError || abortController.signal.aborted) {
        setStatusNotice('ورود فایل صوتی متوقف شد و پروژه فعلی دست‌نخورده حفظ گردید.');
        return;
      }

      const msg = err instanceof Error ? err.message : '';
      const isMemoryPressure = err instanceof MemoryPressureError;
      const isStorageOrCoordinator =
        err instanceof IngestTransactionError || err instanceof AudioImportCoordinatorError;
      const classified = classifyError(err, {
        subsystem: isMemoryPressure || isStorageOrCoordinator ? 'AUDIO_IMPORT' : 'AUDIO_DECODE',
      });
      getSharedDiagnosticLogger().log({
        severity: 'WARNING',
        subsystem: isMemoryPressure || isStorageOrCoordinator ? 'AUDIO_IMPORT' : 'AUDIO_DECODE',
        code: isMemoryPressure
          ? err.code
          : isStorageOrCoordinator
            ? err.code
            : classified.code,
        message: isMemoryPressure
          ? 'Audio import rejected by application memory budget; previous session and reservation preserved.'
          : isStorageOrCoordinator
            ? 'Audio import storage/manifest verification failed; previous session preserved.'
            : 'Uploaded audio failed validation/decode; previous session preserved.',
      });
      const isExpectedAudioValidationFailure =
        (activePersistedProjectId !== null || workflowState.projectId !== null) &&
        (classified.code === 'AUDIO_DECODE_FAILED' || msg.startsWith('SECURITY_'));
      if (isExpectedAudioValidationFailure) {
        // Invalid/corrupt input is a user validation outcome, not an unexpected runtime incident.
        setActiveFailure(null);
      } else {
        setActiveFailure(buildUserFacingFailure(classified, workflowState.locale));
      }
      if (isMemoryPressure) {
        setActiveFailure(buildUserFacingFailure(classified, workflowState.locale));
        setStatusNotice(
          'خطای سقف حافظه برنامه: فضای بودجه حافظه برای نگهداری این فایل صوتی در حافظه کافی نیست و پروژه فعلی دست‌نخورده حفظ شد.',
        );
      } else if (isStorageOrCoordinator) {
        setActiveFailure(buildUserFacingFailure(classified, workflowState.locale));
        setStatusNotice(
          'خطا در ذخیره‌سازی پایدار یا راستی‌آزمایی فایل صوتی؛ پروژه فعلی دست‌نخورده حفظ شد.',
        );
      } else if (msg.startsWith('SECURITY_')) {
        if (isExpectedAudioValidationFailure) {
          setActiveFailure(null);
        } else {
          setActiveFailure(buildUserFacingFailure(classified, workflowState.locale));
        }
        setStatusNotice(msg.replace(/^SECURITY_[A-Z_]+:\s*/, 'سپر امنیتی: '));
      } else {
        AudioSecurityGuard.sanitizeErrorForTelemetry(msg);
        setActiveFailure(null);
        setStatusNotice('خطا در دیکد فایل صوتی؛ فایل نامعتبر یا خراب است و پروژه فعلی دست‌نخورده باقی ماند.');
      }
    } finally {
      if (activeImportAbortRef.current === abortController) {
        activeImportAbortRef.current = null;
        isImportingAudioRef.current = false;
        if (isMountedRef.current) {
          setIsImportingAudio(false);
        }
      }
    }
  };

  const handleResetDemoProject = () => {
    transportRef.current?.stop();
    setIsPlaying(false);
    const fresh = buildDefaultPersianPodcastProject();
    projectResourceLeaseRef.current.clear();
    historyRef.current = new TimelineHistoryManager();
    setProject(fresh);
    advanceProjectSession();
    setTracks(cloneTracks(fresh.tracks));
    setTokens(cloneTokens(fresh.tokens));
    setRecommendations(cloneRecommendations(fresh.recommendations));
    setSelectedRecId(fresh.recommendations[0]?.id ?? null);
    setSelection(null);
    setPlayheadSec(0);
    setLoopSelection(globalSettings.playback.loopEnabledByDefault);
    if (globalSettings.workspace.resetZoomOnProjectOpen) {
      setZoom(1);
    }
    setAsrInlineFeedback(null);
    setActiveFailure(null);
    setEphemeralDsp(DEFAULT_DSP_PARAMS);
    setCommittedDsp(DEFAULT_DSP_PARAMS);
    setEqResponseCurveDb(null);
    setDetectedSyncOffsetMs(38.5);
    setDetectedClockDriftPpm(14.2);
    setHistoryTick((v) => v + 1);
    setStatusNotice('پروژه نمونه پادکست فارسی بازیابی شد.');
  };

  const handleRunBrokerConcurrencyTest = async () => {
    if (!brokerRef.current) return;
    try {
      const primaryId = Object.keys(project.assets)[0] ?? 'asset-host';
      const nextTel = await brokerRef.current.simulateConcurrentLockBrokerTest(primaryId);
      setTelemetry(nextTel);
      setStatusNotice(
        `آزمون هم‌زمانی ۲ Worker با موفقیت انجام شد (تداخل قفل پیش‌گیری‌شده: ${nextTel.lockConflictsPrevented}).`,
      );
    } catch (err) {
      setStatusNotice(
        `خطا در آزمون هم‌زمانی کارگزار ذخیره‌سازی: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handleSimulateLruCacheFill = async () => {
    if (!brokerRef.current || isTestingLru) return;
    setIsTestingLru(true);
    try {
      const primaryId = Object.keys(project.assets)[0] ?? 'asset-host';
      const dummyBlock = new Float32Array(262_144); // 1 MiB per block
      const maxBytes = brokerRef.current.lruCache.getStats().maxBytes;
      const totalBlocks = Math.max(10, Math.floor(maxBytes / dummyBlock.byteLength) + 2);
      for (let i = 0; i < totalBlocks; i++) {
        await brokerRef.current.writePcmBlock(primaryId, i, [dummyBlock], 'playback-feeder');
      }
      // Exercise a cache hit (newest block warm) and a cache miss (block 0 evicted)
      brokerRef.current.lruCache.get(primaryId, totalBlocks - 1);
      brokerRef.current.lruCache.get(primaryId, 0);
      setTelemetry(brokerRef.current.getTelemetry());
    } finally {
      setIsTestingLru(false);
    }
  };

  const handleToggleNodeBypass = (nodeId: string) => {
    const nextNodes = graphNodes.map((n) =>
      n.id === nodeId ? { ...n, bypassed: !n.bypassed } : n,
    );
    setGraphNodes(nextNodes);
    resyncActivePlayback({ dspBypassFlags: deriveDspBypassFlags(nextNodes) });
  };

  const auditionMarkers = useMemo(() => {
    if (customMarkers.length > 0) {
      return [...customMarkers].sort((a, b) => a.startSec - b.startSec);
    }
    const chapters = prosodyAndChaptersReport?.chapters ?? [];
    if (chapters.length > 0) {
      return chapters.map((ch, idx) => ({
        id: `chap_${idx}`,
        label: ch.suggestedTitleFa,
        startSec: flicksToSeconds(ch.range.start),
      }));
    }
    return recommendations
      .filter((r) => r.status === 'Pending')
      .slice(0, 6)
      .map((r) => ({
        id: r.id,
        label: r.relatedText,
        startSec: flicksToSeconds(r.range.startFlicks),
      }));
  }, [customMarkers, prosodyAndChaptersReport, recommendations]);

  const handleAddMarkerAtPlayhead = useCallback(() => {
    const t = Number(playheadSec.toFixed(2));
    const idx = customMarkers.length + 1;
    const label =
      globalSettings.language.locale === 'fa'
        ? `نشانگر ${idx}`
        : `Marker ${idx}`;
    setCustomMarkers((prev) => [
      ...prev,
      { id: `mk_${Date.now()}_${idx}`, label, startSec: t },
    ]);
    setStatusNotice(
      globalSettings.language.locale === 'fa'
        ? `نشانگر «${label}» در ثانیه ${t.toFixed(2)} ثبت شد.`
        : `Marker "${label}" added at ${t.toFixed(2)}s.`,
    );
  }, [customMarkers.length, globalSettings.language.locale, playheadSec]);

  const handleRenameMarker = useCallback((markerId: string, nextLabel: string) => {
    setCustomMarkers((prev) =>
      prev.map((m) => (m.id === markerId ? { ...m, label: nextLabel } : m)),
    );
  }, []);

  const handleDeleteMarker = useCallback((markerId: string) => {
    setCustomMarkers((prev) => prev.filter((m) => m.id !== markerId));
  }, []);

  const handleStepBack = () => {
    handleSeekSec(Math.max(0, playheadSec - globalSettings.playback.seekStepSec));
  };

  const handleStepForward = () => {
    handleSeekSec(Math.min(totalDurationSec, playheadSec + globalSettings.playback.seekStepSec));
  };

  const handlePreviewSuggestionWithContext = (
    rec: SmartRecommendation,
    beforeSec: number,
    afterSec: number,
  ) => {
    const startSec = Math.max(0, flicksToSeconds(rec.boundary.snappedRange.startFlicks) - beforeSec);
    const endSec = Math.min(
      totalDurationSec,
      flicksToSeconds(rec.boundary.snappedRange.endFlicks) + afterSec,
    );
    if (endSec <= startSec + 0.05) {
      handlePreviewRecommendation(rec, 'before');
      return;
    }
    setPreviewingId(`${rec.id}-before`);
    handlePlaySelectionRange(
      {
        startSec,
        endSec,
        trackId: rec.trackId,
        scope: 'all',
      },
      { isPreview: true },
    );
  };

  const handleApplyApprovedBatch = (approvedRecs: readonly SmartRecommendation[]) => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (approvedRecs.length === 0) return;

    transportRef.current?.stop();
    setIsPlaying(false);
    setPreviewingId(null);

    const beforeTracksSnapshot = cloneTracks(tracks);
    const beforeTokensSnapshot = cloneTokens(tokens);
    const beforeRecsSnapshot = cloneRecommendations(recommendations);
    const beforeSoftDeleteDecisions = cloneWordDeletionDecisions(wordDeletionDecisions);

    // Execute approved items in DESCENDING start timestamp order inside one undoable transaction
    let curTracks = cloneTracks(tracks);
    let curTokens = cloneTokens(tokens);
    let curRecs = cloneRecommendations(recommendations);
    let appliedCount = 0;

    const sorted = [...approvedRecs].sort(
      (a, b) => b.boundary.snappedRange.startFlicks - a.boundary.snappedRange.startFlicks,
    );

    for (const rec of sorted) {
      const liveRec = curRecs.find((r) => r.id === rec.id);
      if (!liveRec || (liveRec.status !== 'Pending' && liveRec.status !== 'Modified')) continue;
      const cutRange = liveRec.boundary.snappedRange;
      if (cutRange.endFlicks <= cutRange.startFlicks) continue;

      const mode = liveRec.recommendedMode;
      const tracksBeforeStep = curTracks;
      curTracks = applySyncSafeCut(tracksBeforeStep, liveRec.trackId, cutRange, mode);
      curTokens = projectTokensAfterCut(curTokens, tracksBeforeStep, liveRec.trackId, cutRange, mode);
      curRecs = projectRecommendationsAfterCut(
        curRecs,
        tracksBeforeStep,
        liveRec.trackId,
        cutRange,
        mode,
        liveRec.id,
      );
      appliedCount++;
    }

    if (appliedCount === 0) {
      setStatusNotice('هیچ پیشنهاد معتبری برای اعمال یافت نشد.');
      return;
    }

    const remigrated = remigrateSoftDeleteDecisionsAfterCut({
      decisions: beforeSoftDeleteDecisions,
      afterTokens: curTokens,
    });
    const afterSoftDeleteDecisions = remigrated.changed
      ? remigrated.decisions
      : beforeSoftDeleteDecisions;
    let afterSoftDeleteSnapshotDigest = wordDeletionSnapshotDigest ?? undefined;
    if (remigrated.changed) {
      wordDeletionServiceRef.current?.replaceDecisions(afterSoftDeleteDecisions);
      try {
        const snapshot = wordDeletionServiceRef.current?.createSnapshot(curTokens);
        if (snapshot) {
          setWordDeletionSnapshot(snapshot);
          setWordDeletionSnapshotId(snapshot.snapshotId);
          setWordDeletionSnapshotDigest(snapshot.integrityDigest);
          afterSoftDeleteSnapshotDigest = snapshot.integrityDigest;
        }
      } catch {
        // Decisions remigrated even if snapshot rebuild fails.
      }
      setWordDeletionDecisions([...afterSoftDeleteDecisions]);
    }

    historyRef.current.commitTransaction({
      coalescingKey: '',
      type: 'sync-locked-ripple-cut',
      description: `اعمال برنامه تدوین (${appliedCount} پیشنهاد تأییدشده)`,
      beforeTracks: beforeTracksSnapshot,
      afterTracks: curTracks,
      beforeTokens: beforeTokensSnapshot,
      afterTokens: curTokens,
      beforeRecommendations: beforeRecsSnapshot,
      afterRecommendations: curRecs,
      beforeWordDeletionDecisions: beforeSoftDeleteDecisions,
      afterWordDeletionDecisions: [...afterSoftDeleteDecisions],
      beforeWordDeletionSnapshotDigest: wordDeletionSnapshotDigest ?? undefined,
      afterWordDeletionSnapshotDigest: afterSoftDeleteSnapshotDigest,
    });

    setTracks(curTracks);
    setTokens(curTokens);
    setRecommendations(curRecs);
    syncWorkflowTranscript(curTokens, `اعمال برنامه تدوین (${appliedCount} مورد)`, {
      targetTracks: curTracks,
    });
    persistDirtyCheckpointForCurrentState(curTracks);
    clampPlaybackAndSelectionToTracks(curTracks);
    setHistoryTick((v) => v + 1);
    setStatusNotice(`برنامه تدوین اعمال شد: ${appliedCount} پیشنهاد با قابلیت بازگشت (Undo).`);
  };

  const handleJumpPrevMarker = () => {
    const prev = [...auditionMarkers].reverse().find((m) => m.startSec < playheadSec - 0.15);
    handleSeekSec(prev ? prev.startSec : 0);
  };

  const handleJumpNextMarker = () => {
    const next = auditionMarkers.find((m) => m.startSec > playheadSec + 0.15);
    handleSeekSec(next ? next.startSec : totalDurationSec);
  };

  // Mission 04/05/06/07 StudioWorkflowController handlers
  const handleRunMissionEdlAnalysis = async () => {
    const resolved = await resolveTrackAssetAndPcm(tracks[0]);
    if (!resolved) {
      setStatusNotice('بافر صوتی برای تحلیل رویدادها و EDL در دسترس نیست.');
      return;
    }
    const { targetTrack: primaryTrack, primaryAssetId, asset: primaryAsset, pcm } = resolved;

    const res = await workflowRef.current!.analyzeSpeechEventsAndBuildEdl({
      trackId: primaryTrack.id,
      pcmMono: pcm,
      sampleRate: (project.sampleRate as SampleRate) || 48000,
      wordTokens: tokens,
    });
    if (res.ok && res.edl) {
      setStudioNextStepPhase('FINAL_CONFIRM');
      setWorkflowStepOverride('review');
      setMobileStudioPane('suggestions');
      requestInspectorFocus('edl');
      setStatusNotice(
        `تحلیل موتور سوم کامل شد: ${res.eventResult?.events.length ?? 0} رویداد و ${res.edl.proposals.length} پیشنهاد EDL. مرحله آخر: تأیید و اعمال حذف‌ها در بازبینی EDL.`,
      );
    } else if (!res.ok) {
      setStatusNotice('تحلیل رویدادها و EDL ناموفق بود یا به‌دلیل تغییر جلسه لغو شد.');
    }
  };

  /** Primary CTA step 2: Hamta aligns ASR text to audio (does not re-run ASR). */
  const handleRunPrimaryHamtaAlign = async () => {
    if (isReadOnlyLocked) {
      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
      return;
    }
    if (tokens.length === 0) {
      setStatusNotice('ابتدا با موتور شهاب رونویسی کنید؛ سپس همتا متن را با صوت تراز می‌کند.');
      setStudioNextStepPhase('SHAHAB_ASR');
      return;
    }
    const primaryTrack = tracks[0];
    if (!primaryTrack) {
      setStatusNotice('ترک صوتی برای هم‌ترازی همتا یافت نشد.');
      return;
    }
    const resolved = await resolveTrackAssetAndPcm(primaryTrack);
    if (!resolved) {
      setStatusNotice('بافر صوتی برای هم‌ترازی همتا در دسترس نیست.');
      return;
    }

    setIsAligningHamtaPrimary(true);
    setStatusNotice('در حال هم‌ترازی متن با صوت توسط موتور همتا...');
    try {
      const aligned = await applyHamtaToAsrTokens({
        audioId: resolved.asset.id,
        pcm: resolved.pcm,
        sampleRateHz: project.sampleRate,
        originalSampleRateHz: resolved.asset.nativeSampleRate,
        shahabTokens: tokens,
        transcriptRevisionId: `hamta_primary_${Date.now()}`,
      });
      const beforeTokensSnapshot = cloneTokens(tokens);
      historyRef.current.commitTransaction({
        coalescingKey: '',
        type: 'restore-clip',
        description: 'هم‌ترازی موتور همتا (مسیر مرحله بعدی)',
        beforeTracks: tracks,
        afterTracks: tracks,
        beforeTokens: beforeTokensSnapshot,
        afterTokens: aligned,
        beforeRecommendations: recommendations,
        afterRecommendations: recommendations,
      });
      setTokens(aligned);
      syncWorkflowTranscript(aligned, 'هم‌ترازی همتا (مرحله بعدی)');
      setHistoryTick((v) => v + 1);
      setStudioNextStepPhase('SMART_EDIT');
      // applyHamtaToAsrTokens already posted the session-honesty notice; reinforce next step.
      const timedCount = aligned.filter((token) => token.timingValid === true).length;
      setStatusNotice(
        timedCount > 0
          ? `همتا: ${timedCount}/${aligned.length} واژه با مرز آکوستیک. انتخاب واژه بازه را پخش می‌کند. مرحله بعد: تدوین هوشمند.`
          : `همتا: زمان‌بندی قطعه‌ای (${aligned.length} واژه). برای مرز واژه‌ای، رونویسی مرورگر FastConformer تک‌پنجره‌ای یا شواهد CTC تأییدشده لازم است. مرحله بعد: تدوین هوشمند.`,
      );
    } finally {
      setIsAligningHamtaPrimary(false);
    }
  };

  const handlePrimaryNextStep = async () => {
    if (studioNextStepPhase === 'SHAHAB_ASR') {
      await handleRunPersianAsr();
      return;
    }
    if (studioNextStepPhase === 'HAMTA_ALIGN') {
      await handleRunPrimaryHamtaAlign();
      return;
    }
    if (studioNextStepPhase === 'SMART_EDIT') {
      await handleRunMissionEdlAnalysis();
      return;
    }
    // FINAL_CONFIRM: no next-step CTA — confirmation lives in EDL / Engine III review.
    setWorkflowStepOverride('review');
    setMobileStudioPane('suggestions');
    requestInspectorFocus('edl');
    setStatusNotice(
      'مرحله آخر تأیید ویرایش نهایی است؛ در بازبینی EDL پیشنهادها را تأیید و «تأیید و اعمال حذف‌ها» را بزنید.',
    );
  };

  const handlePreviewEdlProposal = (proposal: EditProposal, mode: 'before' | 'after') => {
    const activeRange = proposal.proposedRange ?? proposal.originalRange;
    const startSec = (activeRange?.startSample ?? 0) / project.sampleRate;
    const endSec = (activeRange?.endSample ?? 0) / project.sampleRate;
    const targetTrackId = tracks[0]?.id ?? 'track-host';
    const fakeRec: SmartRecommendation = {
      id: proposal.proposalId,
      trackId: targetTrackId,
      kind: 'long-pause',
      recommendedMode: 'sync-locked-ripple-cut',
      range: { startFlicks: secondsToFlicks(startSec), endFlicks: secondsToFlicks(endSec) },
      relatedText: proposal.operation,
      reasonFa: proposal.explanationFa,
      confidence: 0.9,
      sourceTier: 'Group-A-DSP',
      status: 'Pending',
      boundary: {
        rawRange: { startFlicks: secondsToFlicks(startSec), endFlicks: secondsToFlicks(endSec) },
        snappedRange: { startFlicks: secondsToFlicks(startSec), endFlicks: secondsToFlicks(endSec) },
        rmsValleyShiftMs: 0,
        zeroCrossingAdjusted: true,
        microCrossfadeMs: 10,
        pitchPlateauDetected: false,
        trailingEzafeRisk: false,
        reasonFa: proposal.explanationFa,
      },
    };
    handlePreviewRecommendation(fakeRec, mode);
  };

  const handleStartMission06Render = async (
    config: AudioRenderConfig,
    resumeFromCheckpoint: boolean,
  ) => {
    const resolved = await resolveTrackAssetAndPcm(tracks[0]);
    if (!resolved) {
      setStatusNotice('بافر صوتی برای رندر و خروجی نهایی در دسترس نیست.');
      return;
    }
    const { targetTrack: primaryTrack, primaryAssetId, asset: primaryAsset, pcm } = resolved;
    const ctrl = workflowRef.current!;
    const sampleRate = (project.sampleRate as SampleRate) || 48000;
    // Ephemeral silenced copy for soft-delete; source PCM / IndexedDB blob stay immutable.
    // Prefer Engine03 retain/silence plan from the validated projection when a snapshot exists.
    let renderPcm: Float32Array;
    if (wordDeletionSnapshot) {
      const softDeletePlan = buildSoftDeleteEngine03RenderPlan({
        projection: wordDeletionSnapshot.effectiveProjection,
        trackId: primaryTrack.id,
        sampleRate,
        totalSourceSamples: pcm.length,
      });
      renderPcm = applySoftDeleteEngine03SilenceToPcm({ pcm, plan: softDeletePlan });
    } else {
      renderPcm = applySoftDeleteSilenceToPcm({
        pcm,
        sampleRate,
        decisions: wordDeletionDecisions,
        tokens,
      });
    }

    if (!ctrl.getState().edlSnapshot) {
      await ctrl.analyzeSpeechEventsAndBuildEdl({
        trackId: primaryTrack.id,
        pcmMono: pcm,
        sampleRate,
        wordTokens: tokens,
      });
    }

    const edlSnapshot = ctrl.getState().edlSnapshot;
    if (wordDeletionSnapshot && edlSnapshot) {
      const source = createPlanarArrayPcmSource({
        sourceAudioId: primaryAssetId,
        sourceAudioHash: primaryAsset.contentHash,
        sampleRate,
        channels: [pcm],
      });
      const contract = buildCanonicalRenderContract({
        projectId: activeProjectId,
        source,
        edl: edlSnapshot,
        snapshot: wordDeletionSnapshot,
        committedEditRevision: activeEditRevisionRef.current,
        acousticQualityRevision: wordDeletionSnapshot.qualityAssessmentRevision,
        config,
        activeRevision: activeEditRevisionRef.current,
      });
      if (!contract.ok) {
        setStatusNotice(`خروجی نهایی مسدود شد: ${contract.message}`);
        return;
      }
    }

    await ctrl.startRender({
      pcmChannels: [renderPcm],
      config,
      resumeCheckpoint: resumeFromCheckpoint ? workflowState.recoverableCheckpoint : null,
      wordDeletionSnapshotId: wordDeletionSnapshotId ?? undefined,
      wordDeletionSnapshotDigest: wordDeletionSnapshotDigest ?? undefined,
    });
  };

  const handleToggleLoopSelection = () => {
    const nextLoop = !loopSelection;
    setLoopSelection(nextLoop);
    resyncActivePlayback({ loop: nextLoop });
  };

  const handleChangePlaybackRate = (nextRate: number) => {
    setPlaybackRate(nextRate);
    resyncActivePlayback({ playbackRate: nextRate });
  };

  // Audition DAW Keyboard Shortcuts — single stable window listener wired dynamically to GlobalSettings.shortcuts
  keydownHandlerRef.current = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      (e.target as HTMLElement | null)?.isContentEditable
    ) {
      return;
    }

    const hasOpenModal =
      renderModalOpen ||
      settingsModalOpen ||
      newProjectModalOpen ||
      lifecycleModalOpen ||
      shortcutsModalOpen;

    if (
      !hasOpenModal &&
      ((e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) ||
        ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyK'))
    ) {
      e.preventDefault();
      setShortcutsModalOpen(true);
      return;
    }

    if (hasOpenModal) return;

    const shortcuts = globalSettings.shortcuts;
    if (matchesShortcutBinding(e, shortcuts.openSettings)) {
      e.preventDefault();
      setSettingsInitialTab('appearance');
      setSettingsModalOpen(true);
      return;
    }
    if (appView !== 'studio') return;
    if (matchesShortcutBinding(e, shortcuts.openExport)) {
      e.preventDefault();
      setRenderModalOpen(true);
      return;
    }
    if (matchesShortcutBinding(e, shortcuts.undo)) {
      e.preventDefault();
      handleUndo();
      return;
    }
    if (
      matchesShortcutBinding(e, shortcuts.redo) ||
      ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'y')
    ) {
      e.preventDefault();
      handleRedo();
      return;
    }
    if (matchesShortcutBinding(e, shortcuts.playPause)) {
      e.preventDefault();
      handleTogglePlay();
      return;
    }
    if (matchesShortcutBinding(e, shortcuts.seekBackward)) {
      e.preventDefault();
      handleStepBack();
      return;
    }
    if (matchesShortcutBinding(e, shortcuts.seekForward)) {
      e.preventDefault();
      handleStepForward();
      return;
    }
    if (matchesShortcutBinding(e, shortcuts.toggleLoop)) {
      e.preventDefault();
      handleToggleLoopSelection();
      return;
    }
    if (matchesShortcutBinding(e, shortcuts.clearSelection)) {
      setSelection(null);
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'Home') {
      e.preventDefault();
      handleStopAndReset();
    } else if (e.key === 'i' || e.key === 'I') {
      e.preventDefault();
      handleSetInAtPlayhead();
    } else if (e.key === 'o' || e.key === 'O') {
      e.preventDefault();
      handleSetOutAtPlayhead();
    } else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      handleAddMarkerAtPlayhead();
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => keydownHandlerRef.current(e);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const effectiveTheme = resolveEffectiveTheme(globalSettings.appearance.theme);
  const currentLocale = globalSettings.language.locale;
  const isFa = currentLocale === 'fa';
  const showSuggestionsPanel = globalSettings.workspace.showSuggestionsPanel;
  const showFilesPanel = globalSettings.workspace.showFilesPanel;
  const inspectorSide = globalSettings.workspace.inspectorSide ?? 'auto';
  const inspectorVisualRight = inspectorSide === 'auto' ? isFa : inspectorSide === 'right';
  const inspectorOnFlexStart = isFa ? inspectorVisualRight : !inspectorVisualRight;
  const hasAudioLoaded = tracks.length > 0 && totalDurationSec > 0;
  const hasTranscriptWords = tokens.length > 0;
  const pendingSuggestionsCount = recommendations.filter((r) => r.status === 'Pending').length;
  const acceptedSuggestionsCount = recommendations.filter((r) => r.status === 'Accepted').length;
  const asrStatusLabel = formatAsrShortStatus(workflowState.asrState, currentLocale);
  const asrReady =
    workflowState.asrState === 'MODEL_READY' ||
    workflowState.asrState === 'MODEL_AVAILABLE' ||
    workflowState.asrState === 'TRANSCRIPTION_COMPLETED' ||
    hasBrowserInstalledModel ||
    Boolean(shahabRuntimeStatus?.available);

  const exportDone = workflowState.exportStatus === 'SAVED_OR_DOWNLOADED';
  const derivedWorkflowStep = deriveStudioWorkflowStep({
    hasAudioLoaded,
    hasTranscriptWords,
    exportDone,
    userOverride: null,
  });
  // Drop stale overrides once natural progress has moved past them.
  useEffect(() => {
    if (shouldClearWorkflowStepOverride(derivedWorkflowStep, workflowStepOverride)) {
      setWorkflowStepOverride(null);
    }
  }, [derivedWorkflowStep, workflowStepOverride]);
  const activeWorkflowStep = deriveStudioWorkflowStep({
    hasAudioLoaded,
    hasTranscriptWords,
    exportDone,
    userOverride: workflowStepOverride,
  });
  const activeWorkflowStepDescription = describeActiveWorkflowStep(activeWorkflowStep, isFa);

  const headerWorkflowSteps: HeaderWorkflowStepItem[] = buildHeaderWorkflowSteps({
    isFa,
    hasAudioLoaded,
    hasTranscriptWords,
    reviewDone: acceptedSuggestionsCount > 0 && pendingSuggestionsCount === 0,
    exportDone,
  });

  const showStudioChrome = shouldShowStudioWorkbenchChrome(isLabMode, activeTab);

  const handleSelectWorkflowStep = (step: StudioWorkflowStepId) => {
    setWorkflowStepOverride(step);
    if (step === 'file') {
      setMobileStudioPane('files');
      setLeftRailCollapsed(false);
      setSideDockTab('files');
    } else if (step === 'transcribe') {
      setMobileStudioPane('center');
      setTranscriptFocusNonce((n) => n + 1);
    } else if (step === 'review') {
      setMobileStudioPane('suggestions');
      requestInspectorFocus('edl');
    } else if (step === 'export') {
      setRenderModalOpen(true);
    }
  };

  const handleOpenDeveloperViewFromSettings = (
    target:
      | 'graph'
      | 'storage'
      | 'shahab'
      | 'hamta-benchmark'
      | 'asr-lab'
      | 'security'
      | 'dev-portal'
      | 'lifecycle'
      | 'companion',
  ) => {
    setSettingsModalOpen(false);
    if (target === 'lifecycle') {
      setLifecycleInitialTab('health');
      setLifecycleModalOpen(true);
    } else if (target === 'companion') {
      setLifecycleInitialTab('companion');
      setLifecycleModalOpen(true);
    } else if (!isLabMode) {
      return;
    } else if (
      target === 'graph' ||
      target === 'storage' ||
      target === 'shahab' ||
      target === 'hamta-benchmark'
    ) {
      setAppView('studio');
      setActiveTab(target);
      navigateRoute({ appView: 'studio', projectId: activePersistedProjectId, activeTab: target });
    } else if (target === 'asr-lab' || target === 'security' || target === 'dev-portal') {
      const mappedTab: WorkspaceTab =
        target === 'asr-lab' ? 'research' : target === 'security' ? 'security' : 'portal';
      setAppView('studio');
      setActiveTab(mappedTab);
      navigateRoute({ appView: 'studio', projectId: activePersistedProjectId, activeTab: mappedTab });
    }
  };

  if (appView === 'admin-analytics') {
    return (
      <AdminAnalyticsPage
        locale={isFa ? 'fa' : 'en'}
        accessToken={platformAccount?.snapshot.session?.accessToken ?? null}
        isAdmin={platformAccount?.account?.role === 'ADMIN'}
        onBack={() => navigateRoute({ appView: 'projects' })}
      />
    );
  }

  if (appView === 'account' || appView === 'admin') {
    return <PanelAppRoot route={parsePanelRoute()} />;
  }

  if (appView === 'not-found') {
    return (
      <div
        dir={isFa ? 'rtl' : 'ltr'}
        data-app-view="not-found"
        className="min-h-screen flex flex-col items-center justify-center gap-4 bg-[var(--avp-bg)] text-[var(--avp-text)] p-8"
      >
        <h1 className="text-2xl font-semibold">{isFa ? 'صفحه یافت نشد' : 'Page not found'}</h1>
        <p className="max-w-lg text-center text-[var(--avp-text-secondary)]">
          {isFa
            ? 'این مسیر در فضای کاری آواپرداز تعریف نشده است. رابط وب برای نمایه‌سازی جستجو منتشر نشده است.'
            : 'This path is not defined in the Avapardaz workspace. The Web UI is not published for organic search indexing.'}
        </p>
        <button
          type="button"
          className="avp-btn avp-btn-primary"
          onClick={() => navigateRoute({ appView: 'projects' })}
        >
          {isFa ? 'بازگشت به پروژه‌ها' : 'Back to projects'}
        </button>
      </div>
    );
  }

  return (
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      className={
        appView === 'projects'
          ? 'min-h-screen flex flex-col bg-[var(--avp-bg)] text-[var(--avp-text)] overflow-x-hidden'
          : 'min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-[var(--avp-bg)] text-[var(--avp-text)] overflow-x-hidden'
      }
    >
      {appView === 'projects' ? (
        <ProjectsHubView
          locale={currentLocale}
          theme={effectiveTheme}
          persianDigits={globalSettings.language.persianDigits}
          projects={hubProjects}
          isLoading={hubLoading}
          errorMessage={hubError}
          corruptedCount={hubCorruptedCount}
          onRetryLoad={() => void refreshProjectsHub()}
          onOpenNewProjectModal={() => {
            setDroppedProjectFile(null);
            setNewProjectModalOpen(true);
          }}
          onDropCreateProject={(file) => {
            setDroppedProjectFile(file);
            setNewProjectModalOpen(true);
          }}
          onOpenProject={(id) => void handleOpenHubProject(id)}
          onOpenSampleStudio={handleOpenSampleStudio}
          onRenameProject={handleRenameHubProject}
          onDuplicateProject={handleDuplicateHubProject}
          onDeleteProject={handleDeleteHubProject}
          onToggleTheme={handleToggleThemeQuick}
          onToggleLocale={() => handleToggleLocaleQuick()}
          onOpenSettings={() => {
            setSettingsInitialTab('appearance');
            setSettingsModalOpen(true);
          }}
          onOpenShortcuts={() => setShortcutsModalOpen(true)}
          onOpenLifecycleModal={() => {
            setLifecycleInitialTab('health');
            setLifecycleModalOpen(true);
          }}
        />
      ) : (
        <>
          <a href="#main-workspace" className="avp-skip-link">
            {isFa ? 'پرش به فضای کاری اصلی' : 'Skip to main workspace'}
          </a>

          {/* Hidden audio file input preserved for direct Studio import & E2E */}
          <input
            ref={fileInputRef}
            data-testid="audio-file-input"
            type="file"
            accept="audio/*"
            onChange={handleFileUpload}
            className="hidden"
            aria-label={isFa ? 'انتخاب فایل صوتی' : 'Select audio file'}
          />

          {/* 1. Unified 48px Studio Header (with embedded desktop 4-step stepper) */}
          <HeaderNav
            projectTitle={project.projectName}
            sampleRate={project.sampleRate}
            trackCount={tracks.length}
            wordCount={tokens.length}
            saveStatus={projectSaveStatus}
            activeTab={isLabMode ? activeTab : 'studio'}
            isLabMode={isLabMode}
            onSelectTab={(tab) => {
              const nextTab = isLabMode ? tab : 'studio';
              setActiveTab(nextTab);
              navigateRoute({
                appView: 'studio',
                projectId: activePersistedProjectId,
                activeTab: nextTab,
              });
            }}
            onBackToProjects={() => void handleReturnToProjectsHub()}
            onOpenExport={() => setRenderModalOpen(true)}
            onOpenSettings={() => {
              setSettingsInitialTab('appearance');
              setSettingsModalOpen(true);
            }}
            onOpenShortcuts={() => setShortcutsModalOpen(true)}
            onOpenLifecycleModal={(tab) => {
              setLifecycleInitialTab(tab ?? 'health');
              setLifecycleModalOpen(true);
            }}
            onImportAudioClick={() => fileInputRef.current?.click()}
            workflowSteps={headerWorkflowSteps}
            activeWorkflowStep={activeWorkflowStep}
            onSelectWorkflowStep={handleSelectWorkflowStep}
            canInstallPwa={canInstallPwa}
            onTriggerInstallPwa={() => void triggerInstallPwa()}
            asrStatusLabel={asrStatusLabel}
            asrReady={asrReady}
            canUndo={historyRef.current.canUndo()}
            canRedo={historyRef.current.canRedo()}
            onUndo={handleUndo}
            onRedo={handleRedo}
            editHistory={historyRef.current.getHistory()}
            executionMode={executionMode}
            onChangeExecutionMode={handleChangeExecutionMode}
            theme={effectiveTheme}
            onToggleTheme={handleToggleThemeQuick}
            locale={currentLocale}
            persianDigits={globalSettings.language.persianDigits}
            onToggleLocale={handleToggleLocaleQuick}
          />

          {/* 2. Honest User-Facing Failure Banner (only when an actual reliability failure occurred) */}
          {showStudioChrome && (
            <ReliabilityFailureBanner
              workflowState={workflowState}
              cloudAsrConfigured={cloudAsrConfigured}
              activeFailure={activeFailure}
              onDismissFailure={() => setActiveFailure(null)}
              onRetryFailure={() => {
                if (isTranscribingAsr || isInstallingBrowserModel) return;
                setActiveFailure(null);
                void handleRunPersianAsr();
              }}
              onRecoverFailure={() => {
                setLifecycleInitialTab('model');
                setLifecycleModalOpen(true);
              }}
              onOpenLifecycleModal={(tab) => {
                setLifecycleInitialTab(tab ?? 'health');
                setLifecycleModalOpen(true);
              }}
            />
          )}

          {/* R2 + UX-001: stage coach primary; engine phases nested under Transcribe/Review */}
          {showStudioChrome && !activeFailure && (
            <div
              role="status"
              data-testid="studio-workflow-stage-coach"
              data-workflow-step={activeWorkflowStep}
              className="border-b border-[var(--avp-border)] bg-[var(--avp-surface-secondary)]/80 px-4 py-2 text-xs text-[var(--avp-text-secondary)] space-y-1.5"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold text-[var(--avp-text)]">
                  {studioWorkflowStepLabel(activeWorkflowStep, isFa)}
                </span>
                <span className="text-[var(--avp-text-subtle)]" aria-hidden="true">
                  ·
                </span>
                <span className="min-w-0">{activeWorkflowStepDescription}</span>
              </div>
              {enginePhasesForWorkflowStage(activeWorkflowStep).length > 0 && (
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  data-testid="studio-engine-phase-substeps"
                  aria-label={isFa ? 'زیرمراحل موتور در این مرحله' : 'Engine sub-steps for this stage'}
                >
                  {enginePhasesForWorkflowStage(activeWorkflowStep).map((phase) => {
                    const active = phase === studioNextStepPhase;
                    return (
                      <span
                        key={phase}
                        data-engine-phase={phase}
                        data-active={active ? 'true' : 'false'}
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] ${
                          active
                            ? 'border-[var(--avp-brand)] bg-[var(--avp-brand-soft)] text-[var(--avp-accent-text)] font-semibold'
                            : 'border-[var(--avp-border)] text-[var(--avp-text-muted)]'
                        }`}
                      >
                        {describeEnginePhaseChip(phase, isFa)}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* UX-002/003 + UX-012: mount runtime identity; collapsed by default to limit chrome */}
          {showStudioChrome && activeTab === 'studio' && (
            <RuntimeIdentityChrome
              isFa={isFa}
              locale={currentLocale}
              shahabRuntimeStatus={shahabRuntimeStatus}
              shahabBrowserPrep={shahabBrowserPrep}
              isTranscribingAsr={isTranscribingAsr}
              shahabStatusCheckedOnce={shahabStatusCheckedOnce}
              isRefreshingShahabStatus={isRefreshingShahabStatus}
              shahabStatusLastCheckedMs={shahabStatusLastCheckedMs}
              shahabProbeErrorCode={shahabProbeErrorCode}
              onRefreshShahab={() => void refreshShahabRuntimeStatus(true)}
            />
          )}

          {/* 3. Main Edge-to-Edge Split-Pane Studio Workspace or Dedicated Lab View */}
          <main
            id="main-workspace"
            tabIndex={-1}
            className={`flex-1 min-h-0 w-full flex flex-col focus:outline-none ${
              showStudioChrome ? 'pb-[56px] sm:pb-[54px] lg:pb-[56px]' : 'pb-4'
            }`}
          >
            {showStudioChrome ? (
              <StudioMainWorkspace
                isFa={isFa}
                mobileStudioPane={mobileStudioPane}
                onChangeMobileStudioPane={setMobileStudioPane}
                showSuggestionsPanel={showSuggestionsPanel}
                showFilesPanel={showFilesPanel}
                inspectorOnFlexStart={inspectorOnFlexStart}
                leftRailCollapsed={leftRailCollapsed}
                sideDockTab={sideDockTab}
                onStartSplitSashDrag={handleStartSplitSashDrag}
                onResetTrackHeight={() => setTrackHeightPx(82)}
                inspectorProps={{
                  recommendations,
                  selectedRecId,
                  previewingId,
                  tracks,
                  assets: project.assets,
                  pcmSources: project.pcmSources,
                  tokens,
                  sampleRate: project.sampleRate,
                  totalDurationSec,
                  locale: currentLocale,
                  persianDigits: globalSettings.language.persianDigits,
                  timecodeFormat: globalSettings.language.timecodeFormat,
                  contextBeforeSec: globalSettings.playback.contextBeforeSec,
                  contextAfterSec: globalSettings.playback.contextAfterSec,
                  defaultCategory: globalSettings.suggestions.defaultCategory,
                  defaultSort: globalSettings.suggestions.defaultSort,
                  showContextTranscript: globalSettings.suggestions.showContextTranscript,
                  confirmBeforeApply: globalSettings.suggestions.confirmBeforeApply,
                  autoExpandDetails: globalSettings.suggestions.autoExpandDetails,
                  focusNextAfterReview: globalSettings.suggestions.focusNextAfterReview,
                  speechEventResult: workflowState.speechEventResult,
                  edlSnapshot: workflowState.edlSnapshot,
                  isAnalyzingEdl: workflowState.isAnalyzingEvents,
                  canUndoEdl: workflowState.edlUndoStack.length > 0,
                  canRedoEdl: workflowState.edlRedoStack.length > 0,
                  requestedFocus: inspectorRequestedFocus,
                  requestedFocusNonce: inspectorFocusNonce,
                  onSelectSuggestion: (id) => setSelectedRecId(id),
                  onPreviewSuggestion: handlePreviewRecommendation,
                  onPreviewSuggestionWithContext: handlePreviewSuggestionWithContext,
                  onAcceptSuggestion: handleAcceptRecommendation,
                  onApplyApprovedBatch: handleApplyApprovedBatch,
                  onRejectSuggestion: handleRejectRecommendation,
                  onNudgeSuggestionBoundary: handleNudgeBoundary,
                  onJumpToRange: (startSec, endSec, trackId) => {
                    setSelection(
                      clampSelectionRange({
                        startSec,
                        endSec,
                        trackId,
                        scope: 'all',
                      }),
                    );
                    handleSeekSec(startSec);
                  },
                  onRescanDeepDisfluencies: handleRescanDeepDisfluencies,
                  onSoftenBreathsAndCoughs: handleSoftenBreathsAndCoughs,
                  onRunEdlAnalysis: handleRunMissionEdlAnalysis,
                  onApproveEdlProposal: (proposalId) => {
                    if (isReadOnlyLocked) {
                      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
                      return;
                    }
                    const r = workflowRef.current!.applyHumanDecision({
                      action: 'APPROVE',
                      proposalId,
                    });
                    if (!r.ok && r.failure) {
                      setStatusNotice(`تأیید پیشنهاد مسدود شد: ${r.failure.message}`);
                    }
                  },
                  onRejectEdlProposal: (proposalId) => {
                    if (isReadOnlyLocked) {
                      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
                      return;
                    }
                    const r = workflowRef.current!.applyHumanDecision({
                      action: 'REJECT',
                      proposalId,
                    });
                    if (!r.ok && r.failure) {
                      setStatusNotice(`رد پیشنهاد ناموفق بود: ${r.failure.message}`);
                    }
                  },
                  onApproveEdlProposalBatch: (proposalIds) => {
                    if (isReadOnlyLocked) {
                      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
                      return;
                    }
                    const r = workflowRef.current!.applyHumanDecisionBatch({
                      action: 'APPROVE',
                      proposalIds,
                    });
                    if (!r.ok && r.failure) {
                      setStatusNotice(`تأیید دسته‌ای مسدود شد: ${r.failure.message}`);
                    }
                  },
                  onRejectEdlProposalBatch: (proposalIds) => {
                    if (isReadOnlyLocked) {
                      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
                      return;
                    }
                    const r = workflowRef.current!.applyHumanDecisionBatch({
                      action: 'REJECT',
                      proposalIds,
                    });
                    if (!r.ok && r.failure) {
                      setStatusNotice(`رد دسته‌ای ناموفق بود: ${r.failure.message}`);
                    }
                  },
                  onConfirmApplyEdlTextDeletions: (tokenIds, proposalIds) => {
                    void handleConfirmApplyEdlTextDeletions(tokenIds, proposalIds);
                  },
                  wordDeletionDecisions,
                  softDeleteOrigins: edlSoftDeleteOrigins,
                  onRestoreDeletedTokenIds: (tokenIds) => {
                    void handleRestoreSelectedWords(tokenIds);
                  },
                  onRequestReviewEdlProposal: (proposalId) => {
                    if (isReadOnlyLocked) {
                      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
                      return;
                    }
                    const r = workflowRef.current!.applyHumanDecision({
                      action: 'REQUEST_REVIEW',
                      proposalId,
                    });
                    if (!r.ok && r.failure) {
                      setStatusNotice(`ثبت درخواست بازبینی ناموفق بود: ${r.failure.message}`);
                    }
                  },
                  onReviseEdlBoundaryMs: (proposalId, dStartMs, dEndMs) => {
                    if (isReadOnlyLocked) {
                      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
                      return;
                    }
                    const prop = workflowState.edlSnapshot?.proposals.find(
                      (p) => p.proposalId === proposalId,
                    );
                    if (!prop) return;
                    const activeRange = prop.proposedRange ?? prop.originalRange;
                    if (!activeRange) return;
                    const deltaStart = Math.round((dStartMs / 1000) * project.sampleRate);
                    const deltaEnd = Math.round((dEndMs / 1000) * project.sampleRate);
                    const r = workflowRef.current!.reviseProposalBoundaries({
                      proposalId,
                      newStartSample: Math.max(0, activeRange.startSample + deltaStart),
                      newEndSample: Math.min(
                        workflowState.sourceAudio?.totalSamples ?? activeRange.endSample + deltaEnd,
                        activeRange.endSample + deltaEnd,
                      ),
                    });
                    if (!r.ok && r.failure) {
                      setStatusNotice(`تغییر مرز پیشنهاد مجاز نیست: ${r.failure.message}`);
                    }
                  },
                  onPreviewEdlProposal: handlePreviewEdlProposal,
                  onSeekSec: handleSeekSec,
                  onUndoEdl: () => {
                    if (isReadOnlyLocked) {
                      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
                      return;
                    }
                    workflowRef.current!.undoEdlDecision();
                  },
                  onRedoEdl: () => {
                    if (isReadOnlyLocked) {
                      setStatusNotice('ویرایش غیرفعال است: پروژه بدون قفل انحصاری در حالت فقط‌خواندنی قرار دارد.');
                      return;
                    }
                    workflowRef.current!.redoEdlDecision();
                  },
                  onApplyLinguisticBatchUpdates: handleBatchUpdateTokenDisplayTexts,
                }}
                waveformProps={{
                  tracks,
                  assets: project.assets,
                  pcmSources: project.pcmSources,
                  tokens,
                  deletedWordTokenIds: wordDeletionDecisions
                    .filter((decision) => decision.state === 'ACTIVE')
                    .map((decision) => decision.originalTokenId),
                  recommendations,
                  selectedRecId,
                  playheadSec,
                  totalDurationSec,
                  zoom,
                  locale: currentLocale,
                  persianDigits: globalSettings.language.persianDigits,
                  showGrid: globalSettings.appearance.showWaveformGrid,
                  showRuler: globalSettings.workspace.showTimelineRuler,
                  showMarkers: globalSettings.workspace.showTimelineMarkers,
                  showEditRegions: globalSettings.workspace.showEditRegions,
                  markers: auditionMarkers,
                  onZoomChange: setZoom,
                  onSeekSec: handleSeekSec,
                  onToggleTrackMute: handleToggleTrackMute,
                  onToggleTrackSolo: handleToggleTrackSolo,
                  onSelectRecommendation: (id) => setSelectedRecId(id),
                  onAddMarkerAtPlayhead: handleAddMarkerAtPlayhead,
                  onSplitAtPlayhead: handleSplitAtPlayhead,
                  onCutWaveformRange: handleCutWaveformRange,
                  detectedSyncOffsetMs,
                  detectedClockDriftPpm,
                  onAutoAlignSyncedTracks: handleAutoAlignSyncedTracks,
                  onNudgeSyncedTracksMs: handleNudgeSyncedTracksMs,
                  selection,
                  onSelectionChange: (nextSel) => setSelection(clampSelectionRange(nextSel)),
                  onPlaySelectionRange: (sel) => handlePlaySelectionRange(clampSelectionRange(sel)),
                  acousticPauseMarkers: hamtaAcousticPauses,
                  trackHeightPx,
                  onTrackHeightChange: setTrackHeightPx,
                }}
                transcriptProps={{
                  tokens,
                  wordInteractionMode: wordDeletionMode,
                  deletedWordTokenIds: wordDeletionDecisions
                    .filter((decision) => decision.state === 'ACTIVE')
                    .map((decision) => decision.originalTokenId),
                  onToggleWordInteractionMode: handleWordInteractionModeChange,
                  onDeleteWord: handleDeleteWord,
                  onRestoreWord: handleRestoreWord,
                  onDeleteSelectedWords: handleDeleteSelectedWords,
                  tracks,
                  pcmSources: project.pcmSources,
                  sampleRate: project.sampleRate,
                  playheadSec,
                  totalDurationSec,
                  locale: currentLocale,
                  persianDigits: globalSettings.language.persianDigits,
                  timecodeFormat: globalSettings.language.timecodeFormat,
                  showTimestamps: true,
                  autoFollowPlayhead: true,
                  timelineSelection: selection,
                  onSyncTimelineSelection: (nextSel) => setSelection(clampSelectionRange(nextSel)),
                  onPlaySelectionRange: (sel) => handlePlaySelectionRange(clampSelectionRange(sel)),
                  acousticPauseMarkers: hamtaAcousticPauses,
                  hamtaSessionHonestyNotice,
                  isTranscribingAsr,
                  isAligningHamta: isAligningHamtaPrimary || workflowState.hamtaState.status === 'RUNNING',
                  isAnalyzingSmartEdit: workflowState.isAnalyzingEvents,
                  studioNextStepPhase,
                  hasBrowserInstalledModel,
                  shahabRuntimeStatus,
                  isInstallingBrowserModel,
                  shahabBrowserPrep,
                  onRetryShahabBrowserPrep: () => {
                    void shahabBrowserBootstrapRef.current?.retryPrep();
                  },
                  executionMode,
                  cloudAsrConfigured,
                  projectSessionNonce,
                  asrInlineFeedback,
                  onDismissAsrInlineFeedback: () => setAsrInlineFeedback(null),
                  onLoadAndTranscribeSamplePersianAudio: handleLoadAndTranscribeSamplePersianAudio,
                  onRunAcousticSegmentation: handleRunAcousticSegmentation,
                  onOpenLocalModelInstaller: () => {
                    setLifecycleInitialTab('model');
                    setLifecycleModalOpen(true);
                  },
                  onSwitchToLocalExecutionMode: () => handleChangeExecutionMode('LOCAL'),
                  onSeekSec: handleSeekSec,
                  onCutSelectedWords: handleCutSelectedWords,
                  onUpdateTokenDisplayText: handleUpdateTokenDisplayText,
                  onSplitToken: handleSplitToken,
                  onMergeSelectedTokens: handleMergeSelectedTokens,
                  onInsertTokenAfter: handleInsertTokenAfter,
                  onRunPersianAsr: handleRunPersianAsr,
                  onPrimaryNextStep: () => {
                    void handlePrimaryNextStep();
                  },
                  onRunForcedAlignment: handleRunForcedAlignment,
                  onRestoreProsodicPunctuation: handleRestoreProsodicPunctuation,
                  onConvertColloquialToFormal: handleConvertColloquialToFormal,
                  onNormalizeNumbersAndCompounds: handleNormalizeNumbersAndCompounds,
                  onRedactSelectedWords: handleRedactSelectedWords,
                  prosodyAndChaptersReport,
                  onApplyCustomLexicon: handleApplyCustomLexicon,
                  onWsolaTimeStretchSelectedWords: handleWsolaTimeStretchSelectedWords,
                  onPunchInSpectralMatchSelectedWords: handlePunchInSpectralMatchSelectedWords,
                  onOptimizeTrilingualAsr: handleOptimizeTrilingualAsr,
                  englishRenderMode,
                  hamtaAlignmentResult,
                  hamtaWorkflowState: workflowState.hamtaState,
                  onCancelHamtaAlignment: handleCancelHamtaAlignment,
                  onRetryHamtaAlignment: () => {
                    const trackId =
                      workflowState.hamtaState.activeTrackId ?? tracks[0]?.id ?? '';
                    const script = tokens
                      .filter((t) => !trackId || t.trackId === trackId)
                      .map((t) => t.displayText)
                      .join(' ');
                    if (script && trackId) {
                      void handleRunForcedAlignment(script, trackId);
                    }
                  },
                  hamtaCtcEvidenceLabel,
                  onLoadExternalCtcOnnx: handleLoadExternalCtcOnnx,
                  onLoadExternalCtcJson: handleLoadExternalCtcJson,
                  onClearExternalCtc: handleClearExternalCtc,
                  focusPulseNonce: transcriptFocusNonce,
                }}
                sideDockProps={{
                  tracks,
                  assets: project.assets,
                  sampleRate: project.sampleRate,
                  history: historyRef.current.getHistory(),
                  markers: auditionMarkers,
                  locale: currentLocale,
                  persianDigits: globalSettings.language.persianDigits,
                  timecodeFormat: globalSettings.language.timecodeFormat,
                  collapsed: leftRailCollapsed,
                  activeDockTab: sideDockTab,
                  onDockTabChange: setSideDockTab,
                  onToggleCollapse: () => setLeftRailCollapsed((v) => !v),
                  onImportAudioClick: () => fileInputRef.current?.click(),
                  onSeekSec: handleSeekSec,
                  onToggleTrackMute: handleToggleTrackMute,
                  onToggleTrackSolo: handleToggleTrackSolo,
                  onAddMarker: handleAddMarkerAtPlayhead,
                  onRenameMarker: handleRenameMarker,
                  onDeleteMarker: handleDeleteMarker,
                  onSelectTrackRange: (trackId, startSec, endSec) => {
                    setSelection({
                      startSec: Number(startSec.toFixed(2)),
                      endSec: Number(endSec.toFixed(2)),
                      trackId,
                      scope: 'track',
                    });
                    handleSeekSec(startSec);
                  },
                }}
                dspRackProps={{
                  ephemeralParams: ephemeralDsp,
                  committedParams: committedDsp,
                  isGestureActive,
                  sampleRate: project.sampleRate,
                  locale: currentLocale,
                  persianDigits: globalSettings.language.persianDigits,
                  history: historyRef.current.getHistory(),
                  acousticAdvisor,
                  eqResponseCurveDb,
                  phaseDiagnostic,
                  onEphemeralChange: handleEphemeralDspChange,
                  onCommitGesture: handleCommitDspGesture,
                  onResetDefaults: handleResetDsp,
                  onApplyAcousticAdvisorPreset: handleApplyAcousticAdvisorPreset,
                  onApply8BandPersianVoiceEq: handleApply8BandPersianVoiceEq,
                }}
              />
            ) : (
              isLabMode &&
              activeTab !== 'studio' && (
                <StudioLabRouterView
                  activeTab={activeTab}
                  onSelectTab={(tab) => {
                    setActiveTab(tab);
                    navigateRoute({
                      appView: 'studio',
                      projectId: activePersistedProjectId,
                      activeTab: tab,
                    });
                  }}
                  graphNodes={graphNodes}
                  graphEdges={defaultGraph.edges}
                  sampleRate={project.sampleRate}
                  resamplerStats={project.resamplerStats}
                  onToggleNodeBypass={handleToggleNodeBypass}
                  capabilities={capabilities}
                  telemetry={telemetry}
                  assets={project.assets}
                  isTestingLru={isTestingLru}
                  onRunBrokerConcurrencyTest={handleRunBrokerConcurrencyTest}
                  onSimulateLruCacheFill={handleSimulateLruCacheFill}
                  researchLabProps={{
                    studioPcm:
                      project.pcmSources[
                        tracks[0]?.clips[0]?.assetId ?? Object.keys(project.pcmSources)[0]
                      ] ?? null,
                    studioSampleRate: project.sampleRate,
                    referenceTranscript: tokens.map((t) => t.displayText).join(' '),
                    modelManager: modelManagerRef.current,
                    locale: currentLocale,
                    persianDigits: globalSettings.language.persianDigits,
                  }}
                  onOpenBenchmarkSampleInStudio={async (payload) => {
                    const safeBase =
                      payload.title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) ||
                      payload.sampleId;
                    const wavBuffer = new ArrayBuffer(payload.wavBytes.byteLength);
                    new Uint8Array(wavBuffer).set(payload.wavBytes);
                    const file = new File([wavBuffer], `${safeBase}.wav`, {
                      type: 'audio/wav',
                    });
                    await handleCreateHubProject({
                      name: payload.title || payload.sampleId,
                      file,
                      detectedContainer: 'WAV',
                      initialTranscriptText: payload.transcriptText,
                    });
                  }}
                  onNavigateStudio={() => {
                    setActiveTab('studio');
                    navigateRoute({
                      appView: 'studio',
                      projectId: activePersistedProjectId,
                      activeTab: 'studio',
                    });
                  }}
                  locale={currentLocale}
                  persianDigits={globalSettings.language.persianDigits}
                />
              )
            )}
          </main>

          {/* Floating Non-Disruptive Studio Toast (replaces 36px top status banner per AUD-15) */}
          <StudioToast
            toast={studioToast}
            locale={currentLocale}
            onDismiss={dismissToast}
            onPauseChange={setToastPaused}
          />

          {/* 4. Docked Bottom Studio Audio Transport Bar (Studio Workbench only) */}
          {showStudioChrome && (
            <AuditionTransportBar
              isPlaying={isPlaying}
              hasAudio={tracks.length > 0 && totalDurationSec > 0}
              isPreviewMode={Boolean(previewingId)}
              previewLabel={isFa ? 'پیش‌شنوایی پیشنهاد' : 'Previewing Suggestion'}
              playheadSec={playheadSec}
              totalDurationSec={totalDurationSec}
              selection={selection}
              loopSelection={loopSelection}
              playbackRate={playbackRate}
              seekStepSec={globalSettings.playback.seekStepSec}
              peakDb={meterDb.peakDb}
              rmsDb={meterDb.rmsDb}
              locale={currentLocale}
              timecodeFormat={globalSettings.language.timecodeFormat}
              persianDigits={globalSettings.language.persianDigits}
              onTogglePlay={handleTogglePlay}
              onPlaySelection={() => handlePlaySelectionRange(selection)}
              onStopAndReset={handleStopAndReset}
              onExitPreview={handleStopAndReset}
              onSeekSec={handleSeekSec}
              onStepBack={handleStepBack}
              onStepForward={handleStepForward}
              onToggleLoop={handleToggleLoopSelection}
              onChangePlaybackRate={handleChangePlaybackRate}
              onJumpPrevMarker={handleJumpPrevMarker}
              onJumpNextMarker={handleJumpNextMarker}
              onSetInAtPlayhead={handleSetInAtPlayhead}
              onSetOutAtPlayhead={handleSetOutAtPlayhead}
            />
          )}
        </>
      )}

      {/* Unified Modals Host across Projects Hub & Studio */}
      <StudioModalsHost
        appView={appView}
        locale={currentLocale}
        persianDigits={globalSettings.language.persianDigits}
        renderExportProps={
          appView === 'studio'
            ? {
                isOpen: renderModalOpen,
                onClose: () => setRenderModalOpen(false),
                workflowState,
                locale: currentLocale,
                persianDigits: globalSettings.language.persianDigits,
                projectTitle: project.projectName,
                projectSampleRate: (project.sampleRate as SampleRate) || 48000,
                totalDurationSec,
                tracks: softDeletePlaybackTracks,
                assets: project.assets,
                tokens,
                softDeletedTokenIds: wordDeletionDecisions
                  .filter((decision) => decision.state === 'ACTIVE')
                  .map((decision) => decision.originalTokenId),
                markers: auditionMarkers,
                defaultFormat: globalSettings.exportDefaults.format,
                defaultSampleRate:
                  globalSettings.exportDefaults.sampleRate === 'source'
                    ? (project.sampleRate as SampleRate) || 48000
                    : globalSettings.exportDefaults.sampleRate,
                defaultCrossfadeMs: globalSettings.exportDefaults.defaultCrossfadeMs,
                defaultFilenamePrefix: globalSettings.exportDefaults.filenamePrefix,
                masterGainDb: committedDsp.masterGainDb,
                onStartRender: handleStartMission06Render,
                onPauseRender: () => workflowRef.current?.requestPauseRender(),
                onCancelRender: () => workflowRef.current?.cancelRender(),
                onMarkDownloaded: (fileName) => workflowRef.current?.markExportSaved(fileName),
              }
            : undefined
        }
        newProjectProps={{
          isOpen: newProjectModalOpen,
          locale: currentLocale,
          initialFile: droppedProjectFile,
          onClose: () => {
            setNewProjectModalOpen(false);
            setDroppedProjectFile(null);
          },
          onCreateProject: handleCreateHubProject,
        }}
        settingsProps={{
          isOpen: settingsModalOpen,
          initialTab: settingsInitialTab,
          onClose: () => setSettingsModalOpen(false),
          settings: globalSettings,
          onUpdateSettings: handleUpdateGlobalSettings,
          saveStatus: settingsSaveStatus,
          saveError: settingsSaveError,
          isLabMode,
          onOpenShortcutsCheatSheet: () => setShortcutsModalOpen(true),
          onOpenDeveloperView: handleOpenDeveloperViewFromSettings,
        }}
        shortcutsProps={{
          isOpen: shortcutsModalOpen,
          onClose: () => setShortcutsModalOpen(false),
          locale: currentLocale,
          shortcuts: globalSettings.shortcuts,
          onNavigateProjects:
            appView === 'studio'
              ? () => {
                  setShortcutsModalOpen(false);
                  void handleReturnToProjectsHub();
                }
              : undefined,
          onOpenSettings: () => {
            setSettingsInitialTab('shortcuts');
            setSettingsModalOpen(true);
          },
          onOpenExport: appView === 'studio' ? () => setRenderModalOpen(true) : undefined,
        }}
        lifecycleProps={{
          isOpen: lifecycleModalOpen,
          activeProjectId: activePersistedProjectId,
          initialTab: lifecycleInitialTab,
          onClose: () => setLifecycleModalOpen(false),
          workflowState,
          modelManager: modelManagerRef.current,
          onModelStateChanged: syncModelSnapshotToWorkflow,
          companionEndpoint,
          onChangeCompanionEndpoint: handleChangeCompanionEndpoint,
        }}
      />
    </div>
  );
}
