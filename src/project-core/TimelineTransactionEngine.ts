import type { ProjectDocument } from '../contracts/project-schema.contract';

export class TimelineTransactionEngine {
  private activeDoc: ProjectDocument;
  private undoStack: ProjectDocument[] = [];
  private redoStack: ProjectDocument[] = [];

  public constructor(initialDoc: ProjectDocument) {
    this.activeDoc = structuredClone(initialDoc);
  }

  public getActiveState(): ProjectDocument {
    return this.activeDoc;
  }

  public getCommittedState(): ProjectDocument {
    return this.activeDoc;
  }

  public applyTransaction(nextDoc: ProjectDocument): ProjectDocument {
    this.undoStack.push(structuredClone(this.activeDoc));
    this.redoStack = [];
    this.activeDoc = {
      ...structuredClone(nextDoc),
      revision: this.activeDoc.revision + 1,
    };
    return this.activeDoc;
  }

  public applySmartSpliceRecommendation(
    recommendationId: string,
    _roomToneRange?: unknown,
  ): ProjectDocument {
    const updatedRecommendations = this.activeDoc.recommendations.map((rec) =>
      rec.id === recommendationId
        ? {
            ...rec,
            status: 'ACCEPTED' as const,
            userDecisionTimestamp: Date.now(),
          }
        : rec,
    );
    return this.applyTransaction({
      ...this.activeDoc,
      recommendations: updatedRecommendations,
    });
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public undo(): ProjectDocument | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(structuredClone(this.activeDoc));
    this.activeDoc = prev;
    return this.activeDoc;
  }

  public redo(): ProjectDocument | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(structuredClone(this.activeDoc));
    this.activeDoc = next;
    return this.activeDoc;
  }
}
