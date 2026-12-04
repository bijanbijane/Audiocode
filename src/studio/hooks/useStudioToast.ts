import { useCallback, useEffect, useRef, useState } from 'react';

export interface StudioToastItem {
  readonly id: number;
  readonly message: string;
}

export function useStudioToast(durationMs = 5200) {
  const [toast, setToast] = useState<StudioToastItem | null>(null);
  const [paused, setPaused] = useState(false);
  const seqRef = useRef(0);

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const showToast = useCallback((message: string) => {
    const id = ++seqRef.current;
    setToast({ id, message });
  }, []);

  useEffect(() => {
    if (!toast || paused) return;
    const timer = window.setTimeout(() => {
      setToast((cur) => (cur?.id === toast.id ? null : cur));
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [toast, paused, durationMs]);

  return {
    toast,
    showToast,
    dismissToast,
    setToastPaused: setPaused,
  };
}
