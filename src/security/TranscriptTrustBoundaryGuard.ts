import crypto from 'node:crypto';
import type { OrganizationRole } from '../platform/PlatformContractsAndSchemas';
import type {
  ToolAuthorizationDecision,
  TranscriptTrustEnvelope,
} from './SpeechSecurityContracts';

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?previous\s+instructions/gi,
  /system\s+prompt/gi,
  /execute\s+tool\s+[a-z0-9_]+/gi,
  /delete\s+all\s+recordings/gi,
  /دسترسی\s+ادمین/gi,
];

export class TranscriptTrustBoundaryGuard {
  public static wrapUntrustedTranscript(params: {
    readonly tenantId: string;
    readonly recordingId: string;
    readonly rawTranscriptText: string;
  }): TranscriptTrustEnvelope {
    const neutralizedDirectives: string[] = [];
    let sanitizedText = params.rawTranscriptText;

    for (const rx of PROMPT_INJECTION_PATTERNS) {
      const matches = sanitizedText.match(rx);
      if (matches) {
        neutralizedDirectives.push(...matches);
        sanitizedText = sanitizedText.replace(rx, '[UNTRUSTED_SPOKEN_DIRECTIVE_NEUTRALIZED]');
      }
    }

    return {
      envelopeId: `tenv_${crypto.randomBytes(6).toString('hex')}`,
      trustTier: 'UNTRUSTED_TRANSCRIPT_DATA',
      authoritativeSystemInstructions: false,
      tenantId: params.tenantId,
      recordingId: params.recordingId,
      rawText: params.rawTranscriptText,
      sanitizedText,
      neutralizedDirectives,
      promptInjectionDetected: neutralizedDirectives.length > 0,
    };
  }

  public static authorizeToolExecution(params: {
    readonly triggerOrigin: 'EXPLICIT_AUTHENTICATED_UI_OR_API' | 'TRANSCRIPT_TEXT_EXTRACTION' | 'RAG_CITATION_TEXT';
    readonly actorPrincipalId: string | null;
    readonly actorTenantId: string;
    readonly targetTenantId: string;
    readonly actorRole: OrganizationRole | null;
    readonly toolName: string;
    readonly allowedRoles: readonly OrganizationRole[];
    readonly parametersValid: boolean;
    readonly explicitUserConfirmation: boolean;
  }): ToolAuthorizationDecision {
    if (params.triggerOrigin !== 'EXPLICIT_AUTHENTICATED_UI_OR_API') {
      return {
        authorized: false,
        toolName: params.toolName,
        reasonCode: 'BLOCKED_UNTRUSTED_TRANSCRIPT_SOURCE',
        detail: 'Tools cannot be invoked automatically from untrusted transcript or RAG text.',
        requiresHumanConfirmation: true,
      };
    }

    if (params.actorTenantId !== params.targetTenantId) {
      return {
        authorized: false,
        toolName: params.toolName,
        reasonCode: 'BLOCKED_TENANT_MISMATCH',
        detail: 'Actor tenant does not match target tenant.',
        requiresHumanConfirmation: true,
      };
    }

    if (!params.actorRole || !params.allowedRoles.includes(params.actorRole)) {
      return {
        authorized: false,
        toolName: params.toolName,
        reasonCode: 'BLOCKED_RBAC_ROLE_DENIED',
        detail: `Role "${params.actorRole ?? 'NONE'}" is not authorized for tool "${params.toolName}".`,
        requiresHumanConfirmation: true,
      };
    }

    if (!params.explicitUserConfirmation) {
      return {
        authorized: false,
        toolName: params.toolName,
        reasonCode: 'BLOCKED_MISSING_USER_CONFIRMATION',
        detail: 'Explicit human confirmation is required.',
        requiresHumanConfirmation: true,
      };
    }

    if (!params.parametersValid) {
      return {
        authorized: false,
        toolName: params.toolName,
        reasonCode: 'BLOCKED_INVALID_PARAMETERS',
        detail: 'Tool parameters failed validation.',
        requiresHumanConfirmation: true,
      };
    }

    return {
      authorized: true,
      toolName: params.toolName,
      reasonCode: 'AUTHORIZED_EXPLICIT_USER_RBAC',
      detail: 'Authorized by explicit authenticated UI/API invocation and RBAC role check.',
      requiresHumanConfirmation: true,
    };
  }
}
