import type {
  EditTransaction,
  FlickRange,
  PersianWordToken,
  RecommendationActionMode,
  SmartRecommendation,
  TimelineClip,
  Track,
} from '../contracts/v1_2';

export function cloneTracks(tracks: readonly Track[]): Track[] {
  return tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) => ({
      ...c,
      timelineRange: { ...c.timelineRange },
    })),
  }));
}

export function cloneTokens(tokens: readonly PersianWordToken[]): PersianWordToken[] {
  return tokens.map((tok) => ({
    ...tok,
    range: { ...tok.range },
    characterSpans: tok.characterSpans ? tok.characterSpans.map((s) => ({ ...s })) : undefined,
    nBestAlternatives: tok.nBestAlternatives ? tok.nBestAlternatives.map((a) => ({ ...a })) : undefined,
  }));
}

export function cloneRecommendations(recs: readonly SmartRecommendation[]): SmartRecommendation[] {
  return recs.map((r) => ({
    ...r,
    range: { ...r.range },
    boundary: {
      ...r.boundary,
      rawRange: { ...r.boundary.rawRange },
      snappedRange: { ...r.boundary.snappedRange },
    },
  }));
}

export function computeTimelineDurationFlicks(tracks: readonly Track[]): number {
  let maxEnd = 0;
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (clip.timelineRange.endFlicks > maxEnd) {
        maxEnd = clip.timelineRange.endFlicks;
      }
    }
  }
  return maxEnd;
}

export function computeMultiWordCutRange(
  tokens: readonly PersianWordToken[],
  selectedTokenIds: readonly string[],
): {
  readonly trackId: string;
  readonly range: FlickRange;
  readonly combinedText: string;
} | null {
  if (selectedTokenIds.length === 0) return null;
  const idSet = new Set(selectedTokenIds);
  const selected = tokens
    .filter((t) => idSet.has(t.id))
    .sort((a, b) => a.range.startFlicks - b.range.startFlicks);
  if (selected.length === 0) return null;

  const trackId = selected[0].trackId;
  let minStart = Infinity;
  let maxEnd = 0;
  for (const t of selected) {
    if (t.range.startFlicks < minStart) minStart = t.range.startFlicks;
    if (t.range.endFlicks > maxEnd) maxEnd = t.range.endFlicks;
  }
  if (!Number.isFinite(minStart) || maxEnd <= minStart) return null;
  return {
    trackId,
    range: { startFlicks: minStart, endFlicks: maxEnd },
    combinedText: selected.map((t) => t.displayText || t.originalText).join(' '),
  };
}

export function determineSyncSafeEditMode(
  tracks: readonly Track[],
  targetTrackId: string,
  cutRange: FlickRange,
  tokens: readonly PersianWordToken[],
  _pcmSources?: Record<string, Float32Array>,
  _sampleRate?: number,
): { readonly mode: RecommendationActionMode; readonly reasonFa: string } {
  const targetTrack = tracks.find((t) => t.id === targetTrackId);
  if (!targetTrack || !targetTrack.syncGroupId) {
    return {
      mode: 'sync-locked-ripple-cut',
      reasonFa: 'برش همگام روی تایم‌لاین تک‌ترک ایمن است.',
    };
  }

  const peerActiveSpeech = tokens.some(
    (tok) =>
      tok.trackId !== targetTrackId &&
      tok.range.endFlicks > cutRange.startFlicks &&
      tok.range.startFlicks < cutRange.endFlicks,
  );
  if (peerActiveSpeech) {
    return {
      mode: 'in-place-room-tone-suppression',
      reasonFa: 'گوینده هم‌گروه در این بازه در حال صحبت است؛ جایگزینی درجا با Room Tone انجام می‌شود.',
    };
  }
  return {
    mode: 'sync-locked-ripple-cut',
    reasonFa: 'هم‌زمانی تمام ترک‌های هم‌گروه با برش Ripple حفظ می‌شود.',
  };
}

