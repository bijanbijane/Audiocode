import type { WorkflowLocale } from '../workflow/StudioWorkflowController';

export const SETTINGS_SCHEMA_VERSION = 1 as const;
const SETTINGS_STORAGE_KEY = 'avapardaz_global_settings_v1';
const THEME_KEY = 'avapardaz_theme_v1';

export type SupportedPlaybackRate = 0.75 | 1 | 1.25 | 1.5 | 2;
export const SUPPORTED_PLAYBACK_RATES: readonly SupportedPlaybackRate[] = [0.75, 1, 1.25, 1.5, 2];

export type SuggestionCategoryFilter = 'all' | 'filler' | 'pause' | 'repetition' | 'breath';
export type SuggestionSortOrder = 'time' | 'confidence' | 'duration' | 'category' | 'order';
export type ExportDefaultFormat =
  | 'wav-float32'
  | 'wav-pcm24'
  | 'wav-pcm16'
  | 'WAV_FLOAT32'
  | 'WAV_PCM24'
  | 'WAV_PCM16'
  | 'RF64_PCM24'
  | 'RF64_FLOAT32';
export type WorkspaceDensity = 'comfortable' | 'compact';
export type WorkspaceInspectorSide = 'auto' | 'right' | 'left';
export type TranscriptFontScale = 'sm' | 'md' | 'lg' | number;

export interface KeyboardShortcutMap {
  playPause: string;
  seekBackward: string;
  seekForward: string;
  toggleLoop: string;
  undo: string;
  redo: string;
  clearSelection: string;
  openExport: string;
  openSettings: string;
}

export interface GlobalSettingsV1 {
  schemaVersion: number;
  appearance: {
    theme: 'light' | 'dark' | 'system';
    showWaveformGrid: boolean;
  };
  language: {
    locale: WorkflowLocale;
    persianDigits: boolean;
    timecodeFormat: 'mm:ss.ms' | 'hh:mm:ss';
  };
  workspace: {
    density: WorkspaceDensity;
    transcriptFontScale: TranscriptFontScale;
    showSuggestionsPanel: boolean;
    showFilesPanel: boolean;
    showTimelineRuler: boolean;
    showTimelineMarkers: boolean;
    showEditRegions: boolean;
    inspectorSide: WorkspaceInspectorSide;
    resetZoomOnProjectOpen: boolean;
  };
  playback: {
    defaultRate: SupportedPlaybackRate;
    seekStepSec: number;
    loopEnabledByDefault: boolean;
    contextBeforeSec: number;
    contextAfterSec: number;
    stopAtPreviewEnd: boolean;
  };
  suggestions: {
    defaultCategory: SuggestionCategoryFilter;
    defaultSort: SuggestionSortOrder;
    showContextTranscript: boolean;
    confirmBeforeApply: boolean;
    autoExpandDetails: boolean;
    focusNextAfterReview: boolean;
  };
  exportDefaults: {
    format: ExportDefaultFormat;
    sampleRate: 'source' | 16000 | 44100 | 48000;
    defaultCrossfadeMs: 0 | 5 | 10 | 15;
    filenamePrefix: string;
  };
  shortcuts: KeyboardShortcutMap;
  accessibility: {
    fontScale?: TranscriptFontScale;
    motion: 'system' | 'normal' | 'reduced' | 'full';
    highContrast: boolean;
  };
  storage: {
    autoSaveProjectEdits: boolean;
    autosaveIntervalSec: number;
    keepBackupsCount: number;
  };
}

export type SettingsCategoryKey =
  | 'appearance'
  | 'language'
  | 'workspace'
  | 'playback'
  | 'suggestions'
  | 'exportDefaults'
  | 'shortcuts'
  | 'accessibility'
  | 'storage';

export function createDefaultGlobalSettings(): GlobalSettingsV1 {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    appearance: {
      theme: 'dark',
      showWaveformGrid: true,
    },
    language: {
      locale: 'fa',
      persianDigits: false,
      timecodeFormat: 'mm:ss.ms',
    },
    workspace: {
      density: 'comfortable',
      transcriptFontScale: 'md',
      showSuggestionsPanel: true,
      showFilesPanel: true,
      showTimelineRuler: true,
      showTimelineMarkers: true,
      showEditRegions: true,
      inspectorSide: 'auto',
      resetZoomOnProjectOpen: false,
    },
    playback: {
      defaultRate: 1,
      seekStepSec: 5,
      loopEnabledByDefault: false,
      contextBeforeSec: 2,
      contextAfterSec: 2,
      stopAtPreviewEnd: true,
    },
    suggestions: {
      defaultCategory: 'all',
      defaultSort: 'time',
      showContextTranscript: true,
      confirmBeforeApply: false,
      autoExpandDetails: false,
      focusNextAfterReview: true,
    },
    exportDefaults: {
      format: 'WAV_FLOAT32',
      sampleRate: 'source',
      defaultCrossfadeMs: 10,
      filenamePrefix: 'avapardaz',
    },
    shortcuts: {
      playPause: 'Space',
      seekBackward: 'ArrowLeft',
      seekForward: 'ArrowRight',
      toggleLoop: 'L',
      undo: 'Ctrl+Z',
      redo: 'Ctrl+Shift+Z',
      clearSelection: 'Escape',
      openExport: 'Ctrl+E',
      openSettings: 'Ctrl+,',
    },
    accessibility: {
      fontScale: 'md',
      motion: 'system',
      highContrast: false,
    },
    storage: {
      autoSaveProjectEdits: true,
      autosaveIntervalSec: 15,
      keepBackupsCount: 5,
    },
  };
}

