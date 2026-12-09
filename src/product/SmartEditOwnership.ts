/**
 * AC-03-011 — Canonical Smart Edit ownership.
 * Studio uses StudioWorkflowController (in-process). HTTP `/api/v2/smart-edit` is a
 * compatibility surface for Companion/plugin clients, not the Studio editor owner.
 */

export const SMART_EDIT_OWNERSHIP = {
  findingId: 'AC-03-011',
  studioCanonicalOwner: 'src/workflow/StudioWorkflowController.ts',
  httpCompatibilityRouter: 'src/workflow/SmartAudioEditHttpRouter.ts',
  httpAuthoritativeForStudio: false,
  classification: 'COMPATIBILITY_NON_AUTHORITATIVE_FOR_STUDIO' as const,
} as const;
