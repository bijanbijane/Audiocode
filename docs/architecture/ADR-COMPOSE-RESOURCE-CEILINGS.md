# ADR: Compose Resource Ceilings (AC-11-005)

## Status

Accepted — conservative desktop-safe defaults for `deploy/docker-compose.separated.yml`.

## Decision

| Service | CPU limit | Memory limit | Rationale |
|---|---|---|---|
| avapardaz-web | 1.0 | 512 MiB | Static/Nginx edge |
| avapardaz-api | 2.0 | 2048 MiB | Local ASR/edit headroom without starving host |
| avapardaz-platform-api | 1.0 | 1024 MiB | Metadata API only |
| postgres | 1.0 | 1024 MiB | Local platform DB |

These are **fail-safe ceilings**, not capacity guarantees. Raise only after measured stress on the target host. Cloud ASR remains disabled.