function cutClipsInRange(
  clips: readonly TimelineClip[],
  cutRange: FlickRange,
  mode: RecommendationActionMode,
): TimelineClip[] {
  const cutStart = cutRange.startFlicks;
  const cutEnd = cutRange.endFlicks;
  const cutLen = cutEnd - cutStart;
  if (cutLen <= 0) return clips.map((c) => ({ ...c, timelineRange: { ...c.timelineRange } }));

  const out: TimelineClip[] = [];
  for (const clip of clips) {
    const cs = clip.timelineRange.startFlicks;
    const ce = clip.timelineRange.endFlicks;

    if (mode === 'in-place-room-tone-suppression') {
      if (ce <= cutStart || cs >= cutEnd) {
        out.push({ ...clip, timelineRange: { ...clip.timelineRange } });
        continue;
      }
      if (cs < cutStart) {
        out.push({
          ...clip,
          id: `${clip.id}_l`,
          timelineRange: { startFlicks: cs, endFlicks: cutStart },
        });
      }
      const rtStart = Math.max(cs, cutStart);
      const rtEnd = Math.min(ce, cutEnd);
      if (rtEnd > rtStart) {
        out.push({
          ...clip,
          id: `${clip.id}_rt_${rtStart}`,
          kind: 'room-tone-fill',
          timelineRange: { startFlicks: rtStart, endFlicks: rtEnd },
          sourceStartFlicks: clip.sourceStartFlicks + (rtStart - cs),
          fadeInMs: 10,
          fadeOutMs: 10,
        });
      }
      if (ce > cutEnd) {
        out.push({
          ...clip,
          id: `${clip.id}_r`,
          timelineRange: { startFlicks: cutEnd, endFlicks: ce },
          sourceStartFlicks: clip.sourceStartFlicks + (cutEnd - cs),
        });
      }
    } else {
      // sync-locked-ripple-cut
      if (ce <= cutStart) {
        out.push({ ...clip, timelineRange: { ...clip.timelineRange } });
      } else if (cs >= cutEnd) {
        out.push({
          ...clip,
          timelineRange: { startFlicks: cs - cutLen, endFlicks: ce - cutLen },
        });
      } else {
        if (cs < cutStart) {
          out.push({
            ...clip,
            id: `${clip.id}_l`,
            timelineRange: { startFlicks: cs, endFlicks: cutStart },
            fadeOutMs: Math.max(clip.fadeOutMs, 8),
          });
        }
        if (ce > cutEnd) {
          out.push({
            ...clip,
            id: `${clip.id}_r`,
            timelineRange: { startFlicks: cutStart, endFlicks: ce - cutLen },
            sourceStartFlicks: clip.sourceStartFlicks + (cutEnd - cs),
            fadeInMs: Math.max(clip.fadeInMs, 8),
          });
        }
      }
    }
  }
  return out;
}

export function applySyncSafeCut(
  tracks: readonly Track[],
  targetTrackId: string,
  cutRange: FlickRange,
  mode: RecommendationActionMode,
  scope: 'track' | 'all' = 'all',
): Track[] {
  const targetTrack = tracks.find((t) => t.id === targetTrackId);
  const syncGroupId = targetTrack?.syncGroupId ?? null;

  return tracks.map((trk) => {
    const affected =
      mode === 'sync-locked-ripple-cut'
        ? trk.id === targetTrackId ||
          (scope === 'all' && syncGroupId !== null && trk.syncGroupId === syncGroupId)
        : trk.id === targetTrackId;

    if (!affected) {
      return { ...trk, clips: trk.clips.map((c) => ({ ...c, timelineRange: { ...c.timelineRange } })) };
    }
    return {
      ...trk,
      clips: cutClipsInRange(trk.clips, cutRange, mode),
    };
  });
}

export function projectTokensAfterCut(
  tokens: readonly PersianWordToken[],
  tracksBefore: readonly Track[],
  targetTrackId: string,
  cutRange: FlickRange,
  mode: RecommendationActionMode,
  scope: 'track' | 'all' = 'all',
): PersianWordToken[] {
  if (mode === 'in-place-room-tone-suppression') {
    return cloneTokens(tokens);
  }
  const targetTrack = tracksBefore.find((t) => t.id === targetTrackId);
  const syncGroupId = targetTrack?.syncGroupId ?? null;
  const affectedTrackIds = new Set(
    tracksBefore
      .filter(
      (t) =>
        t.id === targetTrackId ||
        (scope === 'all' && syncGroupId !== null && t.syncGroupId === syncGroupId),
      )
      .map((t) => t.id),
  );

  const cutStart = cutRange.startFlicks;
  const cutEnd = cutRange.endFlicks;
  const cutLen = cutEnd - cutStart;
  if (cutLen <= 0) return cloneTokens(tokens);

  const next: PersianWordToken[] = [];
  for (const tok of tokens) {
    if (!affectedTrackIds.has(tok.trackId)) {
      next.push({ ...tok, range: { ...tok.range } });
      continue;
    }
    const ts = tok.range.startFlicks;
    const te = tok.range.endFlicks;
    if (te <= cutStart) {
      next.push({ ...tok, range: { ...tok.range } });
    } else if (ts >= cutEnd) {
      next.push({
        ...tok,
        range: { startFlicks: ts - cutLen, endFlicks: te - cutLen },
      });
    } else if (ts < cutStart && te > cutEnd) {
      next.push({
        ...tok,
        range: { startFlicks: ts, endFlicks: te - cutLen },
      });
    }
    // Tokens completely inside cutRange are removed from active timeline projection
  }
  return next;
}

