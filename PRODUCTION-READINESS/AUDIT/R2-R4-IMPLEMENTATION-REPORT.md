# R2–R4 Implementation Report

## R2 — Simplify Core Workflow

| Requirement | Implementation | Status |
|---|---|---|
| Projects Home simplified | Search/filter/sort hidden until ≥8 projects; empty-state 4 stages renamed Source/Transcribe/Review/Export | PARTIALLY VERIFIED |
| Four fixed project stages | `deriveStudioWorkflowStep` + HeaderNav labels + stage coaching banner | PARTIALLY VERIFIED |
| Transcribe local-model honesty | Stage coach copy + existing HonestOnboardingCopy | PARTIALLY VERIFIED |
| Review unified selection | Reused existing StudioMainWorkspace unified selection | VERIFIED (retain) |
| Export preset-first | Stage routes to existing RenderExportModal; advanced remains in modal | PARTIALLY VERIFIED |
| Settings short + Advanced | Existing SettingsCenterModal advanced tab retained | VERIFIED (retain) |

**Changed files:** `src/studio/deriveStudioWorkflowStep.ts(+test)`, `src/App.tsx`, `src/components/ProjectsHubView.tsx`

## R3 — Design System / Shell

| Requirement | Implementation | Status |
|---|---|---|
| Token contract | `src/design-system/TOKEN_CONTRACT.md` | PARTIALLY VERIFIED |
| CEP bridge | `--avp-*` aliases in CEP `styles.css` | PARTIALLY VERIFIED |
| Shared primitives library rebuild | Not rebuilt (would be unrelated redesign) | DEFERRED |
| Focus/keyboard unification | Relies on R1 splitter/tabs + existing avp controls | PARTIALLY VERIFIED |

## R4 — Internal architecture

| Requirement | Implementation | Status |
|---|---|---|
| Extract Project/Import/ASR services | Deferred (regression risk); R2 uses existing compose | DEFERRED (AUDIT-011) |
| Archive dead shells | ARCHIVE headers on Desktop/Mobile shells | VERIFIED |
| Lab out of public nav | Already lab-mode gated; unchanged | VERIFIED (retain) |
| Docs / lockfile / staging sync | README AUDIT-009; STAGING remediation note | PARTIALLY VERIFIED |
