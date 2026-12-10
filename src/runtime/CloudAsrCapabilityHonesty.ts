/**
 * AC-02-015 — Cloud ASR capability must stay fail-closed unless configured+connected.
 */

export interface CloudAsrCapabilitySnapshot {
  readonly cloudAsrConfigured: boolean;
  readonly endpointConfigured: boolean;
  readonly adapterReady: boolean;
  readonly availability: 'UNAVAILABLE' | 'AVAILABLE';
  readonly reason: string;
}

export function evaluateCloudAsrCapability(input: {
  readonly cloudAsrConfigured: boolean;
  readonly endpointUrl?: string | null;
  readonly adapterReportsReady?: boolean;
}): CloudAsrCapabilitySnapshot {
  const endpointConfigured = Boolean(input.endpointUrl && String(input.endpointUrl).trim());
  const adapterReady = input.adapterReportsReady === true;
  if (!input.cloudAsrConfigured || !endpointConfigured) {
    return {
      cloudAsrConfigured: input.cloudAsrConfigured === true,
      endpointConfigured,
      adapterReady: false,
      availability: 'UNAVAILABLE',
      reason: 'Cloud ASR is not configured with a reachable endpoint; fail closed.',
    };
  }
  if (!adapterReady) {
    return {
      cloudAsrConfigured: true,
      endpointConfigured,
      adapterReady: false,
      availability: 'UNAVAILABLE',
      reason: 'Endpoint configured but adapter is not READY.',
    };
  }
  return {
    cloudAsrConfigured: true,
    endpointConfigured,
    adapterReady: true,
    availability: 'AVAILABLE',
    reason: 'Configured and connected.',
  };
}

export function shouldAdvertiseCloudReady(snapshot: CloudAsrCapabilitySnapshot): boolean {
  return snapshot.availability === 'AVAILABLE';
}
