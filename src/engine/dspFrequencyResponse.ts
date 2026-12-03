import type { EphemeralDspParams } from '../contracts/v1_2';

export const GRAPH_MIN_HZ = 20;
export const GRAPH_MAX_HZ = 20_000;
export const GRAPH_MIN_DB = -36;
export const GRAPH_MAX_DB = 12;

export interface DspFrequencyPoint {
  readonly freqHz: number;
  readonly staticGainDb: number;
  readonly effectiveGainDb: number;
}

export interface DspFrequencyResponseCurve {
  readonly points: readonly DspFrequencyPoint[];
  readonly passbandReductionDb: number;
  readonly effectiveAt1kHzDb: number;
  readonly effectiveAt50HzDb: number;
  readonly highPassHz: number;
}

export function mapFrequencyToSvgX(
  freqHz: number,
  width: number,
  minHz = GRAPH_MIN_HZ,
  maxHz = GRAPH_MAX_HZ,
): number {
  const safeHz = Math.max(minHz, Math.min(maxHz, freqHz));
  const ratio = (Math.log10(safeHz) - Math.log10(minHz)) / (Math.log10(maxHz) - Math.log10(minHz));
  return Number((ratio * width).toFixed(2));
}

export function mapDbToSvgY(
  db: number,
  height: number,
  minDb = GRAPH_MIN_DB,
  maxDb = GRAPH_MAX_DB,
): number {
  const clamped = Math.max(minDb, Math.min(maxDb, db));
  const ratio = (maxDb - clamped) / Math.max(1, maxDb - minDb);
  return Number((ratio * height).toFixed(2));
}

export function computeDspFrequencyResponseCurve(
  params: EphemeralDspParams,
  opts?: {
    readonly sampleRate?: number;
    readonly referenceInputDb?: number;
    readonly numPoints?: number;
  },
): DspFrequencyResponseCurve {
  const numPoints = Math.max(16, opts?.numPoints ?? 96);
  const referenceInputDb = opts?.referenceInputDb ?? -6;
  const hpfHz = Math.max(20, params.highPassHz);
  const threshold = params.compressorThresholdDb;
  const ratio = Math.max(1, params.compressorRatio);
  const overDb = Math.max(0, referenceInputDb - threshold);
  const passbandReductionDb = overDb > 0 ? Number((overDb * (1 - 1 / ratio)).toFixed(2)) : 0;

  const evalStaticGainDb = (f: number): number => {
    const r = f / hpfHz;
    // 2nd-order Butterworth HPF magnitude: r^2 / sqrt(1 + r^4)
    const mag = (r * r) / Math.sqrt(1 + r * r * r * r);
    const hpfDb = 20 * Math.log10(Math.max(mag, 1e-6));
    return hpfDb + params.masterGainDb;
  };

  const points: DspFrequencyPoint[] = [];
  const logMin = Math.log10(GRAPH_MIN_HZ);
  const logMax = Math.log10(GRAPH_MAX_HZ);

  for (let i = 0; i < numPoints; i++) {
    const t = i / (numPoints - 1);
    const freqHz = Math.pow(10, logMin + t * (logMax - logMin));
    const staticGainDb = evalStaticGainDb(freqHz);
    const effectiveGainDb = staticGainDb - passbandReductionDb;
    points.push({
      freqHz: Number(freqHz.toFixed(1)),
      staticGainDb: Number(staticGainDb.toFixed(2)),
      effectiveGainDb: Number(effectiveGainDb.toFixed(2)),
    });
  }

  return {
    points,
    passbandReductionDb,
    effectiveAt1kHzDb: Number((evalStaticGainDb(1000) - passbandReductionDb).toFixed(2)),
    effectiveAt50HzDb: Number((evalStaticGainDb(50) - passbandReductionDb).toFixed(2)),
    highPassHz: hpfHz,
  };
}

export function buildDspResponseSvgPaths(
  curve: DspFrequencyResponseCurve,
  width: number,
  height: number,
): {
  readonly staticPath: string;
  readonly effectivePath: string;
  readonly reductionAreaPath: string | null;
  readonly cutoffPoint: { readonly x: number; readonly y: number };
} {
  const staticCoords = curve.points.map((pt) => ({
    x: mapFrequencyToSvgX(pt.freqHz, width),
    y: mapDbToSvgY(pt.staticGainDb, height),
  }));
  const effCoords = curve.points.map((pt) => ({
    x: mapFrequencyToSvgX(pt.freqHz, width),
    y: mapDbToSvgY(pt.effectiveGainDb, height),
  }));

  const toPath = (coords: ReadonlyArray<{ x: number; y: number }>) =>
    coords.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');

  const staticPath = toPath(staticCoords);
  const effectivePath = toPath(effCoords);

  let reductionAreaPath: string | null = null;
  if (curve.passbandReductionDb > 0.05 && staticCoords.length > 0) {
    const topPart = staticCoords.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
    const bottomPart = [...effCoords]
      .reverse()
      .map((p) => `L${p.x},${p.y}`)
      .join(' ');
    reductionAreaPath = `${topPart} ${bottomPart} Z`;
  }

  const cutoffX = mapFrequencyToSvgX(curve.highPassHz, width);
  const nearest = curve.points.reduce((best, cur) =>
    Math.abs(cur.freqHz - curve.highPassHz) < Math.abs(best.freqHz - curve.highPassHz) ? cur : best,
  );
  const cutoffY = mapDbToSvgY(nearest.effectiveGainDb, height);

  return {
    staticPath,
    effectivePath,
    reductionAreaPath,
    cutoffPoint: { x: cutoffX, y: cutoffY },
  };
}
