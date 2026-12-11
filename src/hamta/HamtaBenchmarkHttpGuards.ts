export class HamtaBenchmarkHttpError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'HamtaBenchmarkHttpError';
    this.code = code;
  }
}

export interface HamtaInventoryModelsShape {
  readonly ctcModel?: { status?: unknown; message?: unknown };
  readonly transducerModel?: { status?: unknown; message?: unknown };
}

export interface HamtaInventorySampleShape {
  readonly sampleId: string;
  readonly title: string;
  readonly category: string;
  readonly speechStyle: string;
  readonly language: string;
  readonly speakerId: string;
  readonly sessionId: string;
  readonly speakerCount: number;
  readonly transcriptText: string;
  readonly transcriptSource: string;
  readonly split: string;
  readonly licenseInfo: Record<string, unknown>;
}

export interface HamtaInventoryPayload {
  readonly models?: HamtaInventoryModelsShape;
  readonly manifest?: { samples?: HamtaInventorySampleShape[] };
  readonly annotationsBySampleId?: Record<string, unknown>;
  readonly runs?: Array<{ runId: string; [key: string]: unknown }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseInventorySample(value: unknown): HamtaInventorySampleShape | null {
  if (!isRecord(value)) return null;
  if (typeof value.sampleId !== 'string' || value.sampleId.length === 0) return null;
  if (typeof value.title !== 'string') return null;
  if (typeof value.transcriptText !== 'string') return null;
  return {
    sampleId: value.sampleId,
    title: value.title,
    category: typeof value.category === 'string' ? value.category : 'UNKNOWN',
    speechStyle: typeof value.speechStyle === 'string' ? value.speechStyle : 'UNKNOWN',
    language: typeof value.language === 'string' ? value.language : 'fa',
    speakerId: typeof value.speakerId === 'string' ? value.speakerId : 'unknown',
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : 'unknown',
    speakerCount: typeof value.speakerCount === 'number' ? value.speakerCount : 1,
    transcriptText: value.transcriptText,
    transcriptSource:
      typeof value.transcriptSource === 'string' ? value.transcriptSource : 'UNKNOWN',
    split: typeof value.split === 'string' ? value.split : 'UNKNOWN',
    licenseInfo: isRecord(value.licenseInfo) ? value.licenseInfo : {},
  };
}

export function parseHamtaInventoryPayload(body: unknown): HamtaInventoryPayload {
  if (!isRecord(body)) {
    throw new HamtaBenchmarkHttpError(
      'HAMTA_INVENTORY_SCHEMA_INVALID',
      'HAMTA inventory payload must be an object.',
    );
  }

  let models: HamtaInventoryModelsShape | undefined;
  if (isRecord(body.models)) {
    models = body.models as HamtaInventoryModelsShape;
  }

  let samples: HamtaInventorySampleShape[] | undefined;
  if (isRecord(body.manifest)) {
    const rawSamples = body.manifest.samples;
    if (Array.isArray(rawSamples)) {
      samples = rawSamples
        .map(parseInventorySample)
        .filter((s): s is HamtaInventorySampleShape => s !== null);
    }
  }

  let annotationsBySampleId: Record<string, unknown> | undefined;
  if (isRecord(body.annotationsBySampleId)) {
    annotationsBySampleId = body.annotationsBySampleId;
  }

  let runs: Array<{ runId: string; [key: string]: unknown }> | undefined;
  if (Array.isArray(body.runs)) {
    runs = body.runs
      .filter(isRecord)
      .filter((r): r is Record<string, unknown> & { runId: string } => typeof r.runId === 'string')
      .map((r) => ({ ...r, runId: r.runId }));
  }

  return {
    models,
    manifest: samples ? { samples } : isRecord(body.manifest) ? { samples: [] } : undefined,
    annotationsBySampleId,
    runs,
  };
}

export async function fetchHamtaJson(
  url: string,
  signal: AbortSignal,
): Promise<unknown> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new HamtaBenchmarkHttpError(
      'HAMTA_HTTP_ERROR',
      `HAMTA request failed with ${res.status}`,
    );
  }
  return res.json();
}
