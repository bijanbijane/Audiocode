import { SampleRate } from '../contracts/timebase.contract';
import { deterministicHexHash } from '../ai-engine/edit-decision/EditProvenance';

export interface ProcessingNodeSpec {
  readonly id: string;
  readonly kind?: string;
  readonly type?: string;
  readonly version?: string;
  readonly enabled?: boolean;
  readonly latencySamples: number;
  readonly preRollSamples?: number;
  readonly tailSamples?: number;
  readonly bypassed?: boolean;
  readonly parameters?: Readonly<Record<string, unknown>>;
  readonly committedParameters?: Readonly<Record<string, unknown>>;
}

export interface GraphEdge {
  readonly fromNodeId: string;
  readonly toNodeId: string;
}

export interface CompiledProcessingGraphPlan {
  readonly isValidDag: boolean;
  readonly orderedNodeIds: readonly string[];
  readonly totalGraphLatencySamples: number;
  readonly nodeLatenciesSamples: Readonly<Record<string, number>>;
  readonly pdcCompensationSamples: Readonly<Record<string, number>>;
  readonly deterministicCacheKey: string;
}

export class ProcessingGraphEngine {
  public compileGraph(
    nodes: readonly ProcessingNodeSpec[],
    edges: readonly GraphEdge[],
    sampleRate: SampleRate,
    inputAssetHashes: readonly string[],
  ): CompiledProcessingGraphPlan {
    const nodeMap = new Map<string, ProcessingNodeSpec>();
    const inDegree = new Map<string, number>();
    const adj = new Map<string, string[]>();
    const reverseAdj = new Map<string, string[]>();

    for (const n of nodes) {
      nodeMap.set(n.id, n);
      inDegree.set(n.id, 0);
      adj.set(n.id, []);
      reverseAdj.set(n.id, []);
    }

    for (const edge of edges) {
      if (!nodeMap.has(edge.fromNodeId) || !nodeMap.has(edge.toNodeId)) continue;
      adj.get(edge.fromNodeId)!.push(edge.toNodeId);
      reverseAdj.get(edge.toNodeId)!.push(edge.fromNodeId);
      inDegree.set(edge.toNodeId, (inDegree.get(edge.toNodeId) ?? 0) + 1);
    }

    const queue: string[] = [];
    for (const [id, deg] of inDegree.entries()) {
      if (deg === 0) queue.push(id);
    }

    const orderedNodeIds: string[] = [];
    const cumulativeLatency = new Map<string, number>();

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      orderedNodeIds.push(currentId);
      const spec = nodeMap.get(currentId)!;
      const disabled = spec.bypassed || spec.enabled === false;
      const ownLatency = disabled ? 0 : Math.max(0, Math.round(spec.latencySamples));
      const parents = reverseAdj.get(currentId) ?? [];
      const maxParentLatency = parents.reduce(
        (maxVal, pid) => Math.max(maxVal, cumulativeLatency.get(pid) ?? 0),
        0,
      );
      cumulativeLatency.set(currentId, maxParentLatency + ownLatency);

      for (const nextId of adj.get(currentId) ?? []) {
        const nextDeg = (inDegree.get(nextId) ?? 0) - 1;
        inDegree.set(nextId, nextDeg);
        if (nextDeg === 0) queue.push(nextId);
      }
    }

    const isValidDag = orderedNodeIds.length === nodes.length;
    const totalGraphLatencySamples = Array.from(cumulativeLatency.values()).reduce(
      (maxVal, v) => Math.max(maxVal, v),
      0,
    );

    const nodeLatenciesSamples: Record<string, number> = {};
    const pdcCompensationSamples: Record<string, number> = {};
    for (const n of nodes) {
      const cum = cumulativeLatency.get(n.id) ?? 0;
      const disabled = n.bypassed || n.enabled === false;
      nodeLatenciesSamples[n.id] = disabled ? 0 : Math.max(0, Math.round(n.latencySamples));
      pdcCompensationSamples[n.id] = Math.max(0, totalGraphLatencySamples - cum);
    }

    const deterministicCacheKey = `graph_cache_${deterministicHexHash(
      JSON.stringify({
        sampleRate,
        inputAssetHashes: [...inputAssetHashes].sort(),
        nodes: nodes.map((n) => ({
          id: n.id,
          kind: n.kind ?? n.type ?? 'generic',
          version: n.version ?? null,
          latencySamples: n.latencySamples,
          bypassed: Boolean(n.bypassed || n.enabled === false),
          parameters: n.parameters ?? n.committedParameters ?? null,
        })),
        edges,
      }),
    ).slice(0, 32)}`;

    return {
      isValidDag,
      orderedNodeIds,
      totalGraphLatencySamples,
      nodeLatenciesSamples,
      pdcCompensationSamples,
      deterministicCacheKey,
    };
  }
}
