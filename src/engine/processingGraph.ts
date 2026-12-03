import type {
  PdcBranchCompensation,
  PdcPlan,
  ProcessingGraphEdge,
  ProcessingNodeDescriptor,
} from '../contracts/v1_2';

export interface DspBypassFlags {
  readonly highPassBypassed: boolean;
  readonly noiseGateBypassed: boolean;
  readonly compressorBypassed: boolean;
  readonly limiterBypassed: boolean;
}

export function createDefaultStudioGraph(): {
  nodes: ProcessingNodeDescriptor[];
  edges: ProcessingGraphEdge[];
} {
  const nodes: ProcessingNodeDescriptor[] = [
    {
      id: 'source-input',
      name: 'Track PCM Source',
      labelFa: 'ورودی خام ترک صوتی',
      kind: 'source',
      executionMode: 'Real-Time',
      chunkSafe: true,
      latencySamples: 0,
      preRollSamples: 0,
      tailSamples: 0,
      bypassed: false,
    },
    {
      id: 'hpf-80hz',
      name: 'High-Pass Filter (Rumble)',
      labelFa: 'فیلتر بالاگذر (حذف رامبل)',
      kind: 'eq',
      executionMode: 'Real-Time',
      chunkSafe: true,
      latencySamples: 64,
      preRollSamples: 128,
      tailSamples: 64,
      bypassed: false,
    },
    {
      id: 'noise-gate',
      name: 'Adaptive Room Noise Gate',
      labelFa: 'گیت نویز تطبیقی اتاق',
      kind: 'gate',
      executionMode: 'Real-Time',
      chunkSafe: true,
      latencySamples: 240,
      preRollSamples: 256,
      tailSamples: 480,
      bypassed: false,
    },
    {
      id: 'voice-compressor',
      name: 'Vocal Dynamics Compressor',
      labelFa: 'کمپرسور پویای صدای گوینده',
      kind: 'compressor',
      executionMode: 'Real-Time',
      chunkSafe: true,
      latencySamples: 512,
      preRollSamples: 512,
      tailSamples: 960,
      bypassed: false,
    },
    {
      id: 'master-bus',
      name: 'Master Mix Bus',
      labelFa: 'باس میکس نهایی (PDC Sync)',
      kind: 'bus-mix',
      executionMode: 'Real-Time',
      chunkSafe: true,
      latencySamples: 0,
      preRollSamples: 0,
      tailSamples: 0,
      bypassed: false,
    },
    {
      id: 'true-peak-limiter',
      name: 'Broadcast True-Peak Limiter',
      labelFa: 'لیمیتر استاندارد پخش (-1.0 dBTP)',
      kind: 'limiter',
      executionMode: 'Real-Time',
      chunkSafe: true,
      latencySamples: 256,
      preRollSamples: 256,
      tailSamples: 256,
      bypassed: false,
    },
  ];

  const edges: ProcessingGraphEdge[] = [
    { fromNodeId: 'source-input', toNodeId: 'hpf-80hz' },
    { fromNodeId: 'hpf-80hz', toNodeId: 'noise-gate' },
    { fromNodeId: 'noise-gate', toNodeId: 'voice-compressor' },
    { fromNodeId: 'voice-compressor', toNodeId: 'master-bus' },
    { fromNodeId: 'source-input', toNodeId: 'master-bus' },
    { fromNodeId: 'master-bus', toNodeId: 'true-peak-limiter' },
  ];

  return { nodes, edges };
}

export function deriveDspBypassFlags(nodes: readonly ProcessingNodeDescriptor[]): DspBypassFlags {
  const byKind = (kind: ProcessingNodeDescriptor['kind']) =>
    nodes.find((n) => n.kind === kind)?.bypassed ?? false;
  return {
    highPassBypassed: byKind('eq'),
    noiseGateBypassed: byKind('gate'),
    compressorBypassed: byKind('compressor'),
    limiterBypassed: byKind('limiter'),
  };
}

export function planProcessingGraphPdc(
  nodes: readonly ProcessingNodeDescriptor[],
  edges: readonly ProcessingGraphEdge[],
): PdcPlan {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
    incoming.set(n.id, []);
  }

  for (const e of edges) {
    if (!nodeMap.has(e.fromNodeId) || !nodeMap.has(e.toNodeId)) continue;
    outgoing.get(e.fromNodeId)!.push(e.toNodeId);
    incoming.get(e.toNodeId)!.push(e.fromNodeId);
    inDegree.set(e.toNodeId, (inDegree.get(e.toNodeId) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const topologicalOrder: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    topologicalOrder.push(id);
    for (const nextId of outgoing.get(id) ?? []) {
      const nextDeg = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) queue.push(nextId);
    }
  }

  const isValidDag = topologicalOrder.length === nodes.length;
  const maxLatencyToNode = new Map<string, number>();
  let totalPreRollSamples = 0;
  let totalTailSamples = 0;

  for (const id of topologicalOrder) {
    const node = nodeMap.get(id)!;
    const ownLatency = node.bypassed ? 0 : node.latencySamples;
    if (!node.bypassed) {
      totalPreRollSamples += node.preRollSamples;
      totalTailSamples = Math.max(totalTailSamples, node.tailSamples);
    }
    let maxParentLatency = 0;
    for (const parentId of incoming.get(id) ?? []) {
      maxParentLatency = Math.max(maxParentLatency, maxLatencyToNode.get(parentId) ?? 0);
    }
    maxLatencyToNode.set(id, maxParentLatency + ownLatency);
  }

  const branchCompensations: PdcBranchCompensation[] = [];
  for (const node of nodes) {
    const parents = incoming.get(node.id) ?? [];
    if (parents.length > 1) {
      const maxBusLatencySamples = Math.max(
        ...parents.map((pid) => maxLatencyToNode.get(pid) ?? 0),
      );
      for (const pid of parents) {
        const pathLatencySamples = maxLatencyToNode.get(pid) ?? 0;
        const insertedDelaySamples = Math.max(0, maxBusLatencySamples - pathLatencySamples);
        branchCompensations.push({
          branchRootNodeId: `${pid}->${node.id}`,
          pathLatencySamples,
          maxBusLatencySamples,
          insertedDelaySamples,
        });
      }
    }
  }

  const totalGraphLatencySamples =
    topologicalOrder.length > 0
      ? Math.max(...Array.from(maxLatencyToNode.values()))
      : 0;

  return {
    isValidDag,
    topologicalOrder,
    totalGraphLatencySamples,
    totalPreRollSamples,
    totalTailSamples,
    branchCompensations,
  };
}
