# Audition host validation matrix (AC-03-005)

**Status:** `CLOSED_WITH_LIMIT`  
**Physical host result:** `NOT_TESTED_ON_PHYSICAL_HOST`

This cloud workspace cannot launch Adobe Audition, macOS, or Windows installers. CEP/Companion code is left intact.

| Surface | macOS | Windows | Evidence here |
|---|---|---|---|
| Adobe Audition CEP panel | NOT_TESTED_ON_PHYSICAL_HOST | NOT_TESTED_ON_PHYSICAL_HOST | `packages/audition-cep-plugin/` sources present |
| Companion loopback IPC | NOT_TESTED_ON_PHYSICAL_HOST | NOT_TESTED_ON_PHYSICAL_HOST | Node loopback contract tests only |
| Installer | NOT_TESTED_ON_PHYSICAL_HOST | NOT_TESTED_ON_PHYSICAL_HOST | installer scripts under the CEP package; no GUI run |

## Checklist (run on a physical host)

1. Install the CEP extension from `packages/audition-cep-plugin`.
2. Start Companion on `127.0.0.1` and confirm HMAC handshake.
3. Open a local session in Audition and run one transcription without cloud upload.
4. Record pass/fail in the release notes. Until that record exists, capability stays `NOT_TESTED_ON_PHYSICAL_HOST`.
