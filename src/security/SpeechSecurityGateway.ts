import type { SpeechSecurityService } from './SpeechSecurityService';

export interface SecurityGatewayResponse {
  readonly status: number;
  readonly body: unknown;
}

export class SpeechSecurityGateway {
  constructor(public readonly service: SpeechSecurityService) {}

  public getOverview(params: { readonly bearerToken: string }): SecurityGatewayResponse {
    const auth = this.service.authenticate(params.bearerToken);
    if (!auth.authenticated) {
      return { status: auth.httpStatus, body: auth.errorEnvelope };
    }
    if (!auth.tenantId) {
      return {
        status: 401,
        body: { error: { code: 'MISSING_TENANT', message: 'Tenant context required' } },
      };
    }
    return {
      status: 200,
      body: this.service.getSandboxSecurityOverview(auth.tenantId),
    };
  }

  public redactPii(params: {
    readonly bearerToken: string;
    readonly recordingId?: string;
    readonly originalTranscript?: string;
  }): SecurityGatewayResponse {
    const auth = this.service.authenticate(params.bearerToken);
    if (!auth.authenticated) {
      return { status: auth.httpStatus, body: auth.errorEnvelope };
    }
    if (!auth.tenantId) {
      return {
        status: 401,
        body: { error: { code: 'MISSING_TENANT', message: 'Tenant context required' } },
      };
    }
    const result = this.service.createPiiDerivative({
      tenantId: auth.tenantId,
      recordingId: params.recordingId ?? 'rec_api',
      originalTranscript: params.originalTranscript ?? '',
      actorId: auth.principalId ?? 'api-caller',
    });
    return { status: 201, body: result };
  }

  public cascadeDelete(params: {
    readonly bearerToken: string;
    readonly recordingId: string;
  }): SecurityGatewayResponse {
    const auth = this.service.authenticate(params.bearerToken);
    if (!auth.authenticated) {
      return { status: auth.httpStatus, body: auth.errorEnvelope };
    }
    if (!auth.tenantId) {
      return {
        status: 401,
        body: { error: { code: 'MISSING_TENANT', message: 'Tenant context required' } },
      };
    }
    const result = this.service.deleteRecordingWithCascade({
      tenantId: auth.tenantId,
      recordingId: params.recordingId,
      actorId: auth.principalId ?? 'api-caller',
    });
    return { status: 200, body: result };
  }
}
