# Shahab Implementation Design

## Storage contract

- OPFS remains the durable browser model store.
- The active model pointer identifies the exact model ID, version, file name, size, and SHA-256.
- Installation is atomic and keeps the previous verified model on replacement failure.
- Identical verified reinstalls return immediately and never enter a chunk download.

## Runtime contract

- Browser runtime readiness remains distinct from durable model availability.
- A refresh hydrates verified model availability from OPFS.
- Runtime workers are loaded only for actual inference and remain separate from model persistence.

## Orchestration

- The transcribe action is the primary entry point and provisions the browser model only when no verified active model exists.
- Repeated transcribe operations use the hydrated OPFS model.
- Separate inline install actions were removed from the transcript panel to avoid duplicate control points.
