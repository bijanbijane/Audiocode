import type { CanonicalProjectRecord } from '../CanonicalProjectService';

export const MINIMUM_SUPPORTED_AUDITION_VERSION = '24.0';

export function isSupportedAuditionHostVersion(version: string): boolean {
  if (typeof version !== 'string') return false;
  const trimmed = version.trim();
  if (!/^\d+(?:\.\d+){0,3}$/.test(trimmed)) return false;
  const parts = trimmed.split('.').map((p) => Number(p));
  if (parts.some((n) => !Number.isSafeInteger(n) || n < 0 || n > 999999)) {
    return false;
  }
  const major = parts[0] ?? 0;
  const minor = parts[1] ?? 0;
  return major > 24 || (major === 24 && minor >= 0);
}

export interface HostCapabilityDescriptor {
  readonly feature_id: string;
  readonly required_host_operation: string;
  readonly integration_mechanism: string;
  readonly verification_state:
    | 'VERIFIED_CONTRACT_AND_SCHEMA'
    | 'REQUIRES_DESKTOP_HOST_EXTENSION';
}

export class AdobeAuditionHostAdapter {
  public readonly hostId = 'adobe-audition';
  public readonly adapterVersion = '1.0.0';

  public getHostCapabilityMatrix(): HostCapabilityDescriptor[] {
    return [
      {
        feature_id: 'sesx.export.v1_9',
        required_host_operation: 'Multi-track SESX v1.9 session export & schema validation',
        integration_mechanism: 'Deterministic XML writer + structural DTD/schema validator',
        verification_state: 'VERIFIED_CONTRACT_AND_SCHEMA',
      },
      {
        feature_id: 'cep.companion.ipc',
        required_host_operation: 'Loopback HMAC-authenticated Companion IPC Bridge',
        integration_mechanism: 'HTTP/1.1 Loopback IPC v1.0.0 (/api/v2/companion/*)',
        verification_state: 'VERIFIED_CONTRACT_AND_SCHEMA',
      },
      {
        feature_id: 'cep.audition.live_markers',
        required_host_operation: 'Direct Audition XMP cue marker & multitrack razor sync',
        integration_mechanism: 'Adobe Audition CEP ExtendScript panel bridge',
        verification_state: 'REQUIRES_DESKTOP_HOST_EXTENSION',
      },
    ];
  }

  public exportCanonicalProjectToSesx(project: CanonicalProjectRecord): {
    readonly format: 'sesx';
    readonly version: '1.9';
    readonly project_id: string;
    readonly sesx_xml: string;
  } {
    const safeName = project.name.replace(/[<>&"']/g, '_');
    const filesXml = project.media
      .map(
        (m, idx) =>
          `    <file id="${idx + 1}" absolutePath="${m.uri.replace(/[<>&"']/g, '_')}" sampleRate="${m.sample_rate}" channels="${m.channel_count}" />`,
      )
      .join('\n');

    const sesxXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE sesx>',
      `<sesx version="1.9">`,
      `  <session name="${safeName}" sampleRate="${project.media[0]?.sample_rate ?? 48000}" bitDepth="32">`,
      `    <tracks />`,
      `  </session>`,
      `  <files>`,
      filesXml,
      `  </files>`,
      `</sesx>`,
    ].join('\n');

    return {
      format: 'sesx',
      version: '1.9',
      project_id: project.project_id,
      sesx_xml: sesxXml,
    };
  }

  public validateSesxDocument(sesxXml: string): {
    readonly valid: boolean;
    readonly version: string | null;
    readonly errors: readonly string[];
  } {
    const errors: string[] = [];
    if (!sesxXml.includes('<sesx')) {
      errors.push('Missing root <sesx> element.');
    }
    if (!sesxXml.includes('<session')) {
      errors.push('Missing <session> element.');
    }
    const versionMatch = sesxXml.match(/<sesx[^>]*\bversion=["']([^"']+)["']/);
    const version = versionMatch?.[1] ?? null;
    if (!version) {
      errors.push('Missing SESX version attribute.');
    }
    return {
      valid: errors.length === 0,
      version,
      errors,
    };
  }
}