export function projectRecommendationsAfterCut(
  recommendations: readonly SmartRecommendation[],
  tracksBefore: readonly Track[],
  targetTrackId: string,
  cutRange: FlickRange,
  mode: RecommendationActionMode,
  acceptedRecommendationId?: string,
): SmartRecommendation[] {
  const cutStart = cutRange.startFlicks;
  const cutEnd = cutRange.endFlicks;
  const cutLen = cutEnd - cutStart;
  const targetTrack = tracksBefore.find((t) => t.id === targetTrackId);
  const syncGroupId = targetTrack?.syncGroupId ?? null;

  return recommendations.map((rec) => {
    if (acceptedRecommendationId && rec.id === acceptedRecommendationId) {
      return { ...rec, status: 'Accepted' };
    }
    if (mode !== 'sync-locked-ripple-cut' || cutLen <= 0) {
      return { ...rec, range: { ...rec.range }, boundary: { ...rec.boundary } };
    }
    const recTrack = tracksBefore.find((t) => t.id === rec.trackId);
    const sameSync =
      rec.trackId === targetTrackId ||
      (syncGroupId !== null && recTrack?.syncGroupId === syncGroupId);
    if (!sameSync) {
      return { ...rec, range: { ...rec.range }, boundary: { ...rec.boundary } };
    }
    const rs = rec.boundary.snappedRange.startFlicks;
    const re = rec.boundary.snappedRange.endFlicks;
    if (rs >= cutEnd) {
      const shifted: FlickRange = { startFlicks: rs - cutLen, endFlicks: re - cutLen };
      return {
        ...rec,
        range: shifted,
        boundary: {
          ...rec.boundary,
          rawRange: {
            startFlicks: Math.max(0, rec.boundary.rawRange.startFlicks - cutLen),
            endFlicks: Math.max(0, rec.boundary.rawRange.endFlicks - cutLen),
          },
          snappedRange: shifted,
        },
      };
    }
    if (re > cutStart && rs < cutEnd && rec.status === 'Pending') {
      return { ...rec, status: 'Invalidated' };
    }
    return { ...rec, range: { ...rec.range }, boundary: { ...rec.boundary } };
  });
}

export function splitTrackClipsAtPlayhead(
  tracks: readonly Track[],
  playheadFlicks: number,
): { readonly tracks: Track[]; readonly splitCount: number } {
  let splitCount = 0;
  const nextTracks = tracks.map((trk) => {
    const nextClips: TimelineClip[] = [];
    for (const clip of trk.clips) {
      const s = clip.timelineRange.startFlicks;
      const e = clip.timelineRange.endFlicks;
      if (playheadFlicks > s + 10_000 && playheadFlicks < e - 10_000) {
        splitCount++;
        const offset = playheadFlicks - s;
        nextClips.push({
          ...clip,
          id: `${clip.id}_spL_${playheadFlicks}`,
          timelineRange: { startFlicks: s, endFlicks: playheadFlicks },
          fadeOutMs: Math.max(clip.fadeOutMs, 6),
        });
        nextClips.push({
          ...clip,
          id: `${clip.id}_spR_${playheadFlicks}`,
          timelineRange: { startFlicks: playheadFlicks, endFlicks: e },
          sourceStartFlicks: clip.sourceStartFlicks + offset,
          fadeInMs: Math.max(clip.fadeInMs, 6),
        });
      } else {
        nextClips.push({ ...clip, timelineRange: { ...clip.timelineRange } });
      }
    }
    return { ...trk, clips: nextClips };
  });
  return { tracks: nextTracks, splitCount };
}

