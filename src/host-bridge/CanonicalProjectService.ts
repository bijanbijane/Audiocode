export class ProjectServiceError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'ProjectServiceError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface CanonicalProjectMedia {
  readonly media_id: string;
  readonly uri: string;
  readonly container: string;
  readonly sample_rate: number;
  readonly channel_count: number;
  readonly duration_sec: number;
}

export interface CanonicalEditPlanItem {
  readonly item_id: string;
  readonly action: 'CUT' | 'SHORTEN_PAUSE' | 'TRIM' | 'MARKER';
  readonly start_sec: number;
  readonly end_sec: number;
  readonly approved: boolean;
  readonly reason?: string;
}

export interface CanonicalEditPlan {
  readonly plan_id: string;
  readonly project_id: string;
  readonly base_revision: number;
  readonly status: 'DRAFT' | 'APPROVED' | 'COMMITTED';
  readonly items: readonly CanonicalEditPlanItem[];
  readonly created_at_iso: string;
  readonly committed_at_iso?: string;
}

export interface CanonicalProjectRecord {
  readonly project_id: string;
  readonly name: string;
  readonly host_id: string;
  readonly revision: number;
  readonly media: readonly CanonicalProjectMedia[];
  readonly edit_plans: readonly CanonicalEditPlan[];
  readonly created_at_iso: string;
  readonly updated_at_iso: string;
}

export class CanonicalProjectService {
  private readonly projects = new Map<string, CanonicalProjectRecord>();
  private readonly revisionSnapshots = new Map<string, Map<number, CanonicalProjectRecord>>();

  public listProjects(): CanonicalProjectRecord[] {
    return Array.from(this.projects.values());
  }

  public getProject(projectId: string): CanonicalProjectRecord | null {
    return this.projects.get(projectId) ?? null;
  }

