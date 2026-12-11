/**
 * AUD-14 remediation — red→green acceptance for AC-14-001..014 (Path B).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AUD14_ADR_ID,
  AUD14_SEO_PATH,
  PUBLIC_URL_ALLOWLIST,
  ROBOTS_TXT_BODY,
  SITEMAP_XML_BODY,
  assertNoPrivateUrlsInSitemap,
  classifyPath,
  HTML_DESCRIPTION_FA,
  HTML_TITLE_FA,
  POSITIONING_STATEMENT_EN,
} from './Aud14SeoPolicy.ts';
import {
  evaluateStagingFreshness,
  loadStagingFreshnessAllowlist,
} from './Aud14StagingFreshness.ts';
import {
  assertReleaseManifestProvenance,
  buildReleaseManifestProvenance,
} from './Aud14ReleaseManifestProvenance.ts';
import {
  AUD14_ROUTE_CONTRACT_MATRIX,
  evaluateArtifactRouteMatrix,
} from './Aud14RouteContracts.ts';
import { parseStudioRoute } from '../utils/studioRouter.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('AC-14-013: staging freshness fails when deployed SHA is stale', () => {
  const allowlist = loadStagingFreshnessAllowlist(ROOT);
  assert.equal(allowlist.maxCommitDivergence, 0);
  const stale = evaluateStagingFreshness({
    expectedMainSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    deployedGitSha: '6022e37e528085c55dd7ed9efac8d58330eac954',
    allowlist,
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.provesCurrentMainSeo, false);
  assert.equal(stale.reason, 'STAGING_STALE_VS_POLICY');

  const match = evaluateStagingFreshness({
    expectedMainSha: 'bf36525817b04c5f91a8a3d20ee8ddc0bfd0eb81',
    deployedGitSha: 'bf36525817b04c5f91a8a3d20ee8ddc0bfd0eb81',
    allowlist,
  });
  assert.equal(match.ok, true);
  assert.equal(match.provesCurrentMainSeo, true);

  const missing = evaluateStagingFreshness({
    expectedMainSha: 'bf36525817b04c5f91a8a3d20ee8ddc0bfd0eb81',
    deployedGitSha: null,
    allowlist,
  });
  assert.equal(missing.ok, false);

  const script = read('scripts/check-staging-freshness.mjs');
  assert.match(script, /STAGING_STALE_VS_POLICY/);
  assert.match(read('docs/ops/STAGING_FRESHNESS_POLICY.md'), /Source audited/);
});

test('AC-14-014: release manifest missing gitSha fails; complete provenance passes', () => {
  assert.throws(
    () =>
      assertReleaseManifestProvenance({
        productName: 'Avapardaz',
        builtAtIso: new Date().toISOString(),
      } as never),
    /RELEASE_MANIFEST_MISSING:gitSha|RELEASE_MANIFEST_MISSING/,
  );

  const manifest = buildReleaseManifestProvenance({
    repoRoot: ROOT,
    assets: [{ path: '/index.html', bytes: 12, sha256: 'a'.repeat(64) }],
  });
  assert.ok(manifest.gitSha.length >= 7);
  assert.match(manifest.dependencyLockDigest, /^[0-9a-f]{64}$/i);
  assert.ok(manifest.manifestDigest);
  assert.equal(manifest.seoPath, 'B');
  assert.equal(manifest.publicReleaseBlocked, true);

  const viteSrc = read('vite.config.ts');
  assert.match(viteSrc, /gitSha/);
  assert.match(viteSrc, /dependencyLockDigest/);
  assert.match(viteSrc, /manifestDigest/);
  assert.match(viteSrc, /RELEASE_MANIFEST_MISSING:gitSha/);
});

test('AC-14-012: source↔artifact route parity matrix on same classifier', () => {
  const result = evaluateArtifactRouteMatrix((p) => classifyPath(p));
  assert.equal(result.ok, true);
  for (const row of AUD14_ROUTE_CONTRACT_MATRIX) {
    if (row.path.includes('does-not-exist') || row.path === '/marketing') {
      assert.equal(row.expected.httpStatus, 404);
      assert.equal(row.expected.dataAppView, 'not-found');
    }
    if (row.path.startsWith('/lab/') || row.path.startsWith('/studio')) {
      assert.equal(row.expected.robotsDirective, 'noindex, nofollow');
      assert.equal(row.expected.serveSpaShell, true);
    }
  }
});

test('AC-14-002 Path B: ADR + empty allowlist + no sitemap public URLs', () => {
  assert.equal(AUD14_SEO_PATH, 'B');
  assert.equal(PUBLIC_URL_ALLOWLIST.length, 0);
  const adr = read('docs/AVAPARDAZ/ADR-014-APP-ONLY-NO-ORGANIC-SEO.md');
  assert.match(adr, /Path B/);
  assert.match(adr, /no organic acquisition/i);
  assert.match(adr, /ADR-014/);
  assert.equal(AUD14_ADR_ID.includes('014'), true);
  assertNoPrivateUrlsInSitemap(SITEMAP_XML_BODY);
  assert.doesNotMatch(SITEMAP_XML_BODY, /\/studio|\/lab\//);
});

test('AC-14-004/010: app/lab/project routes are noindex', () => {
  for (const p of ['/', '/projects', '/studio', '/studio/x', '/lab/shahab']) {
    const c = classifyPath(p);
    assert.equal(c.robotsDirective, 'noindex, nofollow');
    assert.equal(c.serveSpaShell, true);
  }
  const indexHtml = read('index.html');
  assert.match(indexHtml, /name="robots" content="noindex, nofollow"/);
  const worker = read('cloudflare/frontend/src/index.ts');
  assert.match(worker, /X-Robots-Tag/);
  assert.match(worker, /noindex/);
});

test('AC-14-001: robots.txt and sitemap.xml are valid discovery docs', () => {
  assert.match(ROBOTS_TXT_BODY, /User-agent:\s*\*/);
  assert.match(ROBOTS_TXT_BODY, /Disallow:\s*\//);
  assert.match(SITEMAP_XML_BODY, /<urlset/);
  assert.doesNotMatch(SITEMAP_XML_BODY, /<!doctype html>/i);

  const publicRobots = read('public/robots.txt');
  const publicSitemap = read('public/sitemap.xml');
  assert.match(publicRobots, /Disallow:\s*\//);
  assertNoPrivateUrlsInSitemap(publicSitemap);

  const worker = read('cloudflare/frontend/src/index.ts');
  assert.match(worker, /\/robots\.txt/);
  assert.match(worker, /\/sitemap\.xml/);
  assert.match(worker, /text\/plain/);
  assert.match(worker, /application\/xml/);
});

