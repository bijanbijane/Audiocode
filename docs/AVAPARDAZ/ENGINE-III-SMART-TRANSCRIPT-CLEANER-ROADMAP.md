# Engine III — Smart Transcript Cleaner Roadmap

**Document ID:** `AVP-ENGINE-III-STC-001`  
**Date:** 2026-12-11  
**Scope:** موتور سوم (product) = Smart Speech Edit / Smart Transcript Cleaner  
**Baseline HEAD:** `df85f7df32b94f7d85fef97ad03817b4c9edebe2` (`main`)

---

## 1. Naming (authoritative)

| Product (Studio CTA) | Technical module cluster | Not this |
| :--- | :--- | :--- |
| موتور ۱ — شهاب (SHAHAB ASR) | Engine 01 ASR | — |
| موتور ۲ — همتا (HAMTA align) | HamtaAlignmentEngine | — |
| **موتور ۳ — تدوین هوشمند / پاکسازی رونویسی** | SpeechEventEngine + PersianDisfluencyEngine + EditDecisionEngine + SuggestionsPanel + WordDeletion (soft-delete) + EdlReviewPanel | Engine 03 Audio Renderer (export DSP) |

AVAPARDAZ docs sometimes number “Engine 02 = Smart Edit” and “Engine 03 = Renderer”. Product UX uses موتور سوم = Smart Edit. This roadmap follows **product** numbering.

---

## 2. Current architecture (observed)

```text
Transcript (+ optional PCM / word timings)
        │
        ▼
┌───────────────────────────┐
│ Acoustic + Linguistic     │  SilenceAndPauseAnalyzer, PersianDisfluencyEngine,
│ analyzers                 │  PersianSemanticRepetitionEngine, SpeechEventEngine
└─────────────┬─────────────┘
              ▼
┌───────────────────────────┐
│ EditDecisionEngine        │  EDL proposals (PROPOSED → APPROVED/REJECTED → …)
└─────────────┬─────────────┘
              ▼
┌───────────────────────────┐
│ Human review UI           │  SuggestionsPanel (batch + confirm modal)
│                           │  EdlReviewPanel (per-proposal approve/reject)
└─────────────┬─────────────┘
              ▼
┌───────────────────────────┐
│ Apply (explicit only)     │  Sync-safe audio cuts (Suggestions)
│                           │  Soft-delete transcript marks (WordDeletionService)
└─────────────┬─────────────┘
              ▼
┌───────────────────────────┐
│ Restore / Undo            │  Word restore, timeline history, EDL undo/redo
└───────────────────────────┘
```

**Already strong:** detection categories (filler, stutter, repetition, silence, abandoned/false-start), intentional-repetition protection, human approval gate (`automaticApprovalEligible: false`), soft-delete independence from audio EDL, Persian filler lexicon + normalization separation, Engine02 unit tests (pass).

---

## 3. Identified defects / gaps

