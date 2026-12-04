import type {
  EditTransaction,
  FlickRange,
  PersianWordToken,
  RecommendationActionMode,
  SmartRecommendation,
  TimelineClip,
  Track,
} from '../contracts/v1_2';
import { flicksToSamples, msToFlicks, rangeDurationFlicks, rangesOverlap } from './timebase';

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

/**
 * Measures peak RMS energy (dBFS) on a track within `range` using raw PCM sources when available.
 * Used as an acoustic fallback when a peer track has active speech without ASR tokens.
 */
function measureTrackAcousticRmsDbfs(
  track: Track,
  range: FlickRange,
  pcmSources: Record<string, Float32Array>,
  sampleRate: number,
): number {
  let sumSq = 0;
  let totalSamples = 0;

  for (const clip of track.clips) {
    if (clip.muted || clip.kind === 'room-tone-fill') continue;
    const src = pcmSources[clip.assetId];
    if (!src || src.length === 0) continue;

    const overlapStart = Math.max(clip.timelineRange.startFlicks, range.startFlicks);
    const overlapEnd = Math.min(clip.timelineRange.endFlicks, range.endFlicks);
    if (overlapEnd <= overlapStart) continue;

    const clipStartSample = flicksToSamples(clip.timelineRange.startFlicks, sampleRate);
    const srcBase = flicksToSamples(clip.sourceStartFlicks, sampleRate);
    const sStart = Math.max(0, srcBase + (flicksToSamples(overlapStart, sampleRate) - clipStartSample));
    const sEnd = Math.min(
      src.length,
      srcBase + (flicksToSamples(overlapEnd, sampleRate) - clipStartSample),
    );

    const step = sEnd - sStart > 4096 ? 4 : 1;
    for (let i = sStart; i < sEnd; i += step) {
      const v = src[i];
      if (Number.isFinite(v)) {
        sumSq += v * v;
        totalSamples++;
      }
    }
  }

  if (totalSamples === 0) return -96;
  const rms = Math.sqrt(sumSq / totalSamples);
  if (rms <= 1e-6) return -96;
  return 20 * Math.log10(rms);
}

/**
 * Generates a bounded deterministic clip ID when splitting/cutting so repeated edits
 * never produce unbounded "-L-R-L-R..." identifier growth.
 */
function makeSplitPieceClipId(
  originalId: string,
  side: 'L' | 'R',
  startFlicks: number,
  endFlicks: number,
): string {
  const rootId = originalId.replace(/(?:-[LR])+$/, '').replace(/-s\d+e\d+$/, '');
  const candidate = `${originalId}-${side}`;
  if (candidate.length <= 48) return candidate;
  return `${rootId.slice(0, 24)}-${side}-s${Math.trunc(startFlicks / 705600)}e${Math.trunc(endFlicks / 705600)}`;
}

/**
 * Determines whether a cut on `targetTrackId` in `cutRange` can safely Ripple Delete
 * or must use In-Place Room Tone Suppression to protect multi-track sync.
 */
