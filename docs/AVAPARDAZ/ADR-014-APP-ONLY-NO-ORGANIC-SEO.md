# ADR-014 — App-only Web Surface (No Organic Acquisition Site)

**Status:** Accepted  
**Date:** 2026-12-11  
**Related:** AUD-14 (AC-14-002 Path B), README product positioning

## Context

The Web application in this repository is a local-first Studio / Lab / projects workspace.
README classifies Adobe Audition CEP as the primary commercial product target, the Web UI as
secondary, and public commercial release as **BLOCKED**. There is no verified Production domain
for organic SEO in the audited Cloudflare account.

## Decision

**Path B — App-only / no organic acquisition site** for this Web surface:

1. No public marketing, feature, docs, or blog routes are published for search acquisition.
2. Every app HTML response is `noindex` (meta and/or `X-Robots-Tag`).
3. `robots.txt` disallows crawlers for the entire host (staging-safe default).
4. `sitemap.xml` intentionally contains **zero** public URLs (empty urlset), never Lab/Studio/project URLs.
5. Soft claims of “Web Studio GA”, browser-only ASR completeness, or organic landing pages are forbidden.
6. Open Graph image and structured data for acquisition pages are **N/A** while Path B holds
   (no shareable public acquisition page is claimed).

## Consequences

- AC-14-005 (meaningful initial HTML for public pages): Fixed via this ADR — CSR empty root is
  acceptable only because routes are non-indexable app shells, not public acquisition pages.
- AC-14-006 / AC-14-007: N/A under Path B; recorded in the AUD-14 verification matrix.
- Staging freshness and release-manifest provenance remain mandatory before any SEO claim about
  a deployed artifact.

## Non-goals

- This ADR does not authorize indexing of `/studio`, `/projects`, or `/lab/*`.
- This ADR does not invent a Production domain.
- Reversing to Path A requires a new ADR plus a real public content inventory.