export function applyBatchRecommendationsAtomically(params: {
  readonly tracks: readonly Track[];
  readonly tokens: readonly PersianWordToken[];
  readonly recommendations: readonly SmartRecommendation[];
  readonly pcmSources?: Record<string, Float32Array>;
  readonly sampleRate?: number;
}): {
  readonly tracks: Track[];
  readonly tokens: PersianWordToken[];
  readonly recommendations: SmartRecommendation[];
  readonly appliedCount: number;
  readonly rippleCutCount: number;
  readonly roomToneCount: number;
} {
  let curTracks = cloneTracks(params.tracks);
  let curTokens = cloneTokens(params.tokens);
  let curRecs = cloneRecommendations(params.recommendations);
  let appliedCount = 0;
  let rippleCutCount = 0;
  let roomToneCount = 0;

  const pendingSorted = curRecs
    .filter((r) => r.status === 'Pending')
    .sort((a, b) => b.boundary.snappedRange.startFlicks - a.boundary.snappedRange.startFlicks);

  for (const rec of pendingSorted) {
    const live = curRecs.find((r) => r.id === rec.id);
    if (!live || live.status !== 'Pending') continue;
    const safety = determineSyncSafeEditMode(
      curTracks,
      live.trackId,
      live.boundary.snappedRange,
      curTokens,
      params.pcmSources,
      params.sampleRate,
    );
    const mode =
      live.recommendedMode === 'in-place-room-tone-suppression' ||
      safety.mode === 'in-place-room-tone-suppression'
        ? 'in-place-room-tone-suppression'
        : 'sync-locked-ripple-cut';

    const prevTracks = curTracks;
    curTracks = applySyncSafeCut(prevTracks, live.trackId, live.boundary.snappedRange, mode);
    curTokens = projectTokensAfterCut(curTokens, prevTracks, live.trackId, live.boundary.snappedRange, mode);
    curRecs = projectRecommendationsAfterCut(
      curRecs,
      prevTracks,
      live.trackId,
      live.boundary.snappedRange,
      mode,
      live.id,
    );
    appliedCount++;
    if (mode === 'sync-locked-ripple-cut') rippleCutCount++;
    else roomToneCount++;
  }

  return {
    tracks: curTracks,
    tokens: curTokens,
    recommendations: curRecs,
    appliedCount,
    rippleCutCount,
    roomToneCount,
  };
}

export class TimelineHistoryManager {
  private undoStack: EditTransaction[] = [];
  private redoStack: EditTransaction[] = [];
  private txSeq = 0;

  public commitTransaction(
    tx: Omit<EditTransaction, 'operationId' | 'projectVersion' | 'timestamp' | 'commitStatus'>,
  ): EditTransaction {
    const fullTx: EditTransaction = {
      ...tx,
      operationId: `tx_${Date.now()}_${++this.txSeq}`,
      projectVersion: this.txSeq,
      timestamp: Date.now(),
      commitStatus: 'committed',
    };

    if (
      tx.coalescingKey &&
      this.undoStack.length > 0 &&
      this.undoStack[this.undoStack.length - 1].coalescingKey === tx.coalescingKey
    ) {
      const prev = this.undoStack[this.undoStack.length - 1];
      this.undoStack[this.undoStack.length - 1] = {
        ...fullTx,
        beforeTracks: prev.beforeTracks,
        beforeTokens: prev.beforeTokens,
        beforeRecommendations: prev.beforeRecommendations,
        beforeDsp: prev.beforeDsp,
        beforePcmSources: prev.beforePcmSources,
        beforeAssets: prev.beforeAssets,
        beforeEqResponseCurveDb: prev.beforeEqResponseCurveDb,
      };
    } else {
      this.undoStack.push(fullTx);
    }
    this.redoStack = [];
    return fullTx;
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public undo(): EditTransaction | null {
    const tx = this.undoStack.pop();
    if (!tx) return null;
    this.redoStack.push({ ...tx, commitStatus: 'reverted' });
    return tx;
  }

  public redo(): EditTransaction | null {
    const tx = this.redoStack.pop();
    if (!tx) return null;
    this.undoStack.push({ ...tx, commitStatus: 'committed' });
    return tx;
  }

  public getHistory(): EditTransaction[] {
    return [...this.undoStack];
  }

  public getUndoStack(): EditTransaction[] {
    return [...this.undoStack];
  }

  public getRedoStack(): EditTransaction[] {
    return [...this.redoStack];
  }

  public restoreHistory(undo: readonly EditTransaction[], redo: readonly EditTransaction[]): void {
    this.undoStack = [...undo];
    this.redoStack = [...redo];
  }
}