export function determineSyncSafeEditMode(
  tracks: Track[],
  targetTrackId: string,
  cutRange: FlickRange,
  tokens: PersianWordToken[],
  pcmSources?: Record<string, Float32Array>,
  sampleRate?: number,
): { mode: RecommendationActionMode; reasonFa: string } {
  const targetTrack = tracks.find((t) => t.id === targetTrackId);
  if (!targetTrack || !targetTrack.syncGroupId) {
    return {
      mode: 'sync-locked-ripple-cut',
      reasonFa: 'تک‌ترک یا خارج از گروه همگام‌سازی — برش زمانی (Ripple Cut) ایمن است.',
    };
  }

  const peerTracks = tracks.filter(
    (t) => t.id !== targetTrackId && t.syncGroupId === targetTrack.syncGroupId,
  );

  for (const peer of peerTracks) {
    if (peer.muted) continue;
    // Check if peer track has active non-disfluency/non-crosstalk speech tokens overlapping cutRange
    const peerActiveToken = tokens.find(
      (tok) =>
        tok.trackId === peer.id &&
        !tok.isCrosstalkSuppressed &&
        rangesOverlap(tok.range, cutRange),
    );
    if (peerActiveToken) {
      return {
        mode: 'in-place-room-tone-suppression',
        reasonFa: `حفاظت سینک چندترک: در این بازه «${peer.speakerLabel}» در حال صحبت است («${peerActiveToken.displayText}»)؛ جایگزینی درجا با Room Tone اعمال می‌شود تا همگام‌سازی ترک‌ها به هم نخورد.`,
      };
    }

    // Acoustic fallback: if peer has no ASR tokens in this window, still protect active audio energy (> -34 dBFS)
    if (pcmSources && sampleRate && sampleRate > 0) {
      const peerRmsDb = measureTrackAcousticRmsDbfs(peer, cutRange, pcmSources, sampleRate);
      if (peerRmsDb > -34) {
        return {
          mode: 'in-place-room-tone-suppression',
          reasonFa: `حفاظت آکوستیک سینک چندترک: در این بازه روی ترک «${peer.speakerLabel}» انرژی صوتی فعال (${peerRmsDb.toFixed(1)} dBFS) تشخیص داده شد؛ جایگزینی درجا با Room Tone اعمال می‌شود.`,
        };
      }
    }
  }

  return {
    mode: 'sync-locked-ripple-cut',
    reasonFa: 'تمام ترک‌های همگام در این بازه ساکت‌اند — برش هم‌زمان قفل‌شده (Sync-Locked Ripple Cut) مجاز است.',
  };
}

/** Removes `[cutRange.startFlicks, cutRange.endFlicks)` from a single track's clips and optionally shifts later clips */
function cutRangeFromClipList(
  clips: TimelineClip[],
  cutRange: FlickRange,
  shiftFollowingClips: boolean,
  replaceWithRoomToneAssetId?: string,
  trackId?: string,
): TimelineClip[] {
  const cutDur = rangeDurationFlicks(cutRange);
  if (cutDur <= 0) {
    return clips.map((c) => ({ ...c, timelineRange: { ...c.timelineRange } }));
  }
  const nextClips: TimelineClip[] = [];

  for (const clip of clips) {
    const r = clip.timelineRange;
    // Case 1: Completely before cutRange
    if (r.endFlicks <= cutRange.startFlicks) {
      nextClips.push({ ...clip, timelineRange: { ...r } });
      continue;
    }

    // Case 2: Completely after cutRange
    if (r.startFlicks >= cutRange.endFlicks) {
      nextClips.push({
        ...clip,
        timelineRange: shiftFollowingClips
          ? {
              startFlicks: r.startFlicks - cutDur,
              endFlicks: r.endFlicks - cutDur,
            }
          : { ...r },
      });
      continue;
    }

    // Case 3: Overlaps cutRange -> split into left/right pieces with protective 10ms micro-fades
    if (r.startFlicks < cutRange.startFlicks) {
      const leftDurMs = (cutRange.startFlicks - r.startFlicks) / 705_600;
      const maxFadeMs = Math.max(0, leftDurMs * 0.45);
      const safeFadeInMs = Math.min(clip.fadeInMs, maxFadeMs);
      const safeFadeOutMs = Math.min(Math.max(clip.fadeOutMs, 10), maxFadeMs);
      nextClips.push({
        ...clip,
        id: makeSplitPieceClipId(clip.id, 'L', r.startFlicks, cutRange.startFlicks),
        timelineRange: {
          startFlicks: r.startFlicks,
          endFlicks: cutRange.startFlicks,
        },
        fadeInMs: safeFadeInMs,
        fadeOutMs: safeFadeOutMs,
      });
    }

    if (!shiftFollowingClips && replaceWithRoomToneAssetId && trackId) {
      const fillStart = Math.max(r.startFlicks, cutRange.startFlicks);
      const fillEnd = Math.min(r.endFlicks, cutRange.endFlicks);
      if (fillEnd > fillStart) {
        const fillDurMs = (fillEnd - fillStart) / 705_600;
        const safeFillFadeMs = Math.min(10, Math.max(0, fillDurMs * 0.45));
        nextClips.push({
          id: `rt-${trackId}-${fillStart}-${fillEnd}`,
          assetId: replaceWithRoomToneAssetId,
          trackId,
          kind: 'room-tone-fill',
          timelineRange: { startFlicks: fillStart, endFlicks: fillEnd },
          sourceStartFlicks: 0,
          fadeInMs: safeFillFadeMs,
          fadeOutMs: safeFillFadeMs,
          gainDb: 0,
          muted: false,
        });
      }
    }

    if (r.endFlicks > cutRange.endFlicks) {
      const consumedFromClipStart = cutRange.endFlicks - r.startFlicks;
      const rightStart = shiftFollowingClips ? cutRange.endFlicks - cutDur : cutRange.endFlicks;
      const rightEnd = shiftFollowingClips ? r.endFlicks - cutDur : r.endFlicks;
      const rightDurMs = (rightEnd - rightStart) / 705_600;
      const maxFadeMs = Math.max(0, rightDurMs * 0.45);
      const safeFadeInMs = Math.min(Math.max(clip.fadeInMs, 10), maxFadeMs);
      const safeFadeOutMs = Math.min(clip.fadeOutMs, maxFadeMs);
      nextClips.push({
        ...clip,
        id: makeSplitPieceClipId(clip.id, 'R', rightStart, rightEnd),
        timelineRange: {
          startFlicks: rightStart,
          endFlicks: rightEnd,
        },
        sourceStartFlicks: clip.sourceStartFlicks + consumedFromClipStart,
        fadeInMs: safeFadeInMs,
        fadeOutMs: safeFadeOutMs,
      });
    }
  }

  return nextClips;
}

