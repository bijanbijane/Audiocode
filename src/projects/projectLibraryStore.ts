export class ProjectStoreError extends Error {
  public readonly code: string;
  public readonly messageFa: string;
  public readonly messageEn: string;
  public constructor(code: string, message: string, messageFa?: string) {
    super(message);
    this.name = 'ProjectStoreError';
    this.code = code;
    this.messageEn = message;
    this.messageFa = messageFa ?? message;
  }
}

export interface StorageUsageEstimate {
  usageBytes: number | null;
  quotaBytes: number | null;
  totalAudioBytes: number;
  projectCount: number;
  persistentGranted: boolean | null;
}

export interface DurableEditJournalEntry {
  projectId: string;
  previousRevision: number;
  newRevision: number;
  entry?: any;
  timestampMs?: number;
}

const HUB_LIST_KEY = 'avapardaz_project_hub_v1';
const PROJECT_PAYLOAD_PREFIX = 'avapardaz_project_data_v1_';

class BrowserProjectLibraryStore {
  private memoryProjects = new Map<string, any>();
  private historyByProject = new Map<string, any>();
  private durableJournalByProject = new Map<string, DurableEditJournalEntry[]>();
  private restoreCandidates = new Map<
    string,
    {
      candidateId: string;
      restoreAttemptId: string;
      restoredProject: Record<string, unknown>;
      sourceAssets: Record<string, Uint8Array>;
    }
  >();

  public async listProjects(): Promise<{
    projects: any[];
    corruptedCount: number;
  }> {
    if (typeof window === 'undefined' || !window.localStorage) {
      return {
        projects: Array.from(this.memoryProjects.values())
          .map((p) => p.summary)
          .filter(Boolean),
        corruptedCount: 0,
      };
    }
    try {
      const raw = window.localStorage.getItem(HUB_LIST_KEY);
      if (!raw) return { projects: [], corruptedCount: 0 };
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed.map((item) => ({
            ...item,
            name: item.name ?? item.title ?? 'پروژه آواپرداز',
            title: item.title ?? item.name ?? 'پروژه آواپرداز',
            sourceFileName: item.sourceFileName ?? '',
            waveformPreviewPeaks: item.waveformPreviewPeaks ?? item.waveformPeaks ?? null,
            waveformPeaks: item.waveformPeaks ?? item.waveformPreviewPeaks ?? [],
          }))
        : [];
      return {
        projects: list,
        corruptedCount: 0,
      };
    } catch {
      return { projects: [], corruptedCount: 1 };
    }
  }

