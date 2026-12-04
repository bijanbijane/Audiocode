export type ProjectLifecycleStatus = 'editing' | 'review' | 'completed';
export type ProjectFilterTab = 'all' | ProjectLifecycleStatus;
export type ProjectSortField = 'updatedAt' | 'createdAt' | 'title' | 'durationSec';

export interface PersistedProjectSummary {
  id: string;
  name: string;
  title: string;
  status: ProjectLifecycleStatus;
  createdAtMs: number;
  updatedAtMs: number;
  durationSec: number;
  sampleRate: number;
  trackCount: number;
  wordCount: number;
  pendingSuggestionsCount: number;
  waveformPeaks: number[];
  waveformPreviewPeaks?: number[] | null;
  sourceFileName: string;
}

export function validateProjectName(name: string): {
  valid: boolean;
  trimmed: string;
  errorFa?: string;
  errorEn?: string;
} {
  const trimmed = name.trim();
  if (!trimmed) {
    return {
      valid: false,
      trimmed,
      errorFa: 'نام پروژه نمی‌تواند خالی باشد.',
      errorEn: 'Project name cannot be empty.',
    };
  }
  if (trimmed.length > 120) {
    return {
      valid: false,
      trimmed,
      errorFa: 'نام پروژه بیش از ۱۲۰ کاراکتر است.',
      errorEn: 'Project name must be at most 120 characters.',
    };
  }
  return { valid: true, trimmed };
}

export function extractDownsampledWaveformPeaks(
  pcm: Float32Array,
  binCount = 72,
): number[] {
  if (!pcm || pcm.length === 0 || binCount <= 0) {
    return Array.from({ length: Math.max(1, binCount) }, () => 0.15);
  }
  const out: number[] = [];
  const step = Math.max(1, Math.floor(pcm.length / binCount));
  for (let i = 0; i < binCount; i++) {
    const start = i * step;
    const end = Math.min(pcm.length, start + step);
    let peak = 0;
    const innerStep = Math.max(1, Math.floor((end - start) / 16));
    for (let s = start; s < end; s += innerStep) {
      const v = Math.abs(pcm[s]);
      if (v > peak) peak = v;
    }
    out.push(Number(Math.min(1, Math.max(0.04, peak)).toFixed(3)));
  }
  return out;
}

export function filterAndSortProjects(
  projects: readonly PersistedProjectSummary[],
  opts: {
    statusFilter?: ProjectFilterTab;
    filter?: ProjectFilterTab;
    searchQuery?: string;
    query?: string;
    sortBy?: ProjectSortField;
  },
): PersistedProjectSummary[] {
  const q = (opts.query ?? opts.searchQuery ?? '').trim().toLowerCase();
  const activeStatus = opts.filter ?? opts.statusFilter;
  const filtered = projects.filter((p) => {
    if (activeStatus && activeStatus !== 'all' && p.status !== activeStatus) {
      return false;
    }
    const label = (p.name || p.title || '').toLowerCase();
    if (q && !label.includes(q) && !(p.sourceFileName ?? '').toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (opts.sortBy) {
      case 'title':
        return (a.name || a.title).localeCompare(b.name || b.title);
      case 'durationSec':
        return b.durationSec - a.durationSec;
      case 'createdAt':
        return b.createdAtMs - a.createdAtMs;
      case 'updatedAt':
      default:
        return b.updatedAtMs - a.updatedAtMs;
    }
  });
}