export function applySyncSafeCut(
  tracks: Track[],
  targetTrackId: string,
  cutRange: FlickRange,
  mode: RecommendationActionMode,
  scope: 'track' | 'all' = 'all',
): Track[] {
  const targetTrack = tracks.find((t) => t.id === targetTrackId);
  if (!targetTrack) return tracks;

  if (mode === 'sync-locked-ripple-cut') {
    const syncGroup = targetTrack.syncGroupId;
    return tracks.map((t) => {
      const shouldApply =
        t.id === targetTrackId ||
        (scope === 'all' && syncGroup !== null && t.syncGroupId === syncGroup);
      if (!shouldApply) return t;
      return {
        ...t,
        clips: cutRangeFromClipList(t.clips, cutRange, true),
      };
    });
  }

  // In-Place Room Tone Suppression: only affects targetTrackId, preserves timeline length & sync!
  return tracks.map((t) => {
    if (t.id !== targetTrackId) return t;
    const primaryAssetId =
      t.clips.find((c) => c.kind === 'speech')?.assetId ?? t.clips[0]?.assetId ?? 'asset-1';
    return {
      ...t,
      clips: cutRangeFromClipList(t.clips, cutRange, false, primaryAssetId, t.id),
    };
  });
}

/**
 * Projects word-level Persian tokens through a timeline edit so transcript highlighting,
 * click-to-seek, and subsequent text-based edits stay 100% synchronized with audio clips.
 */