| ID | Gap | Risk | Status |
| :--- | :--- | :---: | :--- |
| E3-G01 | Manual Mark Deleted applies without confirmation modal | P0 (product contract) | **Fixed** (AccessibleModal on selection bar) |
| E3-G02 | No dedicated deleted-items view with bulk / full restore | P1 | **Fixed** (`DeletedItemsPanel`) |
| E3-G03 | EdlReviewPanel lacks category filters, select-all, bulk approve/reject | P1 | **Fixed** |
| E3-G04 | EdlReviewPanel lacks explicit “Confirm and Apply Deletions” final action | P0 | **Fixed** (soft-delete related tokens; silence not auto-text-deleted) |
| E3-G05 | Suggestions confirm CTA wording not aligned with product contract copy | P2 | **Fixed** |
| E3-G06 | Side-by-side original vs cleaned excerpt incomplete on EDL cards | P2 | **Fixed** |
| E3-G07 | Word-end timing from ASR still estimated (`R03-14`) — acoustic cut precision debt | P0 (upstream) | Retained; not invented timestamps |
| E3-G08 | Full Persian human-reviewed precision/recall benchmark dataset incomplete | P1 (eval) | Retained blocker |
| E3-G09 | Keyboard Delete applied soft-delete without modal | P1 | **Fixed** (`TranscriptPanel` confirm) |
| E3-G10 | Approved `REVIEW_FALSE_START` blocked from ApplicationReady / Engine 03 render | P1 | **Fixed** (still requires explicit APPROVE; never auto) |
| E3-G11 | SuggestionsPanel single-item Apply bypassed Phase B confirm | P1 | **Fixed** (Approve → Confirm and Apply Deletions) |
| E3-G12 | Soft-delete restore and EDL approve state were disconnected | P1 | **Fixed** (`EngineIiiRestoreModel` + reopen on restore) |
| E3-G13 | Studio lacked Approve-all low-risk CTA (HTTP already had it) | P2 | **Fixed** (`btn-edl-approve-low-risk`) |
| E3-G14 | Approved `REVIEW_SELF_CORRECTION` blocked from ApplicationReady / render | P1 | **Fixed** (word-bound + explicit APPROVE) |
| E3-G15 | Dual cleaner UI defaulted to legacy Suggestions over EDL | P2 | **Fixed** (inspector defaults to EDL) |
| E3-G16 | No synthetic Persian Engine III smoke fixtures | P2 | **Fixed** (`PersianEngineIiiSmoke` + fixtures); full eval corpus still E3-G08 |
| E3-G17 | FINAL_CONFIRM / review CTA still pointed at SuggestionsPanel | P1 | **Fixed** (EDL focus + copy) |

---

## 4. Requirement → Existing → Gap → Change → Test

| Requirement | Existing | Gap | Change | Test |
| :--- | :--- | :--- | :--- | :--- |
| Phase A detection only | SpeechEventEngine / EDL build does not mutate transcript | — | Retain | Engine02SmartEditing |
| Phase B human approval | SuggestionsPanel + EdlReviewPanel approve/reject | EDL bulk + confirm | EdlReviewPanel + controller batch | engine-iii UX + unit |
| Manual delete confirmation | Mark Deleted immediate | No modal | AccessibleModal confirm | soft-delete confirm test |
| Restoration | Per-word restore + Undo | No deleted-items list | DeletedItemsPanel | restore bulk test |
| Fillers / repeats / stutter / silence / abandoned | Detectors + lexicon | Eval dataset | Keep; harden only if failing tests | existing + new fixtures |
| Persian normalization | PersianTextNormalizer | — | Never write normalized into raw | existing |
| Audio cut ≠ text delete | Soft-delete independence | Copy clarity | Confirm copy + restore panel | TranscriptSoftDeleteIndependence |

---

## 5. Dependency order / tasks

1. Document baseline (this file).
2. Soft-delete confirmation + deleted-items panel + App wiring.
3. EdlReviewPanel two-phase UX (filter, select, bulk, confirm apply → soft-delete related tokens for text ops; silence stays APPROVED for render).
4. StudioWorkflowController batch approve/reject helpers.
5. Align SuggestionsPanel confirm CTA copy.
6. Tests + typecheck.
7. Commit / push feature branch (no Production deploy).

---

## 6. Acceptance criteria (Engine III)

1. Original transcript unchanged during detection.  
2. AI never silently deletes transcript content.  
3. Every applied AI deletion requires explicit user approval + confirm.  
4. Manual Mark Deleted requires confirmation.  
5. Every applied soft-delete can be restored in place.  
6. Intentional emphasis / legitimate reduplication not auto-deleted.  
7. Soft-delete does not imply audio cut.  
8. Existing editor / soft-delete / Engine02 regressions remain green.

---

## 7. Risk classification

| Risk | Mitigation |
| :--- | :--- |
| False-positive filler/discourse markers | Keep low baseLinguisticScore + preserveContexts; REVIEW not auto-apply |
| Applying EDL silence as text delete | Confirm-apply only soft-deletes token-bearing ops |
| Stale proposals after transcript edit | Existing revision guards on approve |
| OOM on long PCM analysis | Out of scope here; retain AudioSourceHandle roadmap |

---

## 8. Execution note

This document is an implementation map, not a substitute for code. Follow-up commits on `cursor/engine-iii-smart-cleaner-64dc` implement E3-G01…G06.