  public async saveProject(record: any): Promise<any> {
    const id = record.id ?? record.summary?.id ?? `proj_${Date.now()}`;
    const displayName = record.name ?? record.projectName ?? record.title ?? 'پروژه آواپرداز';
    const nextRecord = { ...record, id, name: displayName, projectName: displayName };
    this.memoryProjects.set(id, nextRecord);
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const listRes = await this.listProjects();
        const peaks = nextRecord.waveformPreviewPeaks ?? nextRecord.waveformPeaks ?? [];
        const summary = nextRecord.summary ?? {
          id,
          name: displayName,
          title: displayName,
          status: nextRecord.status ?? 'editing',
          createdAtMs: nextRecord.createdAtMs ?? Date.now(),
          updatedAtMs: Date.now(),
          durationSec: nextRecord.durationSec ?? 0,
          sampleRate: nextRecord.sampleRate ?? 48000,
          trackCount: nextRecord.tracks?.length ?? 1,
          wordCount: nextRecord.tokens?.length ?? 0,
          pendingSuggestionsCount: nextRecord.recommendations?.length ?? 0,
          waveformPeaks: Array.isArray(peaks) ? peaks : [],
          waveformPreviewPeaks: nextRecord.waveformPreviewPeaks ?? (Array.isArray(peaks) ? peaks : null),
          sourceFileName: nextRecord.sourceFileName ?? nextRecord.file?.name ?? '',
        };
        const nextList = [summary, ...listRes.projects.filter((p) => p.id !== id)];
        window.localStorage.setItem(HUB_LIST_KEY, JSON.stringify(nextList));
        const lightweight = { ...nextRecord, pcmSources: undefined, pcmChannels: undefined, file: undefined };
        window.localStorage.setItem(PROJECT_PAYLOAD_PREFIX + id, JSON.stringify(lightweight));
      } catch {
        // Ignore quota overflow
      }
    }
    return nextRecord;
  }

  public async createProjectFromImportedAudio(params: any): Promise<any> {
    const id = params.id ?? `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const displayName = params.name ?? params.title ?? 'پروژه جدید';
    const peaks = params.waveformPreviewPeaks ?? params.waveformPeaks ?? [];
    const sourceFileName = params.sourceFileName ?? params.file?.name ?? '';
    const summary = {
      id,
      name: displayName,
      title: displayName,
      status: 'editing' as const,
      createdAtMs: now,
      updatedAtMs: now,
      durationSec: params.durationSec ?? 0,
      sampleRate: params.sampleRate ?? 48000,
      trackCount: params.tracks?.length ?? 1,
      wordCount: params.tokens?.length ?? 0,
      pendingSuggestionsCount: params.recommendations?.length ?? 0,
      waveformPeaks: Array.isArray(peaks) ? peaks : [],
      waveformPreviewPeaks: params.waveformPreviewPeaks ?? (Array.isArray(peaks) ? peaks : null),
      sourceFileName,
    };
    const record = {
      ...params,
      id,
      name: displayName,
      sourceFileName,
      summary,
    };
    await this.saveProject(record);
    return {
      ...record,
      project: record,
      summary,
    };
  }

  public async getProjectWithAudio(id: string): Promise<{ record: any; audioFile: File }> {
    const loaded = await this.loadProject(id);
    if (!loaded) {
      throw new ProjectStoreError(
        'PROJECT_NOT_FOUND',
        `پروژه با شناسه «${id}» یافت نشد.`,
        `Project "${id}" was not found.`,
      );
    }
    if (loaded.record && loaded.audioFile instanceof File) {
      return loaded;
    }
    const audioFile =
      loaded.file instanceof File
        ? loaded.file
        : loaded.audioFile instanceof File
          ? loaded.audioFile
          : new File([new Uint8Array(0)], loaded.sourceFileName || `${loaded.name || id}.wav`, {
              type: 'audio/wav',
            });
    return {
      record: {
        ...loaded,
        id: loaded.id ?? id,
        name: loaded.name ?? loaded.projectName ?? loaded.summary?.name ?? 'پروژه آواپرداز',
        sourceFileName: loaded.sourceFileName ?? audioFile.name,
        tracks: loaded.tracks ?? [],
        tokens: loaded.tokens ?? [],
        recommendations: loaded.recommendations ?? [],
      },
      audioFile,
    };
  }

  public async saveProjectEdits(projectId: string, patch: Record<string, any>): Promise<any | null> {
    const existing = (await this.loadProject(projectId)) ?? { id: projectId };
    const nextName = patch.name ?? existing.name ?? existing.projectName ?? 'پروژه آواپرداز';
    const updated = {
      ...existing,
      ...patch,
      name: nextName,
      updatedAtMs: Date.now(),
    };
    if (updated.summary) {
      updated.summary = {
        ...updated.summary,
        name: nextName,
        title: nextName,
        durationSec: patch.durationSec ?? updated.summary.durationSec,
        wordCount: Array.isArray(patch.tokens) ? patch.tokens.length : updated.summary.wordCount,
        pendingSuggestionsCount: Array.isArray(patch.recommendations)
          ? patch.recommendations.filter((r: any) => r.status === 'Pending').length
          : updated.summary.pendingSuggestionsCount,
        updatedAtMs: Date.now(),
      };
    }
    await this.saveProject(updated);
    return updated;
  }

  public async loadProject(id: string): Promise<any | null> {
    if (this.memoryProjects.has(id)) {
      return this.memoryProjects.get(id);
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem(PROJECT_PAYLOAD_PREFIX + id);
        if (raw) return JSON.parse(raw);
      } catch {
        return null;
      }
    }
    return null;
  }

  public async renameProject(id: string, newTitle: string): Promise<void> {
    const existing = await this.loadProject(id);
    if (existing) {
      existing.projectName = newTitle;
      existing.name = newTitle;
      if (existing.summary) {
        existing.summary.title = newTitle;
        existing.summary.name = newTitle;
      }
      await this.saveProject(existing);
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      const listRes = await this.listProjects();
      const nextList = listRes.projects.map((p) =>
        p.id === id ? { ...p, title: newTitle, name: newTitle, updatedAtMs: Date.now() } : p,
      );
      window.localStorage.setItem(HUB_LIST_KEY, JSON.stringify(nextList));
    }
  }

  public async duplicateProject(id: string): Promise<any | null> {
    const existing = await this.loadProject(id);
    if (!existing) return null;
    const copyId = `${id}-copy-${Date.now()}`;
    const copyName = `${existing.name ?? existing.projectName ?? 'Project'} (کپی)`;
    const copy = {
      ...existing,
      id: copyId,
      name: copyName,
      projectName: copyName,
      summary: existing.summary
        ? {
            ...existing.summary,
            id: copyId,
            name: copyName,
            title: copyName,
            createdAtMs: Date.now(),
            updatedAtMs: Date.now(),
          }
        : undefined,
    };
    await this.saveProject(copy);
    return copy;
  }

  public async deleteProject(id: string): Promise<void> {
    this.memoryProjects.delete(id);
    this.historyByProject.delete(id);
    this.durableJournalByProject.delete(id);
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(PROJECT_PAYLOAD_PREFIX + id);
      const listRes = await this.listProjects();
      const nextList = listRes.projects.filter((p) => p.id !== id);
      window.localStorage.setItem(HUB_LIST_KEY, JSON.stringify(nextList));
    }
  }

  public async getProjectHistory(projectId: string): Promise<any | null> {
    return this.historyByProject.get(projectId) ?? null;
  }

  public async saveProjectHistory(projectId: string, historyPayload: any): Promise<void> {
    this.historyByProject.set(projectId, historyPayload);
  }

  public async getDurableEditJournal(projectId: string): Promise<DurableEditJournalEntry[]> {
    return [...(this.durableJournalByProject.get(projectId) ?? [])];
  }

  public async prepareRestoreCandidate(
    paramsOrProjectId:
      | string
      | {
          restoreAttemptId: string;
          restoredProject: Record<string, unknown>;
          sourceAssets: Record<string, Uint8Array>;
        },
    _opts?: any,
  ): Promise<{
    ok: boolean;
    candidateId: string;
    projectId: string;
    canRestore: boolean;
    candidate: any;
  }> {
    if (typeof paramsOrProjectId === 'string') {
      const candidate = await this.loadProject(paramsOrProjectId);
      const candidateId = `cand_${paramsOrProjectId}`;
      return {
        ok: true,
        candidateId,
        projectId: paramsOrProjectId,
        canRestore: Boolean(candidate),
        candidate,
      };
    }
    const candidateId = `cand_${paramsOrProjectId.restoreAttemptId}`;
    this.restoreCandidates.set(candidateId, {
      candidateId,
      restoreAttemptId: paramsOrProjectId.restoreAttemptId,
      restoredProject: paramsOrProjectId.restoredProject,
      sourceAssets: paramsOrProjectId.sourceAssets,
    });
    const projectId =
      typeof paramsOrProjectId.restoredProject.id === 'string'
        ? paramsOrProjectId.restoredProject.id
        : candidateId;
    return {
      ok: true,
      candidateId,
      projectId,
      canRestore: true,
      candidate: paramsOrProjectId.restoredProject,
    };
  }

  public async executeProjectRecovery(projectId: string, _opts?: any): Promise<any> {
    const loaded = await this.loadProject(projectId);
    return {
      ok: Boolean(loaded),
      restored: Boolean(loaded),
      manualInterventionRequired: false,
      project: loaded,
    };
  }

  public async promoteRestoreCandidateAsNewProject(candidateOrProjectId: string, _opts?: any): Promise<{ ok: boolean; project: any }> {
    const cand = this.restoreCandidates.get(candidateOrProjectId);
    if (cand) {
      this.restoreCandidates.delete(candidateOrProjectId);
      const nextId = `restored_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const baseName =
        (typeof cand.restoredProject.name === 'string' && cand.restoredProject.name) ||
        (typeof cand.restoredProject.projectName === 'string' && cand.restoredProject.projectName) ||
        'پروژه بازیابی‌شده';
      const saved = await this.saveProject({
        ...cand.restoredProject,
        id: nextId,
        name: baseName,
      });
      return { ok: true, project: saved };
    }
    const duplicated = await this.duplicateProject(candidateOrProjectId);
    if (!duplicated) {
      throw new ProjectStoreError('CANDIDATE_NOT_FOUND', 'Restore candidate not found.');
    }
    return { ok: true, project: duplicated };
  }

  public async commitDurableEdit(params: {
    projectId: string;
    sourceAssetId: string;
    sourceAudioHash: string;
    entry: any;
    updatedProjectPatch: Record<string, unknown>;
  }): Promise<{ ok: true; duplicate: boolean } | { ok: false; code: string; message: string }> {
    const existing = (await this.loadProject(params.projectId)) ?? { id: params.projectId };
    const existingJournal = this.durableJournalByProject.get(params.projectId) ?? [];
    const prevRev = existingJournal.length > 0 ? existingJournal[existingJournal.length - 1].newRevision : 0;
    this.durableJournalByProject.set(params.projectId, [
      ...existingJournal,
      {
        projectId: params.projectId,
        previousRevision: prevRev,
        newRevision: prevRev + 1,
        entry: params.entry,
        timestampMs: Date.now(),
      },
    ]);
    const updated = {
      ...existing,
      ...params.updatedProjectPatch,
      lastJournalEntry: params.entry,
      updatedAtMs: Date.now(),
    };
    this.memoryProjects.set(params.projectId, updated);
    return { ok: true, duplicate: false };
  }

  public async getStorageEstimate(): Promise<StorageUsageEstimate> {
    const listRes = await this.listProjects();
    let totalAudioBytes = 0;
    for (const rec of this.memoryProjects.values()) {
      if (rec?.file?.size) totalAudioBytes += Number(rec.file.size) || 0;
    }
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : null;
        return {
          usageBytes: est.usage ?? 0,
          quotaBytes: est.quota ?? 0,
          totalAudioBytes,
          projectCount: listRes.projects.length,
          persistentGranted: persisted,
        };
      } catch {
        // fallback below
      }
    }
    return {
      usageBytes: totalAudioBytes,
      quotaBytes: 512 * 1024 * 1024,
      totalAudioBytes,
      projectCount: listRes.projects.length,
      persistentGranted: null,
    };
  }

  public async clearAllProjects(): Promise<void> {
    this.memoryProjects.clear();
    this.historyByProject.clear();
    this.durableJournalByProject.clear();
    this.restoreCandidates.clear();
    if (typeof window !== 'undefined' && window.localStorage) {
      const listRes = await this.listProjects();
      for (const p of listRes.projects) {
        window.localStorage.removeItem(PROJECT_PAYLOAD_PREFIX + p.id);
      }
      window.localStorage.removeItem(HUB_LIST_KEY);
    }
  }
}

export const projectLibraryStore = new BrowserProjectLibraryStore();