export function loadGlobalSettings(): GlobalSettingsV1 {
  const defaults = createDefaultGlobalSettings();
  if (typeof window === 'undefined' || !window.localStorage) return defaults;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GlobalSettingsV1>;
    return {
      ...defaults,
      ...parsed,
      appearance: { ...defaults.appearance, ...parsed.appearance },
      language: { ...defaults.language, ...parsed.language },
      workspace: { ...defaults.workspace, ...parsed.workspace },
      playback: { ...defaults.playback, ...parsed.playback },
      suggestions: { ...defaults.suggestions, ...parsed.suggestions },
      exportDefaults: { ...defaults.exportDefaults, ...parsed.exportDefaults },
      shortcuts: { ...defaults.shortcuts, ...parsed.shortcuts },
      accessibility: { ...defaults.accessibility, ...parsed.accessibility },
      storage: { ...defaults.storage, ...parsed.storage },
    };
  } catch {
    return defaults;
  }
}

export function saveGlobalSettings(next: GlobalSettingsV1): { ok: boolean; error?: string } {
  if (typeof window === 'undefined' || !window.localStorage) return { ok: true };
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    window.localStorage.setItem(THEME_KEY, next.appearance.theme);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function resetAllGlobalSettings(): GlobalSettingsV1 {
  const fresh = createDefaultGlobalSettings();
  saveGlobalSettings(fresh);
  return fresh;
}

export function resetSettingsCategory(
  current: GlobalSettingsV1,
  category: SettingsCategoryKey,
): GlobalSettingsV1 {
  const fresh = createDefaultGlobalSettings();
  const next: GlobalSettingsV1 = {
    ...current,
    [category]: fresh[category],
  };
  saveGlobalSettings(next);
  return next;
}

export function validateShortcutBinding(
  editingKey: keyof KeyboardShortcutMap,
  binding: string,
  allShortcuts: KeyboardShortcutMap,
): { valid: boolean; reason?: string; errorFa?: string; errorEn?: string };
export function validateShortcutBinding(
  binding: string,
  allShortcuts: KeyboardShortcutMap,
  editingKey: keyof KeyboardShortcutMap,
): { valid: boolean; reason?: string; errorFa?: string; errorEn?: string };
export function validateShortcutBinding(
  arg1: keyof KeyboardShortcutMap | string,
  arg2: string | KeyboardShortcutMap,
  arg3: KeyboardShortcutMap | keyof KeyboardShortcutMap,
): { valid: boolean; reason?: string; errorFa?: string; errorEn?: string } {
  const isFirstEditingKey = typeof arg2 === 'string';
  const editingKey = (isFirstEditingKey ? arg1 : arg3) as keyof KeyboardShortcutMap;
  const binding = (isFirstEditingKey ? arg2 : arg1) as string;
  const allShortcuts = (isFirstEditingKey ? arg3 : arg2) as KeyboardShortcutMap;

  const normalized = binding.trim();
  if (!normalized) {
    return {
      valid: false,
      reason: 'empty shortcut binding',
      errorFa: 'کلید میانبر نمی‌تواند خالی باشد.',
      errorEn: 'Shortcut binding cannot be empty.',
    };
  }
  const parts = normalized.split('+').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 4) {
    return { valid: false, reason: 'UNPARSEABLE', errorEn: 'Invalid shortcut binding.' };
  }
  const modifierTokens = new Set([
    'mod',
    'ctrl',
    'control',
    'meta',
    'cmd',
    'command',
    'shift',
    'alt',
    'option',
  ]);
  const keyParts = parts.filter((part) => !modifierTokens.has(part.toLowerCase()));
  const validKey =
    keyParts.length === 1 &&
    /^(Key[A-Za-z]|Digit[0-9]|[A-Za-z]|[0-9]|Comma|Period|Slash|Space|Enter|Tab|Escape|Backspace|Delete|Home|End|Arrow(?:Left|Right|Up|Down)|F([1-9]|1[0-2]))$/i.test(
      keyParts[0],
    );
  if (!validKey) {
    return { valid: false, reason: 'UNPARSEABLE', errorEn: 'Invalid shortcut binding.' };
  }
  const conflict = (Object.keys(allShortcuts) as Array<keyof KeyboardShortcutMap>).find(
    (k) => k !== editingKey && allShortcuts[k].toLowerCase() === normalized.toLowerCase(),
  );
  if (conflict) {
    return {
      valid: false,
      reason: `conflicts with ${conflict}`,
      errorFa: `این کلید قبلاً برای «${conflict}» ثبت شده است.`,
      errorEn: `Shortcut already assigned to "${conflict}".`,
    };
  }
  return { valid: true };
}
