export type TranscriptExportFormat = 'txt' | 'srt' | 'vtt' | 'json';

export interface ExportableTranscriptSegment {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly text: string;
  readonly language?: string;
  readonly speaker?: string;
  readonly timestampGranularity: 'SEGMENT' | 'WORD';
  readonly words: readonly unknown[];
}

export interface ExportTranscriptRequest {
  readonly format: TranscriptExportFormat;
  readonly segments: readonly ExportableTranscriptSegment[];
  readonly selectedIds?: readonly string[];
  readonly timelineOffsetSec?: number;
  readonly includeSpeakerLabels?: boolean;
  readonly metadata?: Record<string, unknown>;
}

export interface ExportTranscriptOutput {
  readonly format: TranscriptExportFormat;
  readonly segmentCount: number;
  readonly content: string;
}

function splitTimeParts(sec: number): {
  readonly hours: string;
  readonly minutes: string;
  readonly seconds: string;
  readonly millis: string;
} {
  const safeSec = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const totalMs = Math.round(safeSec * 1000);
  const ms = totalMs % 1000;
  const totalWholeSec = Math.floor(totalMs / 1000);
  const s = totalWholeSec % 60;
  const totalMinutes = Math.floor(totalWholeSec / 60);
  const m = totalMinutes % 60;
  const h = Math.floor(totalMinutes / 60);
  return {
    hours: String(h).padStart(2, '0'),
    minutes: String(m).padStart(2, '0'),
    seconds: String(s).padStart(2, '0'),
    millis: String(ms).padStart(3, '0'),
  };
}

export function formatSrtTimestamp(sec: number): string {
  const p = splitTimeParts(sec);
  return `${p.hours}:${p.minutes}:${p.seconds},${p.millis}`;
}

export function formatVttTimestamp(sec: number): string {
  const p = splitTimeParts(sec);
  return `${p.hours}:${p.minutes}:${p.seconds}.${p.millis}`;
}

export function exportTranscript(request: ExportTranscriptRequest): ExportTranscriptOutput {
  const selectedSet =
    request.selectedIds && request.selectedIds.length > 0
      ? new Set(request.selectedIds)
      : null;
  const filtered = selectedSet
    ? request.segments.filter((s) => selectedSet.has(s.id))
    : [...request.segments];
  const offset = Number.isFinite(request.timelineOffsetSec) ? (request.timelineOffsetSec ?? 0) : 0;

  const shifted = filtered.map((seg) => {
    const startSec = Math.max(0, Number((seg.startSec + offset).toFixed(3)));
    const endSec = Math.max(startSec, Number((seg.endSec + offset).toFixed(3)));
    return {
      ...seg,
      startSec,
      endSec,
      words: Array.isArray(seg.words) ? [...seg.words] : [],
    };
  });

  const formatLine = (seg: ExportableTranscriptSegment): string => {
    if (request.includeSpeakerLabels && seg.speaker && seg.speaker.trim().length > 0) {
      return `[${seg.speaker.trim()}] ${seg.text}`;
    }
    return seg.text;
  };

  if (request.format === 'txt') {
    return {
      format: 'txt',
      segmentCount: shifted.length,
      content: shifted.map(formatLine).join('\n'),
    };
  }

  if (request.format === 'srt') {
    const blocks = shifted.map(
      (seg, idx) =>
        `${idx + 1}\n${formatSrtTimestamp(seg.startSec)} --> ${formatSrtTimestamp(seg.endSec)}\n${formatLine(seg)}`,
    );
    return {
      format: 'srt',
      segmentCount: shifted.length,
      content: blocks.join('\n\n'),
    };
  }

  if (request.format === 'vtt') {
    const blocks = shifted.map(
      (seg) =>
        `${formatVttTimestamp(seg.startSec)} --> ${formatVttTimestamp(seg.endSec)}\n${formatLine(seg)}`,
    );
    return {
      format: 'vtt',
      segmentCount: shifted.length,
      content: `WEBVTT\n\n${blocks.join('\n\n')}`,
    };
  }

  return {
    format: 'json',
    segmentCount: shifted.length,
    content: JSON.stringify(
      {
        schema: 'avapardaz.transcript.export.v1',
        exportedAtIso: new Date().toISOString(),
        timelineOffsetSec: offset,
        metadata: request.metadata ?? {},
        segments: shifted,
      },
      null,
      2,
    ),
  };
}
