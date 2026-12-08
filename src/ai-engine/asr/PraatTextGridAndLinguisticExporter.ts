import { TimedPersianToken } from '../PersianTextNormalizer';
import { SpeakerTimelineSegment } from '../MultiSpeakerDiarizationAndCrosstalkEngine';
import { DetectedSpeechIssue } from '../PersianDisfluencyEngine';
import { TimeMath } from '../../contracts/timebase.contract';

export interface TextGridInterval {
  readonly xmin: number;
  readonly xmax: number;
  readonly text: string;
}

export class PraatTextGridAndLinguisticExporter {
  /**
   * 1. Exports a standard Praat TextGrid file with up to 3 synchronized IntervalTiers:
   * - Tier 1: Timed Persian words ("words")
   * - Tier 2: Speaker segments and overlaps ("speakers")
   * - Tier 3: Detected speech disfluencies and pauses ("disfluencies")
   */
  public static exportToPraatTextGrid(params: {
    totalAudioDurationSec: number;
    tokens: TimedPersianToken[];
    speakerSegments?: SpeakerTimelineSegment[];
    disfluencyIssues?: DetectedSpeechIssue[];
    alignmentStatusByTokenId?: Readonly<Record<string, string>>;
  }): string {
    if (!Number.isFinite(params.totalAudioDurationSec) || params.totalAudioDurationSec <= 0) {
      throw new Error('INVALID_EXPORT_AUDIO_DURATION');
    }

    for (const t of params.tokens) {
      if (
        !Number.isFinite(t.range?.start) ||
        !Number.isFinite(t.range?.end) ||
        t.range.start < 0 ||
        t.range.end < t.range.start
      ) {
        throw new Error(`INVALID_EXPORT_TIMESTAMPS:${t.tokenId}`);
      }
    }

    const isAcousticWordToken = (t: TimedPersianToken): boolean =>
      t.timingValid !== false &&
      t.alignmentPrecision !== 'missing' &&
      t.alignmentPrecision !== 'segment_only' &&
      t.alignmentPrecision !== 'distributed_segment' &&
      t.range.end > t.range.start;

    const acousticWordTokens = params.tokens.filter(isAcousticWordToken);

    if (params.tokens.length > 0 && acousticWordTokens.length === 0) {
      throw new Error('PRAAT_TEXTGRID_REQUIRES_ACOUSTIC_WORD_ALIGNMENT');
    }

    const xmax = Math.max(
      params.totalAudioDurationSec,
      acousticWordTokens.length > 0
        ? TimeMath.flicksToSeconds(acousticWordTokens[acousticWordTokens.length - 1].range.end)
        : 0.01
    );

    const tiers: { name: string; intervals: TextGridInterval[] }[] = [];

    // Tier 1: Persian words (acoustic word-level tokens ONLY; silence gaps filled for strict contiguity)
    const rawWordIntervals = acousticWordTokens.map((t) => ({
      xmin: TimeMath.flicksToSeconds(t.range.start),
      xmax: TimeMath.flicksToSeconds(t.range.end),
      text: t.displayText,
    }));
    tiers.push({
      name: 'words',
      intervals: this.makeStrictlyContiguousIntervals(rawWordIntervals, xmax),
    });

    // Tier 2: Explicit per-interval alignment provenance / status (never omits verification state)
    const rawStatusIntervals = params.tokens
      .filter((t) => t.range.end > t.range.start)
      .map((t) => {
        const xmin = TimeMath.flicksToSeconds(t.range.start);
        const xmaxTok = TimeMath.flicksToSeconds(t.range.end);
        const explicit = params.alignmentStatusByTokenId?.[t.tokenId];
        let text: string;
        if (explicit) {
          text = isAcousticWordToken(t) ? explicit : `${explicit}_EXCLUDED_FROM_WORDS`;
        } else if (isAcousticWordToken(t)) {
          text = 'ALIGNED';
        } else if (t.alignmentPrecision === 'segment_only') {
          text = 'SEGMENT_ONLY_EXCLUDED';
        } else if (t.alignmentPrecision === 'distributed_segment') {
          text = 'ESTIMATED_EXCLUDED';
        } else {
          text = 'UNALIGNED_EXCLUDED';
        }
        return { xmin, xmax: xmaxTok, text };
      });
    if (rawStatusIntervals.length > 0) {
      tiers.push({
        name: 'alignment_status',
        intervals: this.makeStrictlyContiguousIntervals(rawStatusIntervals, xmax),
      });
    }

    // Tier 3: Speaker segments
    if (params.speakerSegments && params.speakerSegments.length > 0) {
      const rawSpkIntervals = params.speakerSegments.map((s) => ({
        xmin: TimeMath.flicksToSeconds(s.range.start),
        xmax: TimeMath.flicksToSeconds(s.range.end),
        text:
          s.classification === 'CROSSTALK_MIC_BLEED'
            ? `${s.speakerId}[BLEED]`
            : s.speakerId,
      }));
      tiers.push({
        name: 'speakers',
        intervals: this.makeStrictlyContiguousIntervals(rawSpkIntervals, xmax),
      });
    }

    // Tier 4: Disfluency issues
    if (params.disfluencyIssues && params.disfluencyIssues.length > 0) {
      const rawIssueIntervals = params.disfluencyIssues.map((iss) => ({
        xmin: TimeMath.flicksToSeconds(iss.targetRange.start),
        xmax: TimeMath.flicksToSeconds(iss.targetRange.end),
        text: `${iss.type}: ${iss.displayExcerpt}`,
      }));
      tiers.push({
        name: 'disfluencies',
        intervals: this.makeStrictlyContiguousIntervals(rawIssueIntervals, xmax),
      });
    }

    const lines: string[] = [
      `File type = "ooTextFile"`,
      `Object class = "TextGrid"`,
      ``,
      `xmin = 0`,
      `xmax = ${xmax.toFixed(6)}`,
      `tiers? <exists>`,
      `size = ${tiers.length}`,
      `item []:`,
    ];

    tiers.forEach((tier, tIdx) => {
      lines.push(
        `    item [${tIdx + 1}]:`,
        `        class = "IntervalTier"`,
        `        name = "${this.escapePraatString(tier.name)}"`,
        `        xmin = 0`,
        `        xmax = ${xmax.toFixed(6)}`,
        `        intervals: size = ${tier.intervals.length}`
      );

      tier.intervals.forEach((inv, iIdx) => {
        lines.push(
          `        intervals [${iIdx + 1}]:`,
          `            xmin = ${inv.xmin.toFixed(6)}`,
          `            xmax = ${inv.xmax.toFixed(6)}`,
          `            text = "${this.escapePraatString(inv.text)}"`
        );
      });
    });

    return lines.join('\n') + '\n';
  }

