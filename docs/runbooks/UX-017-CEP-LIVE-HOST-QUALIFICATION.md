# UX-017 — Adobe Audition CEP Live Host Qualification

**Status:** `BLOCKED_EXTERNAL_ACTION` until a compatible desktop Adobe Audition host is available.

## Required external resource

- Adobe Audition (minimum version documented in `AdobeAuditionHostAdapter` / SESX interchange contracts; typically ≥23.0 for SESX features).
- macOS or Windows desktop (CEP does not run in this Linux Cloud Agent environment).
- Built CEP panel from `packages/audition-cep-plugin`.
- Local Companion loopback reachable from the panel.

## Qualification procedure

1. Install Audition on the desktop host; record exact product version and OS.
2. Load the AudioCode CEP extension from the package build output; confirm panel mounts.
3. Verify panel lifecycle: open, hide, reopen without orphaned IPC handles.
4. Exercise Companion IPC health + capability matrix from the panel.
5. Keyboard/focus: Tab order inside panel, Escape closes overlays, no focus trap outside panel.
6. Capture screenshots + console logs; attach SHA of the Web/Companion build under test.
7. Mark UX-017 `VALIDATED` in the UX implementation register only after live host evidence.

## What is already verified without the host

- Host capability matrix honesty (`UNVERIFIED_REQUIRES_AUDITION_HOST` rows).
- SESX exporter/validator unit contracts.
- Companion host-gate messaging on Staging when Companion is unsupported.
