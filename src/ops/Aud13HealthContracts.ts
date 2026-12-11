/**
 * AC-13-003 — Versioned liveness/readiness/dependency health contracts per topology.
 */
export const HEALTH_CONTRACT_VERSION = 'aud13-health-v1';

export type HealthTopology = 'express-local' | 'fastify-platform' | 'cloudflare-backend' | 'cloudflare-frontend';

export type ProbeKind = 'liveness' | 'readiness' | 'dependency';

export interface HealthProbeResult {
  readonly contractVersion: typeof HEALTH_CONTRACT_VERSION;
  readonly topology: HealthTopology;
  readonly probe: ProbeKind;
  readonly status: 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE';
  readonly httpStatus: number;
  readonly dependencies?: Readonly<Record<string, 'up' | 'down' | 'degraded'>>;
  readonly asrStatus?: 'OK' | 'DEGRADED' | 'NOT_READY';
  readonly notes: string;
}

export function evaluateAsrAwareReadiness(params: {
  readonly topology: HealthTopology;
  readonly processAlive: boolean;
  readonly asrStatus: 'OK' | 'DEGRADED' | 'NOT_READY';
  readonly dependencyDown?: boolean;
}): HealthProbeResult {
  if (!params.processAlive) {
    return {
      contractVersion: HEALTH_CONTRACT_VERSION,
      topology: params.topology,
      probe: 'liveness',
      status: 'UNAVAILABLE',
      httpStatus: 503,
      asrStatus: params.asrStatus,
      notes: 'Process not alive.',
    };
  }
  if (params.dependencyDown) {
    return {
      contractVersion: HEALTH_CONTRACT_VERSION,
      topology: params.topology,
      probe: 'dependency',
      status: 'UNAVAILABLE',
      httpStatus: 503,
      dependencies: { primary: 'down' },
      asrStatus: params.asrStatus,
      notes: 'Required dependency outage.',
    };
  }
  if (params.asrStatus === 'NOT_READY') {
    return {
      contractVersion: HEALTH_CONTRACT_VERSION,
      topology: params.topology,
      probe: 'readiness',
      status: 'UNAVAILABLE',
      httpStatus: 503,
      asrStatus: params.asrStatus,
      notes: 'ASR not ready; readiness fail-closed for ASR-consuming probes.',
    };
  }
  if (params.asrStatus === 'DEGRADED') {
    // Explicit contract: liveness may stay 200; readiness for ASR consumers is 200 with DEGRADED body
    // OR 503 depending on probe. Consumer ASR readiness probe uses 503 for DEGRADED.
    return {
      contractVersion: HEALTH_CONTRACT_VERSION,
      topology: params.topology,
      probe: 'readiness',
      status: 'DEGRADED',
      httpStatus: 503,
      asrStatus: 'DEGRADED',
      notes: 'ASR DEGRADED is not readiness-OK for ASR-consuming clients.',
    };
  }
  return {
    contractVersion: HEALTH_CONTRACT_VERSION,
    topology: params.topology,
    probe: 'readiness',
    status: 'HEALTHY',
    httpStatus: 200,
    asrStatus: 'OK',
    notes: 'Healthy.',
  };
}

export function evaluateLiveness(topology: HealthTopology, processAlive: boolean): HealthProbeResult {
  return {
    contractVersion: HEALTH_CONTRACT_VERSION,
    topology,
    probe: 'liveness',
    status: processAlive ? 'HEALTHY' : 'UNAVAILABLE',
    httpStatus: processAlive ? 200 : 503,
    notes: processAlive ? 'Alive.' : 'Not alive.',
  };
}

export function frontendDoesNotImplyBackendReady(frontendOk: boolean, backendReady: boolean): boolean {
  return !(frontendOk && !backendReady);
}
