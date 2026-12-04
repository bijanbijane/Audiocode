import crypto from 'node:crypto';
import { exportTranscript } from '../utils/subtitleExporter.ts';

export const SHAHAB_SUBTITLE_CONTRACT_VERSION = '1.0.0';

export type SubtitleExportFormat = 'SRT_UTF8' | 'WEBVTT_UTF8' | 'JSON_SIDECAR' | 'TXT_UTF8';

export interface SubtitleEditorialProfile {
  readonly profileId: 'BROADCAST_FA' | 'CINEMA_PERSIAN' | 'SOCIAL_COMPACT';
  readonly maxCharsPerLine: number;
  readonly maxLinesPerCue: number;
  readonly minCueDurationMs: number;
  readonly maxCueDurationMs: number;
}

export interface SubtitleCue {
  readonly cueId: string;
  readonly index: number;
  readonly displayStartMs: number;
  readonly displayEndMs: number;
  readonly lines: readonly string[];
  readonly speakerDisplayLabel: string | null;
}

export interface SubtitleGenerationInput {
  readonly audioSha256: string;
  readonly transcriptRevisionId: string;
  readonly alignmentRequestId?: string;
  readonly diarizationRevisionId?: string | null;
  readonly profileId?: SubtitleEditorialProfile['profileId'];
  readonly mode?: 'SEGMENT_TIMED' | 'AUTO_SEGMENTED';
  readonly segments: readonly {
    readonly segmentId?: string;
    readonly text: string;
    readonly startMs: number;
    readonly endMs: number;
    readonly speakerDisplayLabel?: string | null;
  }[];
}

export interface ShahabSubtitleDocument {
  readonly documentId: string;
  readonly audioSha256: string;
  readonly transcriptRevisionId: string;
  readonly alignmentRequestId?: string;
  readonly diarizationRevisionId: string | null;
  readonly profile: SubtitleEditorialProfile;
  readonly mode: 'SEGMENT_TIMED' | 'AUTO_SEGMENTED';
  readonly cues: readonly SubtitleCue[];
  readonly qaReport: {
    readonly errorCount: number;
    readonly warningCount: number;
    readonly issues: readonly string[];
  };
}

export interface SubtitleExportArtifact {
  readonly format: SubtitleExportFormat;
  readonly mimeType: string;
  readonly contentUtf8: string;
  readonly sha256: string;
}

const DEFAULT_PROFILES: readonly SubtitleEditorialProfile[] = [
  {
    profileId: 'BROADCAST_FA',
    maxCharsPerLine: 42,
    maxLinesPerCue: 2,
    minCueDurationMs: 1000,
    maxCueDurationMs: 7000,
  },
  {
    profileId: 'CINEMA_PERSIAN',
    maxCharsPerLine: 38,
    maxLinesPerCue: 2,
    minCueDurationMs: 1200,
    maxCueDurationMs: 6500,
  },
  {
    profileId: 'SOCIAL_COMPACT',
    maxCharsPerLine: 32,
    maxLinesPerCue: 2,
    minCueDurationMs: 800,
    maxCueDurationMs: 5000,
  },
];

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= maxChars || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  if (lines.length <= maxLines) return lines;
  const head = lines.slice(0, maxLines - 1);
  head.push(lines.slice(maxLines - 1).join(' '));
  return head;
}

function evaluateQa(cues: readonly SubtitleCue[], profile: SubtitleEditorialProfile) {
  let errorCount = 0;
  let warningCount = 0;
  const issues: string[] = [];

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (cue.displayEndMs <= cue.displayStartMs) {
      errorCount += 1;
      issues.push(`${cue.cueId}: end time must exceed start time`);
    }
    const dur = cue.displayEndMs - cue.displayStartMs;
    if (dur < profile.minCueDurationMs) {
      warningCount += 1;
      issues.push(`${cue.cueId}: duration ${dur}ms below ${profile.minCueDurationMs}ms`);
    }
    if (dur > profile.maxCueDurationMs) {
      warningCount += 1;
      issues.push(`${cue.cueId}: duration ${dur}ms exceeds ${profile.maxCueDurationMs}ms`);
    }
    if (i > 0 && cue.displayStartMs < cues[i - 1].displayEndMs) {
      errorCount += 1;
      issues.push(`${cue.cueId}: overlaps previous cue ${cues[i - 1].cueId}`);
    }
  }

  return { errorCount, warningCount, issues };
}

export class ShahabSubtitleEngine {
  private readonly documents = new Map<string, ShahabSubtitleDocument>();

  public getProfiles(): readonly SubtitleEditorialProfile[] {
    return DEFAULT_PROFILES;
  }

