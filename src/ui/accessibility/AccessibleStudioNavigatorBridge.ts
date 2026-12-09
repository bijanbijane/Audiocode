import { AccessibleAudioStudioNavigator } from './AccessibleAudioStudioNavigator';
import type { AriaLiveAnnouncement } from './AccessibleAudioStudioNavigator';
import type { PersianWordToken } from '../../contracts/v1_2';
import type { TimedPersianToken } from '../../ai-engine/PersianTextNormalizer';
import type { AIRecommendationRecord } from '../../contracts/project-schema.contract';
import { TimeMath } from '../../contracts/timebase.contract';
import type { SampleRate } from '../../contracts/timebase.contract';

export interface StudioNavigatorLiveState {
  readonly message: string;
  readonly politeness: 'polite' | 'assertive';
  readonly nonce: number;
  readonly focusedTimeSec: number;
  readonly tokenIndex: number;
}

/**
 * Runtime bridge that consumes AccessibleAudioStudioNavigator inside Studio UI.
 * AC-04-003: instantiation + live-region feed + spam control.
 */
export class AccessibleStudioNavigatorBridge {
  private readonly navigator = new AccessibleAudioStudioNavigator();
  private lastMessage = '';
  private lastAtMs = 0;
  private nonce = 0;
  private readonly minIntervalMs: number;

  constructor(minIntervalMs = 350) {
    this.minIntervalMs = minIntervalMs;
  }

  getNavigator(): AccessibleAudioStudioNavigator {
    return this.navigator;
  }

  mapStudioTokens(tokens: readonly PersianWordToken[]): TimedPersianToken[] {
    return tokens.map((t) => ({
      tokenId: t.id,
      trackId: t.trackId,
      originalText: t.originalText,
      normalizedText: t.normalizedText,
      displayText: t.displayText,
      range: {
        start: t.range.startFlicks as never,
        end: t.range.endFlicks as never,
      },
      confidence: t.confidence,
      isDisfluency: t.isDisfluency,
      hasTrailingEzafeRisk: t.hasTrailingEzafeRisk,
      timingValid: t.timingValid,
    }));
  }

  buildEnrichedWordMessage(token: PersianWordToken, baseMessage: string): string {
    const speaker = token.speakerName?.trim() ? ` گوینده ${token.speakerName}.` : '';
    const timing =
      token.alignmentGranularity === 'WORD_LEVEL'
        ? ' وضعیت زمان‌بندی: واژه‌ای.'
        : token.alignmentGranularity === 'SEGMENT_LEVEL'
          ? ' وضعیت زمان‌بندی: بخشی.'
          : token.timingValid === false || token.alignmentGranularity === 'TIMING_UNAVAILABLE'
            ? ' وضعیت زمان‌بندی: ناموجود.'
            : '';
    return `${baseMessage}${speaker}${timing}`.trim();
  }

  navigateWordStep(
    tokens: readonly PersianWordToken[],
    stepDelta: -1 | 1,
    sampleRate: SampleRate,
    nowMs = Date.now(),
  ): StudioNavigatorLiveState | null {
    if (tokens.length === 0) return null;
    const mapped = this.mapStudioTokens(tokens);
    const ann = this.navigator.navigateTokensByStep(mapped, stepDelta, sampleRate);
    if (!ann) return null;
    const idx = this.navigator.getCurrentTokenCursor();
    const token = tokens[idx] ?? tokens[0];
    const enriched: AriaLiveAnnouncement = {
      ...ann,
      messageFa: this.buildEnrichedWordMessage(token, ann.messageFa),
    };
    const published = this.publish(enriched, nowMs);
    if (!published) return null;
    return {
      ...published,
      focusedTimeSec: TimeMath.flicksToSeconds(ann.focusedTimeFlicks),
      tokenIndex: idx,
    };
  }

  navigatePendingSuggestion(
    recommendations: readonly AIRecommendationRecord[],
    stepDelta: -1 | 1,
    sampleRate: SampleRate,
    nowMs = Date.now(),
  ): StudioNavigatorLiveState | null {
    const res = this.navigator.navigatePendingRecommendations(recommendations, stepDelta, sampleRate);
    if (!res) return null;
    const published = this.publish(res.announcement, nowMs);
    if (!published) return null;
    return {
      ...published,
      focusedTimeSec: TimeMath.flicksToSeconds(res.announcement.focusedTimeFlicks),
      tokenIndex: -1,
    };
  }

  private publish(
    announcement: AriaLiveAnnouncement,
    nowMs: number,
  ): { message: string; politeness: 'polite' | 'assertive'; nonce: number } | null {
    const message = announcement.messageFa.trim();
    if (!message) return null;
    if (message === this.lastMessage && nowMs - this.lastAtMs < this.minIntervalMs) {
      return null;
    }
    this.lastMessage = message;
    this.lastAtMs = nowMs;
    this.nonce += 1;
    return {
      message,
      politeness: announcement.politeness,
      nonce: this.nonce,
    };
  }
}