export function projectTokensAfterCut(
  tokens: PersianWordToken[],
  tracks: Track[],
  targetTrackId: string,
  cutRange: FlickRange,
  mode: RecommendationActionMode,
  scope: 'track' | 'all' = 'all',
): PersianWordToken[] {
  const targetTrack = tracks.find((t) => t.id === targetTrackId);
  if (!targetTrack) return cloneTokens(tokens);

  const cutDur = rangeDurationFlicks(cutRange);
  if (cutDur <= 0) return cloneTokens(tokens);

  if (mode === 'in-place-room-tone-suppression') {
    return tokens.map((tok) => {
      if (tok.trackId !== targetTrackId || !rangesOverlap(tok.range, cutRange)) {
        return { ...tok, range: { ...tok.range } };
      }
      const overlapStart = Math.max(tok.range.startFlicks, cutRange.startFlicks);
      const overlapEnd = Math.min(tok.range.endFlicks, cutRange.endFlicks);
      const tokDur = Math.max(1, rangeDurationFlicks(tok.range));
      // Mark suppressed if >= 35% of the word falls inside the room-tone fill range
      if ((overlapEnd - overlapStart) / tokDur >= 0.35) {
        return {
          ...tok,
          range: { ...tok.range },
          isCrosstalkSuppressed: true,
        };
      }
      return { ...tok, range: { ...tok.range } };
    });
  }

  // sync-locked-ripple-cut: all tracks in the same syncGroupId (or targetTrackId) shift time
  const syncGroup = targetTrack.syncGroupId;
  const affectedTrackIds = new Set(
    tracks
      .filter((t) => t.id === targetTrackId || (scope === 'all' && syncGroup !== null && t.syncGroupId === syncGroup))
      .map((t) => t.id),
  );

  const projected: PersianWordToken[] = [];
  for (const tok of tokens) {
    if (!affectedTrackIds.has(tok.trackId)) {
      projected.push({ ...tok, range: { ...tok.range } });
      continue;
    }

    const r = tok.range;
    // 1. Token is completely before cutRange
    if (r.endFlicks <= cutRange.startFlicks) {
      projected.push({ ...tok, range: { ...r } });
      continue;
    }

    // 2. Token is completely after cutRange -> shift backward by cutDur
    if (r.startFlicks >= cutRange.endFlicks) {
      projected.push({
        ...tok,
        range: {
          startFlicks: Math.max(0, r.startFlicks - cutDur),
          endFlicks: Math.max(1, r.endFlicks - cutDur),
        },
      });
      continue;
    }

    // 3. Token overlaps cutRange: check how much of the word remains outside cutRange
    const overlapStart = Math.max(r.startFlicks, cutRange.startFlicks);
    const overlapEnd = Math.min(r.endFlicks, cutRange.endFlicks);
    const overlapDur = Math.max(0, overlapEnd - overlapStart);
    const tokDur = Math.max(1, rangeDurationFlicks(r));

    // If >= 45% of the token was cut, remove the word token from the active timeline
    if (overlapDur / tokDur >= 0.45) {
      continue;
    }

    // Otherwise trim the boundary and shift if needed
    if (r.startFlicks < cutRange.startFlicks && r.endFlicks <= cutRange.endFlicks) {
      projected.push({
        ...tok,
        range: {
          startFlicks: r.startFlicks,
          endFlicks: cutRange.startFlicks,
        },
      });
    } else if (r.startFlicks >= cutRange.startFlicks && r.endFlicks > cutRange.endFlicks) {
      projected.push({
        ...tok,
        range: {
          startFlicks: cutRange.startFlicks,
          endFlicks: Math.max(cutRange.startFlicks + 1, r.endFlicks - cutDur),
        },
      });
    } else if (r.startFlicks < cutRange.startFlicks && r.endFlicks > cutRange.endFlicks) {
      // Strictly interior cut removing < 45% of the token: preserve token with reduced duration
      projected.push({
        ...tok,
        range: {
          startFlicks: r.startFlicks,
          endFlicks: Math.max(r.startFlicks + 1, r.endFlicks - cutDur),
        },
      });
    }
  }

  return projected;
}

/**
 * Projects pending SmartRecommendations through a timeline cut so subsequent suggestion markers
 * on the waveform and in the suggestions panel remain aligned with shifted audio.
 */
