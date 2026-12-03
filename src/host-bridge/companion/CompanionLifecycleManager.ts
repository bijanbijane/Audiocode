import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type CompanionLifecycleState =
  | 'PROCESS_NOT_FOUND'
  | 'STARTING'
  | 'PORT_BOUND'
  | 'AUTH_READY'
  | 'INFERENCE_READY'
  | 'BUSY'
  | 'DEGRADED'
  | 'PAUSED'
  | 'DRAINING'
  | 'SHUTTING_DOWN'
  | 'STOPPED'
  | 'FAILED';

const ALLOWED_LIFECYCLE_TRANSITIONS: Readonly<
  Record<CompanionLifecycleState, readonly CompanionLifecycleState[]>
> = {
  PROCESS_NOT_FOUND: ['STARTING', 'FAILED'],
  STARTING: ['PORT_BOUND', 'DEGRADED', 'SHUTTING_DOWN', 'FAILED'],
  PORT_BOUND: ['AUTH_READY', 'DEGRADED', 'SHUTTING_DOWN', 'FAILED'],
  AUTH_READY: ['INFERENCE_READY', 'BUSY', 'DEGRADED', 'PAUSED', 'DRAINING', 'SHUTTING_DOWN', 'FAILED'],
  INFERENCE_READY: ['BUSY', 'DEGRADED', 'PAUSED', 'DRAINING', 'SHUTTING_DOWN', 'FAILED'],
  BUSY: ['INFERENCE_READY', 'DEGRADED', 'PAUSED', 'DRAINING', 'SHUTTING_DOWN', 'FAILED'],
  DEGRADED: ['INFERENCE_READY', 'BUSY', 'PAUSED', 'DRAINING', 'SHUTTING_DOWN', 'FAILED'],
  PAUSED: ['INFERENCE_READY', 'AUTH_READY', 'DEGRADED', 'DRAINING', 'SHUTTING_DOWN', 'FAILED'],
  DRAINING: ['SHUTTING_DOWN', 'STOPPED', 'FAILED'],
  SHUTTING_DOWN: ['STOPPED', 'FAILED'],
  STOPPED: ['STARTING'],
  FAILED: ['STARTING', 'SHUTTING_DOWN', 'STOPPED'],
};

export interface CompanionInstanceIdentity {
  readonly instanceId: string;
  readonly installationId: string;
  readonly pid: number;
  readonly serviceVersion: string;
  readonly ipcProtocolVersion: string;
  readonly bindHost: string;
  readonly bindPort: number;
}

export interface CompanionLifecycleTransitionResult {
  readonly ok: boolean;
  readonly previousState: CompanionLifecycleState;
  readonly state: CompanionLifecycleState;
  readonly reason?: string;
}

export class CompanionLifecycleManager {
  public readonly identity: CompanionInstanceIdentity;
  public readonly lockFilePath?: string;
  private state: CompanionLifecycleState;
  private readonly history: Array<{
    readonly from: CompanionLifecycleState;
    readonly to: CompanionLifecycleState;
    readonly reason: string;
    readonly atIso: string;
  }> = [];

  constructor(options: {
    readonly serviceVersion: string;
    readonly ipcProtocolVersion: string;
    readonly bindHost?: string;
    readonly bindPort?: number;
    readonly lockFilePath?: string;
    readonly initialState?: CompanionLifecycleState;
    readonly installationId?: string;
  }) {
    this.state = options.initialState ?? 'STARTING';
    this.lockFilePath = options.lockFilePath;
    this.identity = {
      instanceId: `cmp_${crypto.randomBytes(8).toString('hex')}`,
      installationId:
        options.installationId ??
        crypto
          .createHash('sha256')
          .update(`${process.platform}:${process.arch}:${process.pid}`)
          .digest('hex')
          .slice(0, 16),
      pid: process.pid,
      serviceVersion: options.serviceVersion,
      ipcProtocolVersion: options.ipcProtocolVersion,
      bindHost: options.bindHost ?? '127.0.0.1',
      bindPort: options.bindPort ?? 47291,
    };
  }

  public getState(): CompanionLifecycleState {
    return this.state;
  }

  public getHistory() {
    return [...this.history];
  }

  public transition(
    next: CompanionLifecycleState,
    reason: string,
  ): CompanionLifecycleTransitionResult {
    const previousState = this.state;
    if (previousState === next) {
      return { ok: true, previousState, state: this.state, reason };
    }
    const allowed = ALLOWED_LIFECYCLE_TRANSITIONS[previousState] ?? [];
    if (!allowed.includes(next)) {
      return {
        ok: false,
        previousState,
        state: this.state,
        reason: `Illegal lifecycle transition ${previousState} -> ${next}: ${reason}`,
      };
    }
    this.state = next;
    this.history.push({
      from: previousState,
      to: next,
      reason,
      atIso: new Date().toISOString(),
    });
    return { ok: true, previousState, state: this.state, reason };
  }

