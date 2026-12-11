# R0 — Product Decisions (Audit-Derived)

**Status:** DOCUMENTED (authorized by forensic audit recommendations + remediation mandate)  
**Date:** 2026-12-11  
**Source:** `AUDIOCODE-ULTIMATE-PRODUCT-DESIGN-FORENSIC-AUDIT.md` §1.5, §12, §18 R0

| Decision | Choice | Consequence |
|---|---|---|
| Product scope | Adobe Audition CEP = primary commercial host; Web Studio = secondary/follow-on | Navigation, docs, and release gates must not claim Web as the sole product |
| Workflow contract | Shared four stages: Source → Transcribe → Review → Export on Web and CEP | Stage labels and coaching copy stay aligned across hosts |
| Companion architecture | Local / loopback only; **no** Cloudflare audio proxy | Public Web Staging uses Browser ONNX/WASM; Companion probes gated (AUDIT-001) |
| Dead shells | `DesktopAudioStudioApp` / `MobileCompanionWorkspace` not production mounts | Marked ARCHIVE; not linked from Root |
| Lab navigation | Labs stay developer/lab-mode only; not public product nav | Header lab menu remains behind lab mode |

These decisions unblock R1–R4 execution. Production deployment remains out of scope without explicit approval.
