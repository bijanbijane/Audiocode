import React, { useEffect, useRef, useState } from 'react';
import { AccessibleStudioNavigatorBridge } from './AccessibleStudioNavigatorBridge';
import type { PersianWordToken } from '../../contracts/v1_2';
import type { SampleRate } from '../../contracts/timebase.contract';

export interface AccessibleStudioLiveRegionProps {
  isFa: boolean;
  tokens: readonly PersianWordToken[];
  sampleRate: SampleRate;
  activeSuggestionLabel?: string | null;
  onSeekSec?: (sec: number) => void;
}

/**
 * AC-04-003: mounts a real AccessibleStudioNavigatorBridge consumer with a stable live region.
 * Alt+ArrowLeft/Right navigates words and announces timing/speaker/status.
 */
export const AccessibleStudioLiveRegion: React.FC<AccessibleStudioLiveRegionProps> = ({
  isFa,
  tokens,
  sampleRate,
  activeSuggestionLabel = null,
  onSeekSec,
}) => {
  const bridgeRef = useRef<AccessibleStudioNavigatorBridge | null>(null);
  if (!bridgeRef.current) {
    bridgeRef.current = new AccessibleStudioNavigatorBridge();
  }
  const [live, setLive] = useState<{ message: string; politeness: 'polite' | 'assertive' }>({
    message: '',
    politeness: 'polite',
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      e.stopPropagation();
      const bridge = bridgeRef.current!;
      const step: -1 | 1 = e.key === 'ArrowRight' ? 1 : -1;
      const next = bridge.navigateWordStep(tokens, step, sampleRate);
      if (!next) return;
      const suggestionBit = activeSuggestionLabel
        ? isFa
          ? ` پیشنهاد فعال: ${activeSuggestionLabel}.`
          : ` Active suggestion: ${activeSuggestionLabel}.`
        : '';
      setLive({
        message: `${next.message}${suggestionBit}`,
        politeness: next.politeness,
      });
      onSeekSec?.(next.focusedTimeSec);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tokens, sampleRate, activeSuggestionLabel, isFa, onSeekSec]);

  return (
    <div
      data-testid="accessible-studio-live-region"
      data-navigator-wired="true"
      role="status"
      aria-live={live.politeness}
      aria-atomic="true"
      className="sr-only"
    >
      {live.message ||
        (isFa
          ? 'ناوبری دسترس‌پذیر واژه‌ها آماده است. Alt و پیکان برای حرکت بین واژه‌ها.'
          : 'Accessible word navigator ready. Alt+Arrow moves between words.')}
    </div>
  );
};
