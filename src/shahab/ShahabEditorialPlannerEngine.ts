import crypto from 'node:crypto';

export const SHAHAB_EDITORIAL_PLANNER_CONTRACT_VERSION = '1.0.0';

export interface EditorialProfileDefinition {
  readonly profileId: 'PODCAST_CLEANUP' | 'INTERVIEW_SAFE' | 'BROADCAST_STRICT';
  readonly removeLongSilencesMs: number;
  readonly requireExplicitApproval: boolean;
}

export interface EditPlanGenerationInput {
  readonly audioId: string;
  readonly profileId?: EditorialProfileDefinition['profileId'];
  readonly candidates?: readonly {
    readonly operationId?: string;
    readonly kind: 'TRIM_SILENCE' | 'FLAG_CLIPPING' | 'MARK_RETENTION';
    readonly startSample: number;
    readonly endSample: number;
    readonly reason: string;
  }[];
  readonly protectedRanges?: readonly {
    readonly startSample: number;
    readonly endSample: number;
    readonly reason: string;
  }[];
}

export interface EditPlanOperation {
  readonly operationId: string;
  readonly kind: 'TRIM_SILENCE' | 'FLAG_CLIPPING' | 'MARK_RETENTION';
  readonly startSample: number;
  readonly endSample: number;
  readonly reason: string;
  readonly status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  readonly reviewedBy?: string;
}

export interface EditDecisionPlan {
  readonly planId: string;
  readonly audioId: string;
  readonly profile: EditorialProfileDefinition;
  readonly invalidated: boolean;
  readonly invalidationReason: string | null;
  readonly operations: readonly EditPlanOperation[];
  readonly protectedRanges: readonly {
    readonly startSample: number;
    readonly endSample: number;
    readonly reason: string;
    readonly actor?: string;
  }[];
  readonly conflicts: readonly string[];
  readonly consistencyReport: {
    readonly status: 'CONSISTENT' | 'HAS_CONFLICTS' | 'INVALIDATED';
  };
}

const EDITORIAL_PROFILES: readonly EditorialProfileDefinition[] = [
  {
    profileId: 'PODCAST_CLEANUP',
    removeLongSilencesMs: 1200,
    requireExplicitApproval: true,
  },
  {
    profileId: 'INTERVIEW_SAFE',
    removeLongSilencesMs: 2000,
    requireExplicitApproval: true,
  },
  {
    profileId: 'BROADCAST_STRICT',
    removeLongSilencesMs: 900,
    requireExplicitApproval: true,
  },
];

function computeConflicts(
  operations: readonly EditPlanOperation[],
  protectedRanges: readonly { readonly startSample: number; readonly endSample: number }[],
): string[] {
  const conflicts: string[] = [];
  for (const op of operations) {
    if (op.status === 'REJECTED') continue;
    for (const prot of protectedRanges) {
      if (op.startSample < prot.endSample && op.endSample > prot.startSample) {
        conflicts.push(`${op.operationId} overlaps protected range [${prot.startSample}, ${prot.endSample}]`);
      }
    }
  }
  return conflicts;
}

export class ShahabEditorialPlannerEngine {
  private readonly plans = new Map<string, EditDecisionPlan>();

  public listProfiles(): readonly EditorialProfileDefinition[] {
    return EDITORIAL_PROFILES;
  }

  public generateEditPlan(input: EditPlanGenerationInput): EditDecisionPlan {
    const profile =
      EDITORIAL_PROFILES.find((p) => p.profileId === input.profileId) ?? EDITORIAL_PROFILES[0];
    const planId = `edl-${crypto.randomUUID()}`;
    const operations: EditPlanOperation[] = (input.candidates ?? []).map((cand, idx) => ({
      operationId: cand.operationId || `op-${idx + 1}`,
      kind: cand.kind,
      startSample: Math.max(0, Math.round(cand.startSample)),
      endSample: Math.max(Math.round(cand.startSample), Math.round(cand.endSample)),
      reason: cand.reason,
      status: 'PENDING_REVIEW',
    }));
    const protectedRanges = [...(input.protectedRanges ?? [])];
    const conflicts = computeConflicts(operations, protectedRanges);

    const plan: EditDecisionPlan = {
      planId,
      audioId: input.audioId,
      profile,
      invalidated: false,
      invalidationReason: null,
      operations,
      protectedRanges,
      conflicts,
      consistencyReport: {
        status: conflicts.length > 0 ? 'HAS_CONFLICTS' : 'CONSISTENT',
      },
    };
    this.plans.set(planId, plan);
    return plan;
  }

