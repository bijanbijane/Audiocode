/**
 * AC-14-012 — Source/runtime route parity contracts for the same-SHA artifact.
 */
import { classifyPath, type ClassifiedPath } from './Aud14SeoPolicy.ts';

export interface RouteContractExpectation {
  readonly path: string;
  readonly expected: ClassifiedPath;
}

export const AUD14_ROUTE_CONTRACT_MATRIX: readonly RouteContractExpectation[] = Object.freeze([
  { path: '/', expected: classifyPath('/') },
  { path: '/projects', expected: classifyPath('/projects') },
  { path: '/studio', expected: classifyPath('/studio') },
  { path: '/studio/demo-project', expected: classifyPath('/studio/demo-project') },
  { path: '/lab/shahab', expected: classifyPath('/lab/shahab') },
  { path: '/lab/graph', expected: classifyPath('/lab/graph') },
  { path: '/robots.txt', expected: classifyPath('/robots.txt') },
  { path: '/sitemap.xml', expected: classifyPath('/sitemap.xml') },
  { path: '/this-path-does-not-exist-aud14', expected: classifyPath('/this-path-does-not-exist-aud14') },
  { path: '/marketing', expected: classifyPath('/marketing') },
]);

export function assertRouteParity(
  source: ClassifiedPath,
  artifact: ClassifiedPath,
): void {
  if (source.routeClass !== artifact.routeClass) {
    throw new Error(`ROUTE_CLASS_MISMATCH:${source.pathname}:${source.routeClass}!=${artifact.routeClass}`);
  }
  if (source.httpStatus !== artifact.httpStatus) {
    throw new Error(`ROUTE_STATUS_MISMATCH:${source.pathname}`);
  }
  if (source.dataAppView !== artifact.dataAppView) {
    throw new Error(`ROUTE_VIEW_MISMATCH:${source.pathname}`);
  }
  if (source.serveSpaShell !== artifact.serveSpaShell) {
    throw new Error(`ROUTE_SPA_MISMATCH:${source.pathname}`);
  }
}

export function evaluateArtifactRouteMatrix(
  classifyArtifactPath: (pathname: string) => ClassifiedPath,
): { readonly ok: true } {
  for (const row of AUD14_ROUTE_CONTRACT_MATRIX) {
    const artifact = classifyArtifactPath(row.path);
    assertRouteParity(row.expected, artifact);
  }
  return { ok: true };
}
