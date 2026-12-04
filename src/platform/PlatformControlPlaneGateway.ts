import crypto from 'node:crypto';
import type { PublicModelCatalogEntry } from './PlatformContractsAndSchemas';
import {
  buildPlatformErrorEnvelope,
  PHASE10_PUBLIC_MODEL_CATALOG,
  type PlatformControlPlaneService,
} from './PlatformControlPlaneEngine';

export interface PlatformControlPlaneGatewayOptions {
  readonly isProduction?: boolean;
  readonly bootstrapEnabled?: boolean;
  readonly bootstrapToken?: string;
  readonly resolvePublicModels?: () => PublicModelCatalogEntry[];
}

export interface PlatformHttpResult {
  readonly status: number;
  readonly body: unknown;
}

export class PlatformControlPlaneGateway {
  constructor(
    private readonly controlPlane: PlatformControlPlaneService,
    private readonly options: PlatformControlPlaneGatewayOptions = {},
  ) {}

  public bootstrap(tokenHeader: string): PlatformHttpResult {
    if (this.options.isProduction || !this.options.bootstrapEnabled) {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({
          code: 'BOOTSTRAP_DISABLED',
          message: 'Platform bootstrap is disabled.',
        }),
      };
    }

    const expected = this.options.bootstrapToken?.trim() ?? '';
    const supplied = tokenHeader.trim();
    if (!expected || expected.length < 16) {
      return {
        status: 503,
        body: buildPlatformErrorEnvelope({
          code: 'BOOTSTRAP_MISCONFIGURED',
          message: 'PLATFORM_BOOTSTRAP_TOKEN is not configured.',
        }),
      };
    }

    const a = Buffer.from(supplied);
    const b = Buffer.from(expected);
    if (a.byteLength !== b.byteLength || !crypto.timingSafeEqual(a, b)) {
      return {
        status: 401,
        body: buildPlatformErrorEnvelope({
          code: 'UNAUTHORIZED',
          message: 'Invalid platform bootstrap token.',
        }),
      };
    }

    const issued = this.controlPlane.issueBootstrapAdminKey();
    return { status: 201, body: issued };
  }

  public getOverview(bearerToken: string): PlatformHttpResult {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'platform:admin',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const models = this.options.resolvePublicModels?.() ?? [...PHASE10_PUBLIC_MODEL_CATALOG];
    return {
      status: 200,
      body: this.controlPlane.getOverview(auth.tenantId, models),
    };
  }

  public createProject(
    bearerToken: string,
    body: { readonly projectName?: string; readonly environment?: 'DEVELOPMENT' | 'STAGING' | 'PRODUCTION' },
  ): PlatformHttpResult {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'platform:admin',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const project = this.controlPlane.createProject({
      organizationId: auth.tenantId,
      name: body.projectName ?? 'New Project',
      environment: body.environment ?? 'DEVELOPMENT',
    });
    return { status: 201, body: { project } };
  }

  public issueApiKey(
    bearerToken: string,
    body: {
      readonly projectId?: string;
      readonly name?: string;
      readonly scopes?: readonly string[];
    },
  ): PlatformHttpResult {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'platform:admin',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    try {
      const issued = this.controlPlane.issueApiKey({
        organizationId: auth.tenantId,
        projectId: body.projectId ?? auth.project.id,
        name: body.name ?? 'API Key',
        scopes: body.scopes ?? ['audio:transcribe', 'models:read'],
      });
      return { status: 201, body: issued };
    } catch (err) {
      return {
        status: 400,
        body: buildPlatformErrorEnvelope({
          code: 'API_KEY_ISSUE_FAILED',
          message: err instanceof Error ? err.message : String(err),
        }),
      };
    }
  }

  public rotateApiKey(
    bearerToken: string,
    credentialId: string,
    body: { readonly overlapHours?: number },
  ): PlatformHttpResult {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'platform:admin',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    try {
      const rotated = this.controlPlane.rotateApiKey({
        organizationId: auth.tenantId,
        credentialId,
        overlapHours: body.overlapHours,
      });
      return { status: 200, body: rotated };
    } catch {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({
          code: 'CREDENTIAL_NOT_FOUND',
          message: 'API key credential not found.',
        }),
      };
    }
  }

  public revokeApiKey(bearerToken: string, credentialId: string): PlatformHttpResult {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'platform:admin',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    try {
      const revoked = this.controlPlane.revokeApiKey({
        organizationId: auth.tenantId,
        credentialId,
      });
      return { status: 200, body: { credential: revoked } };
    } catch {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({
          code: 'CREDENTIAL_NOT_FOUND',
          message: 'API key credential not found.',
        }),
      };
    }
  }

  public issueInvoice(bearerToken: string): PlatformHttpResult {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'platform:admin',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    return {
      status: 201,
      body: { invoice: this.controlPlane.issueInvoice(auth.tenantId) },
    };
  }

  public registerWebhook(
    bearerToken: string,
    body: { readonly url?: string; readonly eventSubscriptions?: readonly string[] },
  ): PlatformHttpResult {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'platform:admin',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    try {
      const res = this.controlPlane.registerWebhook({
        organizationId: auth.tenantId,
        url: body.url ?? '',
        eventSubscriptions: body.eventSubscriptions ?? ['transcription.completed'],
      });
      return { status: 201, body: res };
    } catch (err) {
      return {
        status: 400,
        body: buildPlatformErrorEnvelope({
          code: 'INVALID_WEBHOOK_URL',
          message: err instanceof Error ? err.message : String(err),
        }),
      };
    }
  }

  public dispatchTestWebhook(
    bearerToken: string,
    body: { readonly simulateFailure?: boolean },
  ): PlatformHttpResult {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'platform:admin',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    return {
      status: 200,
      body: {
        delivery: this.controlPlane.dispatchTestWebhook({
          organizationId: auth.tenantId,
          simulateFailure: Boolean(body.simulateFailure),
        }),
      },
    };
  }

  public replayWebhook(bearerToken: string, deliveryId: string): PlatformHttpResult {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'platform:admin',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const updated = this.controlPlane.replayWebhook({
      organizationId: auth.tenantId,
      deliveryId,
    });
    if (!updated) {
      return {
        status: 404,
        body: buildPlatformErrorEnvelope({
          code: 'DELIVERY_NOT_FOUND',
          message: 'Webhook delivery record not found.',
        }),
      };
    }
    return { status: 200, body: { delivery: updated } };
  }

  public checkRegion(
    bearerToken: string,
    body: { readonly regionId?: string },
  ): PlatformHttpResult {
    const auth = this.controlPlane.authenticateApiKeyRequest({
      bearerToken,
      requiredScope: 'platform:admin',
    });
    if (!auth.authenticated) return { status: auth.httpStatus, body: auth.errorEnvelope };
    const res = this.controlPlane.checkRegionResidency({
      organizationId: auth.tenantId,
      regionId: body.regionId ?? 'ir-thr-01',
    });
    return { status: res.allowed ? 200 : 422, body: res };
  }
}
