/**
 * AC-08-001 / AC-08-002: single source of truth for APP_PORT and loopback bind defaults.
 */

export const DEFAULT_APP_PORT = 3847;

export type AppBindMode = 'loopback' | 'lan';

export interface ResolvedAppNetwork {
  readonly port: number;
  readonly bindHost: string;
  readonly bindMode: AppBindMode;
  readonly allowedHosts: readonly string[];
}

export function resolveAppPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.APP_PORT || env.PORT || String(DEFAULT_APP_PORT);
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > 65535) {
    throw Object.assign(new Error(`INVALID_APP_PORT: ${raw}`), { code: 'INVALID_APP_PORT' });
  }
  return Math.floor(n);
}

export function resolveViteBindHost(env: NodeJS.ProcessEnv = process.env): ResolvedAppNetwork {
  const lanOptIn =
    env.AVAPARDAZ_ALLOW_LAN_BIND === '1' ||
    env.AVAPARDAZ_ALLOW_LAN_BIND === 'true' ||
    env.VITE_ALLOW_LAN === '1';
  const bindMode: AppBindMode = lanOptIn ? 'lan' : 'loopback';
  const bindHost = lanOptIn
    ? (env.AVAPARDAZ_BIND_HOST?.trim() || '0.0.0.0')
    : '127.0.0.1';
  const allowedHosts = lanOptIn
    ? ['localhost', '127.0.0.1', ...(env.AVAPARDAZ_ALLOWED_HOSTS?.split(',').map((s) => s.trim()).filter(Boolean) ?? [])]
    : ['localhost', '127.0.0.1'];
  return {
    port: resolveAppPort(env),
    bindHost,
    bindMode,
    allowedHosts,
  };
}

export class PortInUseError extends Error {
  readonly code = 'PORT_IN_USE';
  constructor(
    readonly bindHost: string,
    readonly port: number,
    readonly detail?: string,
  ) {
    super(
      `PORT_IN_USE: cannot bind ${bindHost}:${port}${detail ? ` (${detail})` : ''}`,
    );
    this.name = 'PortInUseError';
  }
}

export class PortPermissionError extends Error {
  readonly code = 'PORT_PERMISSION_DENIED';
  constructor(
    readonly bindHost: string,
    readonly port: number,
    readonly detail?: string,
  ) {
    super(
      `PORT_PERMISSION_DENIED: cannot bind ${bindHost}:${port}${detail ? ` (${detail})` : ''}`,
    );
    this.name = 'PortPermissionError';
  }
}

/** AC-08-001: non-destructive occupancy probe (never kills foreign listeners). */
export async function preflightPortAvailable(params: {
  readonly host: string;
  readonly port: number;
  readonly createServer?: typeof import('node:net').createServer;
}): Promise<void> {
  const net = await import('node:net');
  const createServer = params.createServer ?? net.createServer;
  await new Promise<void>((resolve, reject) => {
    const server = createServer();
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeAllListeners();
      try {
        server.close();
      } catch {
        /* ignore */
      }
      if (err.code === 'EADDRINUSE') {
        reject(new PortInUseError(params.host, params.port, err.message));
        return;
      }
      if (err.code === 'EACCES') {
        reject(new PortPermissionError(params.host, params.port, err.message));
        return;
      }
      reject(err);
    };
    server.once('error', onError);
    server.listen(params.port, params.host, () => {
      server.removeListener('error', onError);
      server.close(() => resolve());
    });
  });
}

/** AC-08-009: normalize listen errors into typed diagnostics. */
export function mapListenError(
  err: NodeJS.ErrnoException,
  bindHost: string,
  port: number,
): Error {
  if (err.code === 'EADDRINUSE') return new PortInUseError(bindHost, port, err.message);
  if (err.code === 'EACCES') return new PortPermissionError(bindHost, port, err.message);
  return Object.assign(err, {
    message: `LISTEN_FAILED on ${bindHost}:${port}: ${err.message}`,
  });
}

export async function listenHttpServer(params: {
  readonly server: {
    listen: (port: number, host: string, cb?: () => void) => unknown;
    once: (event: 'error', cb: (...args: unknown[]) => void) => unknown;
    removeListener?: (event: string, cb: (...args: unknown[]) => void) => unknown;
    close?: (cb?: (err?: Error) => void) => unknown;
  };
  readonly port: number;
  readonly host: string;
}): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const onError = (...args: unknown[]) => {
      params.server.removeListener?.('error', onError);
      try {
        params.server.close?.();
      } catch {
        /* ignore */
      }
      reject(mapListenError(args[0] as NodeJS.ErrnoException, params.host, params.port));
    };
    params.server.once('error', onError);
    params.server.listen(params.port, params.host, () => {
      params.server.removeListener?.('error', onError);
      resolve();
    });
  });
}