  /**
   * 2. Exports NIST CTM (Conversation Time-Marked) format for sclite ASR evaluation tools.
   * Format: <utterance_id> <channel> <start_sec> <duration_sec> <word> <confidence>
   */
  public static exportToNistCtm(
    utteranceId: string,
    tokens: TimedPersianToken[],
    channelNumber: number = 1,
    options?: { readonly requireAcousticWordAlignment?: boolean },
  ): string {
    const filteredTokens = options?.requireAcousticWordAlignment
      ? tokens.filter(
          (t) =>
            t.timingValid !== false &&
            t.alignmentPrecision !== 'missing' &&
            t.alignmentPrecision !== 'segment_only' &&
            t.alignmentPrecision !== 'distributed_segment' &&
            t.range.end > t.range.start,
        )
      : tokens;

    if (options?.requireAcousticWordAlignment && filteredTokens.length === 0) {
      throw new Error('NIST_CTM_REQUIRES_ACOUSTIC_WORD_ALIGNMENT');
    }

    return filteredTokens
      .map((tok) => {
        const startSec = TimeMath.flicksToSeconds(tok.range.start);
        const durSec = Math.max(
          0.01,
          TimeMath.flicksToSeconds(tok.range.end - tok.range.start)
        );
        const safeWord = (tok.normalizedText || tok.displayText).trim().replace(/\s+/g, '_') || '<unk>';
        const conf = Number.isFinite(tok.confidence) ? tok.confidence.toFixed(3) : '0.000';
        return `${utteranceId} ${channelNumber} ${startSec.toFixed(3)} ${durSec.toFixed(
          3
        )} ${safeWord} ${conf}`;
      })
      .join('\n');
  }

  /**
   * Guarantees strict mathematical contiguity of intervals from 0 to xmax (required by Praat).
   */
  private static makeStrictlyContiguousIntervals(
    raw: TextGridInterval[],
    totalDurationSec: number
  ): TextGridInterval[] {
    const sorted = [...raw]
      .filter((r) => r.xmax > r.xmin)
      .sort((a, b) => a.xmin - b.xmin);

    const contiguous: TextGridInterval[] = [];
    let cursor = 0;

    for (const item of sorted) {
      const start = Math.max(cursor, Math.min(totalDurationSec, item.xmin));
      const end = Math.max(start, Math.min(totalDurationSec, item.xmax));
      if (end <= start) continue;

      if (start - cursor > 0.0005) {
        contiguous.push({ xmin: cursor, xmax: start, text: '' });
      }
      contiguous.push({
        xmin: start,
        xmax: end,
        text: item.text,
      });
      cursor = end;
    }

    if (totalDurationSec - cursor > 0.0005) {
      contiguous.push({ xmin: cursor, xmax: totalDurationSec, text: '' });
    }

    if (contiguous.length === 0) {
      contiguous.push({ xmin: 0, xmax: totalDurationSec, text: '' });
    }

    return contiguous;
  }

  private static escapePraatString(str: string): string {
    return str.replace(/"/g, '""');
  }
}
