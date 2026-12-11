# Requirement Inventory — AUDIOCODE-ULTIMATE-PRODUCT-DESIGN-2026-12-11

State machine: `OPEN → INVESTIGATING → ROOT_CAUSE_CONFIRMED → IMPLEMENTING → TESTING → RE_AUDITING → VERIFIED_CLOSED`  
Terminal alternatives: `BLOCKED_EXTERNAL_ACTION` | `NOT_APPLICABLE_WITH_EVIDENCE`

## Findings (AUDIT)

| REQ ID | Source | Severity | Acceptance summary | Status |
|---|---|---|---|---|
| REQ-A001 | AUDIT-001 | P1 | Honest Companion unavailable on public web; no cloud audio; CSP match | IMPLEMENTING→verify |
| REQ-A002 | AUDIT-002 | P2 | CEP poll loss keeps job; Start locked; Retry/Cancel; no orphan | VERIFIED_CLOSED (pending re-prove) |
| REQ-A003 | AUDIT-003 | P2 | Keyboard splitter Arrow/Home/End + SR valuetext | VERIFIED_CLOSED (pending re-prove) |
| REQ-A004 | AUDIT-004 | P2 | CEP tablist/tabpanel ARIA + labeled fields | VERIFIED_CLOSED (pending re-prove) |
| REQ-A005 | AUDIT-005 | P2 | Worker observability without PII/audio | VERIFIED_CLOSED (config) |
| REQ-A006 | AUDIT-006 | P2 | Transcript primary toolbar progressive disclosure | VERIFIED_CLOSED (pending re-prove) |
| REQ-A007 | AUDIT-007 | P3 | No repeated 404 for unavailable Shahab HTTP; honest status | OPEN |
| REQ-A008 | AUDIT-008 | P3 | Dead shells not production-mounted; archive proven | IMPLEMENTING |
| REQ-A009 | AUDIT-009 | P3 | Lockfile policy + CI enforce; deterministic install | OPEN |
| REQ-A010 | AUDIT-010 | P3 | Staging docs match live deploy SHA/tests | VERIFIED_CLOSED |
| REQ-A011 | AUDIT-011 | P3 | App orchestration slice extracted; Root composes | OPEN |
| REQ-A012 | AUDIT-012 | P3 | D1 table count evidence via schema query; metadata gap documented | OPEN |

## Product acceptance (§19)

| REQ ID | Area | Status |
|---|---|---|
| REQ-P01 | Task success (new user import→transcribe→edit→export) | PARTIAL — needs Staging/browser |
| REQ-P02 | Privacy / local processing claims match runtime | PARTIAL — Companion gate + CSP |
| REQ-P03 | Import integrity (fail-closed, preserve prior project) | RETAIN — engines |
| REQ-P04 | ASR lifecycle Progress/Cancel/Resume | PARTIAL — CEP FSM done; web re-prove |
| REQ-P05 | Review/Editing unified selection + Undo | RETAIN |
| REQ-P06 | Export complete + decodable | PARTIAL — preset-first polish |
| REQ-P07 | Accessibility keyboard/ARIA | PARTIAL — splitter/tabs; SR external |
| REQ-P08 | Responsive / RTL | PARTIAL — source; viewport external |
| REQ-P09 | Runtime recovery messaging | PARTIAL |
| REQ-P10 | Adobe Host qualification | BLOCKED_EXTERNAL_ACTION |

## Roadmap phases

| REQ ID | Phase | Status |
|---|---|---|
| REQ-R0 | Product decisions | VERIFIED_CLOSED (documented) |
| REQ-R2 | Four-stage workflow | PARTIAL |
| REQ-R3 | Design system / CEP bridge | PARTIAL |
| REQ-R4 | Architecture / docs / labs | PARTIAL |
| REQ-R5 | Full qualification matrix | BLOCKED_EXTERNAL_ACTION |
