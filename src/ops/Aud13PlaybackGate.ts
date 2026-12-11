/**
 * AC-13-016 — PLAYING / RAF only after AudioContext.state === 'running'.
 */
export type PlaybackUiState = 'IDLE' | 'STARTING' | 'PLAYING' | 'PAUSED' | 'ERROR' | 'SUSPENDED';

export interface PlaybackGateResult {
  readonly state: PlaybackUiState;
  readonly mayStartRaf: boolean;
  readonly errorMessage?: string;
}

export async function awaitAudioContextRunning(
  ctx: { state: string; resume: () => Promise<void>; addEventListener?: (type: string, fn: () => void) => void; removeEventListener?: (type: string, fn: () => void) => void },
  options?: { readonly timeoutMs?: number },
): Promise<PlaybackGateResult> {
  const timeoutMs = options?.timeoutMs ?? 5_000;
  if (ctx.state === 'closed') {
    return { state: 'ERROR', mayStartRaf: false, errorMessage: 'AUDIO_CONTEXT_CLOSED' };
  }
  if (ctx.state === 'running') {
    return { state: 'PLAYING', mayStartRaf: true };
  }

  let settled = false;
  return await new Promise<PlaybackGateResult>((resolve) => {
    const finish = (result: PlaybackGateResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (onState && ctx.removeEventListener) ctx.removeEventListener('statechange', onState);
      resolve(result);
    };

    const onState = () => {
      if (ctx.state === 'running') finish({ state: 'PLAYING', mayStartRaf: true });
      else if (ctx.state === 'closed') {
        finish({ state: 'ERROR', mayStartRaf: false, errorMessage: 'AUDIO_CONTEXT_CLOSED' });
      } else if (ctx.state === 'suspended') {
        finish({ state: 'SUSPENDED', mayStartRaf: false, errorMessage: 'AUDIO_CONTEXT_SUSPENDED' });
      }
    };

    if (ctx.addEventListener) ctx.addEventListener('statechange', onState);

    const timer = setTimeout(() => {
      finish({
        state: ctx.state === 'running' ? 'PLAYING' : 'SUSPENDED',
        mayStartRaf: ctx.state === 'running',
        errorMessage: ctx.state === 'running' ? undefined : 'AUDIO_CONTEXT_RESUME_TIMEOUT',
      });
    }, timeoutMs);

    void ctx.resume().then(
      () => {
        if (ctx.state === 'running') finish({ state: 'PLAYING', mayStartRaf: true });
        else if (ctx.state === 'suspended') {
          finish({ state: 'SUSPENDED', mayStartRaf: false, errorMessage: 'AUDIO_CONTEXT_STILL_SUSPENDED' });
        }
      },
      (err: unknown) => {
        finish({
          state: 'ERROR',
          mayStartRaf: false,
          errorMessage: err instanceof Error ? err.message : 'AUDIO_CONTEXT_RESUME_REJECTED',
        });
      },
    );
  });
}
