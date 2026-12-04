export interface CoarsePrivacySafeCapabilities {
  readonly localWasmAvailable: boolean;
  readonly cloudEndpointAuthorized: boolean;
  readonly offlinePreferred: true;
}

export function discoverCoarsePrivacySafeCapabilities(params?: {
  readonly cloudEndpointAuthorized?: boolean;
}): CoarsePrivacySafeCapabilities {
  return {
    localWasmAvailable: true,
    cloudEndpointAuthorized: Boolean(params?.cloudEndpointAuthorized),
    offlinePreferred: true,
  };
}

export interface CapabilityNegotiationInput {
  readonly requestedMode: 'LOCAL_ONLY' | 'CLOUD_ONLY' | 'AUTO';
  readonly preferredProvider: 'wasm' | 'cloud_api';
  readonly requiredModelId: string;
  readonly installedModelId: string | null;
  readonly explicitCloudAuthorization: boolean;
  readonly capabilities: CoarsePrivacySafeCapabilities;
}

export interface CapabilityNegotiationResult {
  readonly outcome: 'SELECTED_LOCAL_WASM' | 'SELECTED_CLOUD_AUTHORIZED' | 'REJECTED';
  readonly reason: string;
}

export class SHAHABCapabilityNegotiationEngine {
  public negotiate(input: CapabilityNegotiationInput): CapabilityNegotiationResult {
    if (input.requestedMode === 'CLOUD_ONLY') {
      if (!input.explicitCloudAuthorization || !input.capabilities.cloudEndpointAuthorized) {
        return {
          outcome: 'REJECTED',
          reason: 'Cloud execution requested without explicit user cloud transfer authorization.',
        };
      }
      return {
        outcome: 'SELECTED_CLOUD_AUTHORIZED',
        reason: 'Cloud execution selected with explicit user authorization.',
      };
    }

    if (input.capabilities.localWasmAvailable && input.installedModelId === input.requiredModelId) {
      return {
        outcome: 'SELECTED_LOCAL_WASM',
        reason: 'Local ONNX Runtime Web WASM execution selected.',
      };
    }

    // Never silently escalate AUTO -> CLOUD without explicit request
    return {
      outcome: 'REJECTED',
      reason: 'Required local model is not available in offline WASM store.',
    };
  }
}