export function projectRecommendationsAfterCut(
  recommendations: SmartRecommendation[],
  tracks: Track[],
  targetTrackId: string,
  cutRange: FlickRange,
  mode: RecommendationActionMode,
  acceptedRecId?: string,
): SmartRecommendation[] {
  const targetTrack = tracks.find((t) => t.id === targetTrackId);
  const cutDur = rangeDurationFlicks(cutRange);
  const syncGroup = targetTrack?.syncGroupId ?? null;
  const affectedTrackIds = new Set(
    tracks
      .filter((t) => t.id === targetTrackId || (syncGroup !== null && t.syncGroupId === syncGroup))
      .map((t) => t.id),
  );

  const shiftFlickRange = (r: FlickRange, delta: number): FlickRange => {
    const startFlicks = Math.max(0, r.startFlicks - delta);
    return {
      startFlicks,
      endFlicks: Math.max(startFlicks + 1, r.endFlicks - delta),
    };
  };

  return recommendations.map((rec) => {
    const cloned = cloneRecommendations([rec])[0];
    if (acceptedRecId && cloned.id === acceptedRecId) {
      return { ...cloned, status: 'Accepted' };
    }

    if (mode === 'in-place-room-tone-suppression') {
      if (
        cloned.status === 'Pending' &&
        cloned.trackId === targetTrackId &&
        rangesOverlap(cloned.boundary.snappedRange, cutRange)
      ) {
        return { ...cloned, status: 'Superseded' };
      }
      return cloned;
    }

    // Ripple cut
    if (!affectedTrackIds.has(cloned.trackId)) {
      return cloned;
    }

    const r = cloned.boundary.snappedRange;
    if (r.endFlicks <= cutRange.startFlicks) {
      return cloned;
    }

    if (r.startFlicks >= cutRange.endFlicks) {
      return {
        ...cloned,
        range: shiftFlickRange(cloned.range, cutDur),
        boundary: {
          ...cloned.boundary,
          rawRange: shiftFlickRange(cloned.boundary.rawRange, cutDur),
          snappedRange: shiftFlickRange(cloned.boundary.snappedRange, cutDur),
        },
      };
    }

    // Overlaps the cut range
    if (cloned.status === 'Pending') {
      return { ...cloned, status: 'Superseded' };
    }
    return cloned;
  });
}

/**
 * Splits clips at `playheadFlicks` on `targetTrackId` (or across all synced tracks when `targetTrackId` is omitted)
 * with 10ms micro-crossfades to prevent boundary clicks.
 */
export function splitTrackClipsAtPlayhead(
  tracks: Track[],
  playheadFlicks: number,
  targetTrackId?: string,
): { tracks: Track[]; splitCount: number } {
  const minEdgeFlicks = msToFlicks(40); // Prevent microscopic <40ms slivers
  let splitCount = 0;

  const nextTracks = tracks.map((track) => {
    if (targetTrackId && track.id !== targetTrackId) {
      return {
        ...track,
        clips: track.clips.map((c) => ({ ...c, timelineRange: { ...c.timelineRange } })),
      };
    }

    const nextClips: TimelineClip[] = [];
    for (const clip of track.clips) {
      const r = clip.timelineRange;
      if (
        playheadFlicks > r.startFlicks + minEdgeFlicks &&
        playheadFlicks < r.endFlicks - minEdgeFlicks
      ) {
        splitCount++;
        const leftDuration = playheadFlicks - r.startFlicks;
        const rightDuration = r.endFlicks - playheadFlicks;
        const leftMaxFadeMs = Math.max(0, (leftDuration / 705_600) * 0.45);
        const rightMaxFadeMs = Math.max(0, (rightDuration / 705_600) * 0.45);
        nextClips.push({
          ...clip,
          id: makeSplitPieceClipId(clip.id, 'L', r.startFlicks, playheadFlicks),
          timelineRange: {
            startFlicks: r.startFlicks,
            endFlicks: playheadFlicks,
          },
          fadeInMs: Math.min(clip.fadeInMs, leftMaxFadeMs),
          fadeOutMs: Math.min(Math.max(clip.fadeOutMs, 10), leftMaxFadeMs),
        });
        nextClips.push({
          ...clip,
          id: makeSplitPieceClipId(clip.id, 'R', playheadFlicks, r.endFlicks),
          timelineRange: {
            startFlicks: playheadFlicks,
            endFlicks: r.endFlicks,
          },
          sourceStartFlicks:
            clip.kind === 'speech' ? clip.sourceStartFlicks + leftDuration : 0,
          fadeInMs: Math.min(Math.max(clip.fadeInMs, 10), rightMaxFadeMs),
          fadeOutMs: Math.min(clip.fadeOutMs, rightMaxFadeMs),
        });
      } else {
        nextClips.push({ ...clip, timelineRange: { ...r } });
      }
    }

    return {
      ...track,
      clips: nextClips,
    };
  });

  return { tracks: nextTracks, splitCount };
}