  public approveEditOperation(planId: string, operationId: string, actor = 'reviewer'): EditDecisionPlan {
    const plan = this.plans.get(planId);
    if (!plan) throw new Error(`Edit plan "${planId}" not found.`);
    const updatedOps = plan.operations.map((op) =>
      op.operationId === operationId ? { ...op, status: 'APPROVED' as const, reviewedBy: actor } : op,
    );
    const conflicts = computeConflicts(updatedOps, plan.protectedRanges);
    const updated: EditDecisionPlan = {
      ...plan,
      operations: updatedOps,
      conflicts,
      consistencyReport: {
        status: plan.invalidated
          ? 'INVALIDATED'
          : conflicts.length > 0
            ? 'HAS_CONFLICTS'
            : 'CONSISTENT',
      },
    };
    this.plans.set(planId, updated);
    return updated;
  }

  public rejectEditOperation(
    planId: string,
    operationId: string,
    reason?: string,
    actor = 'reviewer',
  ): EditDecisionPlan {
    const plan = this.plans.get(planId);
    if (!plan) throw new Error(`Edit plan "${planId}" not found.`);
    const updatedOps = plan.operations.map((op) =>
      op.operationId === operationId
        ? {
            ...op,
            status: 'REJECTED' as const,
            reason: reason ? `${op.reason} [rejected: ${reason}]` : op.reason,
            reviewedBy: actor,
          }
        : op,
    );
    const conflicts = computeConflicts(updatedOps, plan.protectedRanges);
    const updated: EditDecisionPlan = {
      ...plan,
      operations: updatedOps,
      conflicts,
      consistencyReport: {
        status: plan.invalidated
          ? 'INVALIDATED'
          : conflicts.length > 0
            ? 'HAS_CONFLICTS'
            : 'CONSISTENT',
      },
    };
    this.plans.set(planId, updated);
    return updated;
  }

  public protectSourceRange(
    planId: string,
    range: {
      readonly startSample: number;
      readonly endSample: number;
      readonly reason: string;
      readonly actor?: string;
    },
  ): EditDecisionPlan {
    const plan = this.plans.get(planId);
    if (!plan) throw new Error(`Edit plan "${planId}" not found.`);
    const protectedRanges = [...plan.protectedRanges, range];
    const conflicts = computeConflicts(plan.operations, protectedRanges);
    const updated: EditDecisionPlan = {
      ...plan,
      protectedRanges,
      conflicts,
      consistencyReport: {
        status: plan.invalidated
          ? 'INVALIDATED'
          : conflicts.length > 0
            ? 'HAS_CONFLICTS'
            : 'CONSISTENT',
      },
    };
    this.plans.set(planId, updated);
    return updated;
  }

  public invalidatePlansOnDependencyChange(audioId: string, reason: string): readonly EditDecisionPlan[] {
    const updatedPlans: EditDecisionPlan[] = [];
    for (const [planId, plan] of this.plans.entries()) {
      if (plan.audioId === audioId) {
        const next: EditDecisionPlan = {
          ...plan,
          invalidated: true,
          invalidationReason: reason,
          consistencyReport: { status: 'INVALIDATED' },
        };
        this.plans.set(planId, next);
        updatedPlans.push(next);
      }
    }
    return updatedPlans;
  }

  public dispose(): void {
    this.plans.clear();
  }
}