  public createProject(input: Record<string, unknown>): CanonicalProjectRecord {
    const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : '';
    if (!name) {
      throw new ProjectServiceError('INVALID_PROJECT_INPUT', 'Project name is required.', 400);
    }
    const projectId =
      typeof input.project_id === 'string' && input.project_id.trim()
        ? input.project_id.trim()
        : `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    if (this.projects.has(projectId)) {
      throw new ProjectServiceError('DUPLICATE_PROJECT', `Project "${projectId}" already exists.`, 409);
    }
    const now = new Date().toISOString();
    const record: CanonicalProjectRecord = {
      project_id: projectId,
      name,
      host_id: typeof input.host_id === 'string' ? input.host_id : 'adobe-audition',
      revision: 1,
      media: [],
      edit_plans: [],
      created_at_iso: now,
      updated_at_iso: now,
    };
    this.projects.set(projectId, record);
    const revMap = new Map<number, CanonicalProjectRecord>();
    revMap.set(1, record);
    this.revisionSnapshots.set(projectId, revMap);
    return record;
  }

  public registerMedia(projectId: string, input: Record<string, unknown>): CanonicalProjectRecord {
    const project = this.projects.get(projectId);
    if (!project) {
      throw new ProjectServiceError('PROJECT_NOT_FOUND', `Project "${projectId}" not found.`, 404);
    }
    const media: CanonicalProjectMedia = {
      media_id:
        typeof input.media_id === 'string' && input.media_id.trim()
          ? input.media_id.trim()
          : `media_${Date.now().toString(36)}`,
      uri: typeof input.uri === 'string' ? input.uri : 'memory://audio.wav',
      container: typeof input.container === 'string' ? input.container : 'wav',
      sample_rate: Number(input.sample_rate) || 48000,
      channel_count: Number(input.channel_count) || 1,
      duration_sec: Math.max(0, Number(input.duration_sec) || 0),
    };
    const next: CanonicalProjectRecord = {
      ...project,
      revision: project.revision + 1,
      media: [...project.media, media],
      updated_at_iso: new Date().toISOString(),
    };
    this.saveRevision(next);
    return next;
  }

  public createEditPlan(projectId: string, input: Record<string, unknown>): CanonicalEditPlan {
    const project = this.projects.get(projectId);
    if (!project) {
      throw new ProjectServiceError('PROJECT_NOT_FOUND', `Project "${projectId}" not found.`, 404);
    }
    const rawItems = Array.isArray(input.items) ? input.items : [];
    const items: CanonicalEditPlanItem[] = rawItems.map((it: Record<string, unknown>, idx) => ({
      item_id:
        typeof it?.item_id === 'string' && it.item_id.trim() ? it.item_id : `item_${idx + 1}`,
      action:
        it?.action === 'SHORTEN_PAUSE' || it?.action === 'TRIM' || it?.action === 'MARKER'
          ? it.action
          : 'CUT',
      start_sec: Math.max(0, Number(it?.start_sec) || 0),
      end_sec: Math.max(0, Number(it?.end_sec) || 0),
      approved: false,
      reason: typeof it?.reason === 'string' ? it.reason : undefined,
    }));
    const plan: CanonicalEditPlan = {
      plan_id:
        typeof input.plan_id === 'string' && input.plan_id.trim()
          ? input.plan_id.trim()
          : `plan_${Date.now().toString(36)}`,
      project_id: projectId,
      base_revision: project.revision,
      status: 'DRAFT',
      items,
      created_at_iso: new Date().toISOString(),
    };
    const next: CanonicalProjectRecord = {
      ...project,
      edit_plans: [...project.edit_plans, plan],
      updated_at_iso: new Date().toISOString(),
    };
    this.projects.set(projectId, next);
    return plan;
  }

  public approveEditPlan(
    projectId: string,
    planId: string,
    approvedItemIds?: readonly string[],
  ): CanonicalEditPlan {
    const project = this.projects.get(projectId);
    if (!project) {
      throw new ProjectServiceError('PROJECT_NOT_FOUND', `Project "${projectId}" not found.`, 404);
    }
    const plan = project.edit_plans.find((p) => p.plan_id === planId);
    if (!plan) {
      throw new ProjectServiceError('EDIT_PLAN_NOT_FOUND', `Edit plan "${planId}" not found.`, 404);
    }
    const allowSet = approvedItemIds ? new Set(approvedItemIds) : null;
    const updatedPlan: CanonicalEditPlan = {
      ...plan,
      status: 'APPROVED',
      items: plan.items.map((item) => ({
        ...item,
        approved: allowSet ? allowSet.has(item.item_id) : true,
      })),
    };
    const next: CanonicalProjectRecord = {
      ...project,
      edit_plans: project.edit_plans.map((p) => (p.plan_id === planId ? updatedPlan : p)),
      updated_at_iso: new Date().toISOString(),
    };
    this.projects.set(projectId, next);
    return updatedPlan;
  }

  public commitEditPlan(
    projectId: string,
    planId: string,
    expectedRevision?: number,
  ): { readonly project: CanonicalProjectRecord; readonly edit_plan: CanonicalEditPlan } {
    const project = this.projects.get(projectId);
    if (!project) {
      throw new ProjectServiceError('PROJECT_NOT_FOUND', `Project "${projectId}" not found.`, 404);
    }
    if (expectedRevision !== undefined && expectedRevision !== project.revision) {
      throw new ProjectServiceError(
        'STALE_REVISION',
        `Expected revision ${expectedRevision}, current revision is ${project.revision}.`,
        409,
      );
    }
    const plan = project.edit_plans.find((p) => p.plan_id === planId);
    if (!plan) {
      throw new ProjectServiceError('EDIT_PLAN_NOT_FOUND', `Edit plan "${planId}" not found.`, 404);
    }
    if (plan.status !== 'APPROVED') {
      throw new ProjectServiceError('EDIT_PLAN_NOT_APPROVED', 'Edit plan must be approved before commit.', 400);
    }
    const committedPlan: CanonicalEditPlan = {
      ...plan,
      status: 'COMMITTED',
      committed_at_iso: new Date().toISOString(),
    };
    const next: CanonicalProjectRecord = {
      ...project,
      revision: project.revision + 1,
      edit_plans: project.edit_plans.map((p) => (p.plan_id === planId ? committedPlan : p)),
      updated_at_iso: new Date().toISOString(),
    };
    this.saveRevision(next);
    return { project: next, edit_plan: committedPlan };
  }

  public rollbackToRevision(projectId: string, targetRevision: number): CanonicalProjectRecord {
    const project = this.projects.get(projectId);
    if (!project) {
      throw new ProjectServiceError('PROJECT_NOT_FOUND', `Project "${projectId}" not found.`, 404);
    }
    const revMap = this.revisionSnapshots.get(projectId);
    const snapshot = revMap?.get(targetRevision);
    if (!snapshot) {
      throw new ProjectServiceError(
        'REVISION_NOT_FOUND',
        `Revision ${targetRevision} was not found for project "${projectId}".`,
        404,
      );
    }
    const rolled: CanonicalProjectRecord = {
      ...snapshot,
      revision: project.revision + 1,
      updated_at_iso: new Date().toISOString(),
    };
    this.saveRevision(rolled);
    return rolled;
  }

  private saveRevision(project: CanonicalProjectRecord): void {
    this.projects.set(project.project_id, project);
    let revMap = this.revisionSnapshots.get(project.project_id);
    if (!revMap) {
      revMap = new Map();
      this.revisionSnapshots.set(project.project_id, revMap);
    }
    revMap.set(project.revision, project);
  }
}