/**
 * Computes the bounding cut range and track for one or more selected word tokens in the transcript
 * to enable direct Descript-style Text-Based Audio Editing.
 */
export function computeMultiWordCutRange(
  tokens: PersianWordToken[],
  selectedTokenIds: readonly string[],
): {
  trackId: string;
  range: FlickRange;
  combinedText: string;
  hasTrailingEzafeRisk: boolean;
  ezafeWarningFa?: string;
} | null {
  if (selectedTokenIds.length === 0) return null;
  const selectedSet = new Set(selectedTokenIds);
  const matched = tokens.filter((t) => selectedSet.has(t.id));
  if (matched.length === 0) return null;

  const primaryTrackId = matched[0].trackId;
  const sameTrackTokens = matched
    .filter((t) => t.trackId === primaryTrackId)
    .sort((a, b) => a.range.startFlicks - b.range.startFlicks);

  const startFlicks = sameTrackTokens[0].range.startFlicks;
  const endFlicks = sameTrackTokens[sameTrackTokens.length - 1].range.endFlicks;
  const combinedText = sameTrackTokens.map((t) => t.displayText).join(' ');

  // Check if the immediately preceding token on the same track has a trailing Ezafe risk
  const trackTokens = tokens
    .filter((t) => t.trackId === primaryTrackId)
    .sort((a, b) => a.range.startFlicks - b.range.startFlicks);
  const firstIdx = trackTokens.findIndex((t) => t.id === sameTrackTokens[0].id);
  const prevToken = firstIdx > 0 ? trackTokens[firstIdx - 1] : undefined;
  const hasTrailingEzafeRisk = Boolean(prevToken?.hasTrailingEzafeRisk);

  return {
    trackId: primaryTrackId,
    range: { startFlicks, endFlicks },
    combinedText,
    hasTrailingEzafeRisk,
    ezafeWarningFa: hasTrailingEzafeRisk
      ? `هشدار آوایی: کلمه قبلی («${prevToken?.displayText}») دارای کسره اضافه «ـِ» است؛ برش با Micro-Crossfade نرم انجام می‌شود.`
      : undefined,
  };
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
): Track[] {
  const targetTrack = tracks.find((t) => t.id === targetTrackId);
  const syncGroupId = targetTrack?.syncGroupId ?? null;

  return tracks.map((trk) => {
    const affected =
      mode === 'sync-locked-ripple-cut'
        ? trk.id === targetTrackId || (syncGroupId !== null && trk.syncGroupId === syncGroupId)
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
): PersianWordToken[] {
  if (mode === 'in-place-room-tone-suppression') {
    return cloneTokens(tokens);
  }
  const targetTrack = tracksBefore.find((t) => t.id === targetTrackId);
  const syncGroupId = targetTrack?.syncGroupId ?? null;
  const affectedTrackIds = new Set(
    tracksBefore
      .filter(
        (t) => t.id === targetTrackId || (syncGroupId !== null && t.syncGroupId === syncGroupId),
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