  public syncOperationalState(params: {
    readonly runtimeAvailable: boolean;
    readonly activeJobs: number;
  }): CompanionLifecycleState {
    if (
      this.state === 'PAUSED' ||
      this.state === 'DRAINING' ||
      this.state === 'SHUTTING_DOWN' ||
      this.state === 'STOPPED' ||
      this.state === 'FAILED'
    ) {
      return this.state;
    }

    if (params.activeJobs > 0) {
      if (this.state !== 'BUSY') {
        this.transition('BUSY', `Executing ${params.activeJobs} active transcription job(s)`);
      }
      return this.state;
    }

    if (params.runtimeAvailable) {
      if (this.state !== 'INFERENCE_READY') {
        this.transition('INFERENCE_READY', 'Local neural ASR runtime ready');
      }
      return this.state;
    }

    if (this.state !== 'DEGRADED' && this.state !== 'AUTH_READY') {
      this.transition('DEGRADED', 'Local neural ASR runtime unavailable');
    } else if (this.state === 'AUTH_READY') {
      this.transition('DEGRADED', 'Local neural ASR runtime unavailable');
    }
    return this.state;
  }

  public beginGracefulShutdown(reason: string): CompanionLifecycleState {
    if (this.state !== 'SHUTTING_DOWN' && this.state !== 'STOPPED') {
      this.transition('DRAINING', reason);
      this.transition('SHUTTING_DOWN', reason);
    }
    if (this.state === 'SHUTTING_DOWN') {
      this.transition('STOPPED', reason);
    }
    return this.state;
  }
}

export interface CompanionLockMetadata {
  readonly instanceId: string;
  readonly installationId: string;
  readonly pid: number;
  readonly bindHost: string;
  readonly bindPort: number;
  readonly serviceVersion: string;
  readonly startedAtIso: string;
}

export interface CompanionLockAcquireResult {
  readonly ok: boolean;
  readonly code?: 'LOCK_HELD_BY_LIVE_INSTANCE' | 'LOCK_IO_ERROR';
  readonly recoveredStaleLock?: boolean;
  readonly holder?: CompanionLockMetadata;
  readonly message?: string;
}

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    return code === 'EPERM';
  }
}

export class CompanionSingleInstanceLock {
  private heldBySelf = false;
  private heldInstanceId: string | null = null;

  constructor(private readonly lockFilePath: string) {}

  public acquire(
    info: CompanionLockMetadata,
    isPidAliveFn: (pid: number) => boolean = defaultIsPidAlive,
  ): CompanionLockAcquireResult {
    const resolved = path.resolve(this.lockFilePath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
    const serialized = JSON.stringify(info, null, 2);

    try {
      const fd = fs.openSync(resolved, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, serialized, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      this.heldBySelf = true;
      this.heldInstanceId = info.instanceId;
      return { ok: true, recoveredStaleLock: false };
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code !== 'EEXIST') {
        return {
          ok: false,
          code: 'LOCK_IO_ERROR',
          message: err instanceof Error ? err.message : 'Failed to create lock file.',
        };
      }
    }

    let existing: Partial<CompanionLockMetadata> | null = null;
    try {
      existing = JSON.parse(fs.readFileSync(resolved, 'utf8')) as Partial<CompanionLockMetadata>;
    } catch {
      existing = null;
    }

    if (
      existing &&
      typeof existing.pid === 'number' &&
      Number.isInteger(existing.pid) &&
      existing.pid > 0 &&
      isPidAliveFn(existing.pid)
    ) {
      return {
        ok: false,
        code: 'LOCK_HELD_BY_LIVE_INSTANCE',
        holder: existing as CompanionLockMetadata,
        message: `Companion instance ${existing.instanceId ?? 'unknown'} (PID ${existing.pid}) is active.`,
      };
    }

    // Stale lock recovery: atomic temp write + rename
    try {
      const tmp = `${resolved}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, serialized, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, resolved);
      this.heldBySelf = true;
      this.heldInstanceId = info.instanceId;
      return { ok: true, recoveredStaleLock: true };
    } catch (err) {
      return {
        ok: false,
        code: 'LOCK_IO_ERROR',
        message: err instanceof Error ? err.message : 'Failed to recover stale lock file.',
      };
    }
  }

  public release(): void {
    const resolved = path.resolve(this.lockFilePath);
    if (!fs.existsSync(resolved)) {
      this.heldBySelf = false;
      this.heldInstanceId = null;
      return;
    }
    try {
      if (this.heldBySelf && this.heldInstanceId) {
        const current = JSON.parse(fs.readFileSync(resolved, 'utf8')) as { instanceId?: string };
        if (current.instanceId && current.instanceId !== this.heldInstanceId) {
          return;
        }
      }
      fs.rmSync(resolved, { force: true });
    } catch {
      try {
        fs.rmSync(resolved, { force: true });
      } catch {
        // ignore cleanup race
      }
    } finally {
      this.heldBySelf = false;
      this.heldInstanceId = null;
    }
  }
}