test('AC-14-008: unknown path is not-found (client + HTTP contract)', () => {
  const unknown = classifyPath('/totally-unknown-aud14');
  assert.equal(unknown.httpStatus, 404);
  assert.equal(unknown.dataAppView, 'not-found');
  assert.equal(unknown.serveSpaShell, false);

  const parsed = parseStudioRoute({ pathname: '/totally-unknown-aud14', search: '' });
  assert.equal(parsed.isNotFound, true);
  assert.equal(parsed.appView, 'not-found');

  const known = parseStudioRoute({ pathname: '/projects', search: '' });
  assert.equal(known.isNotFound, false);
  assert.equal(known.appView, 'projects');
});

test('AC-14-003/009: route metadata + positioning aligned (Path B non-indexable)', () => {
  const indexHtml = read('index.html');
  assert.match(indexHtml, new RegExp(HTML_TITLE_FA.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(indexHtml, /noindex/);
  assert.match(indexHtml, /rel="canonical"/);
  assert.match(indexHtml, /lang="fa"/);
  assert.match(indexHtml, /dir="rtl"/);
  assert.ok(indexHtml.includes('Adobe Audition') || indexHtml.includes('مسدود'));
  assert.match(indexHtml, /BLOCKED|مسدود/);

  const manifest = read('public/manifest.webmanifest');
  assert.match(manifest, /Adobe Audition/);
  assert.match(manifest, /BLOCKED/);
  assert.doesNotMatch(manifest, /پلتفرم وب‌محور و آفلاین تدوین غیرمخرب/);

  assert.match(POSITIONING_STATEMENT_EN, /Audition CEP/);
  assert.match(POSITIONING_STATEMENT_EN, /BLOCKED/);
  assert.ok(HTML_DESCRIPTION_FA.length > 40);
});

test('AC-14-005: Path B ADR documents CSR app shell as non-indexable (Fixed)', () => {
  const adr = read('docs/AVAPARDAZ/ADR-014-APP-ONLY-NO-ORGANIC-SEO.md');
  assert.match(adr, /AC-14-005/);
  assert.match(adr, /non-indexable/);
  const indexHtml = read('index.html');
  assert.match(indexHtml, /<noscript>/);
  assert.match(indexHtml, /<h1>/);
});

test('AC-14-006/007: N/A under Path B (documented)', () => {
  const adr = read('docs/AVAPARDAZ/ADR-014-APP-ONLY-NO-ORGANIC-SEO.md');
  assert.match(adr, /AC-14-006/);
  assert.match(adr, /AC-14-007/);
  assert.match(adr, /N\/A/);
  const indexHtml = read('index.html');
  assert.doesNotMatch(indexHtml, /og:image/);
  assert.doesNotMatch(indexHtml, /application\/ld\+json/);
});

test('AC-14-011: SEO crawler E2E suite exists and is package-gated', () => {
  const e2e = read('e2e/seo-crawler-contracts.pw.ts');
  assert.match(e2e, /robots\.txt/);
  assert.match(e2e, /sitemap\.xml/);
  assert.match(e2e, /noindex/);
  assert.match(e2e, /404/);
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  assert.ok(pkg.scripts['test:seo']);
  assert.match(pkg.scripts['test:seo'], /Aud14Remediation|seo-crawler|check-staging-freshness/);
});

test('AUD-14 regression grep gates', () => {
  const worker = read('cloudflare/frontend/src/index.ts');
  assert.match(worker, /ROBOTS_TXT|Disallow: \//);
  assert.doesNotMatch(worker, /not_found_handling = "single-page-application"/);

  const wrangler = read('cloudflare/frontend/wrangler.toml');
  assert.match(wrangler, /run_worker_first\s*=\s*true/);
  assert.match(wrangler, /not_found_handling\s*=\s*"none"/);

  const stagingWrangler = read('cloudflare/frontend/wrangler.staging.toml');
  assert.match(stagingWrangler, /run_worker_first\s*=\s*true/);

  const sitemap = read('public/sitemap.xml');
  assert.doesNotMatch(sitemap, /\/studio|\/lab\/|\/projects/);
});