  public generateSubtitles(input: SubtitleGenerationInput): ShahabSubtitleDocument {
    const profile =
      DEFAULT_PROFILES.find((p) => p.profileId === input.profileId) ?? DEFAULT_PROFILES[0];
    const documentId = `sub-${crypto.randomUUID()}`;
    const cues: SubtitleCue[] = input.segments.map((seg, idx) => ({
      cueId: seg.segmentId || `cue-${idx + 1}`,
      index: idx + 1,
      displayStartMs: Math.max(0, Math.round(seg.startMs)),
      displayEndMs: Math.max(Math.round(seg.startMs) + 1, Math.round(seg.endMs)),
      lines: wrapLines(seg.text, profile.maxCharsPerLine, profile.maxLinesPerCue),
      speakerDisplayLabel: seg.speakerDisplayLabel ?? null,
    }));

    const doc: ShahabSubtitleDocument = {
      documentId,
      audioSha256: input.audioSha256,
      transcriptRevisionId: input.transcriptRevisionId,
      alignmentRequestId: input.alignmentRequestId,
      diarizationRevisionId: input.diarizationRevisionId ?? null,
      profile,
      mode: input.mode ?? 'SEGMENT_TIMED',
      cues,
      qaReport: evaluateQa(cues, profile),
    };

    this.documents.set(documentId, doc);
    return doc;
  }

  public applyManualCueEdit(
    documentId: string,
    edit: {
      readonly cueId: string;
      readonly newLines?: readonly string[];
      readonly newDisplayStartMs?: number;
      readonly newDisplayEndMs?: number;
      readonly newSpeakerDisplayLabel?: string | null;
    },
  ): ShahabSubtitleDocument {
    const existing = this.documents.get(documentId);
    if (!existing) {
      throw new Error(`Subtitle document "${documentId}" not found.`);
    }
    const updatedCues = existing.cues.map((cue) => {
      if (cue.cueId !== edit.cueId) return cue;
      return {
        ...cue,
        lines: edit.newLines ? [...edit.newLines] : cue.lines,
        displayStartMs: edit.newDisplayStartMs ?? cue.displayStartMs,
        displayEndMs: edit.newDisplayEndMs ?? cue.displayEndMs,
        speakerDisplayLabel:
          edit.newSpeakerDisplayLabel !== undefined
            ? edit.newSpeakerDisplayLabel
            : cue.speakerDisplayLabel,
      };
    });

    const updated: ShahabSubtitleDocument = {
      ...existing,
      cues: updatedCues,
      qaReport: evaluateQa(updatedCues, existing.profile),
    };
    this.documents.set(documentId, updated);
    return updated;
  }

  public validateDependencyFreshness(
    doc: ShahabSubtitleDocument,
    currentUpstream: {
      readonly audioSha256: string;
      readonly transcriptRevisionId: string;
      readonly alignmentRequestId?: string;
      readonly diarizationRevisionId?: string | null;
    },
  ): { readonly fresh: boolean; readonly reasons: readonly string[] } {
    const reasons: string[] = [];
    if (doc.audioSha256 !== currentUpstream.audioSha256) reasons.push('AUDIO_SHA256_CHANGED');
    if (doc.transcriptRevisionId !== currentUpstream.transcriptRevisionId) {
      reasons.push('TRANSCRIPT_REVISION_CHANGED');
    }
    if (
      currentUpstream.alignmentRequestId !== undefined &&
      doc.alignmentRequestId !== currentUpstream.alignmentRequestId
    ) {
      reasons.push('ALIGNMENT_REQUEST_CHANGED');
    }
    if (
      currentUpstream.diarizationRevisionId !== undefined &&
      doc.diarizationRevisionId !== currentUpstream.diarizationRevisionId
    ) {
      reasons.push('DIARIZATION_REVISION_CHANGED');
    }
    return { fresh: reasons.length === 0, reasons };
  }
}

export function exportSubtitleDocument(
  document: ShahabSubtitleDocument,
  format: SubtitleExportFormat,
): SubtitleExportArtifact {
  const exportable = document.cues.map((cue) => ({
    id: cue.cueId,
    startSec: cue.displayStartMs / 1000,
    endSec: cue.displayEndMs / 1000,
    text: cue.lines.join('\n'),
    speaker: cue.speakerDisplayLabel ?? undefined,
    timestampGranularity: 'SEGMENT' as const,
    words: [] as const,
  }));

  let mimeType = 'text/plain; charset=utf-8';
  let contentUtf8: string;

  if (format === 'SRT_UTF8') {
    contentUtf8 = exportTranscript({
      format: 'srt',
      segments: exportable,
      includeSpeakerLabels: true,
    }).content;
    mimeType = 'application/x-subrip; charset=utf-8';
  } else if (format === 'WEBVTT_UTF8') {
    contentUtf8 = exportTranscript({
      format: 'vtt',
      segments: exportable,
      includeSpeakerLabels: true,
    }).content;
    mimeType = 'text/vtt; charset=utf-8';
  } else if (format === 'JSON_SIDECAR') {
    contentUtf8 = JSON.stringify(document, null, 2);
    mimeType = 'application/json; charset=utf-8';
  } else {
    contentUtf8 = exportTranscript({
      format: 'txt',
      segments: exportable,
      includeSpeakerLabels: true,
    }).content;
  }

  return {
    format,
    mimeType,
    contentUtf8,
    sha256: crypto.createHash('sha256').update(contentUtf8, 'utf8').digest('hex'),
  };
}
