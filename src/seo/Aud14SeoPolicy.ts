/**
 * AUD-14 — Path B app-only SEO policy (no organic acquisition site).
 * Brand for product copy: آواپرداز (Avapardaz). Repo name AudioCode is not the public brand.
 */

export const AUD14_SEO_PATH = 'B' as const;
export const AUD14_ADR_ID = 'ADR-014-APP-ONLY-NO-ORGANIC-SEO';

export const PUBLIC_URL_ALLOWLIST: readonly string[] = Object.freeze([]);

export const APP_NOINDEX_ROUTE_PREFIXES = Object.freeze([
  '/',
  '/projects',
  '/studio',
  '/lab',
] as const);

export type SeoRouteClass =
  | 'discovery-robots'
  | 'discovery-sitemap'
  | 'static-asset'
  | 'api'
  | 'known-app'
  | 'unknown';

export interface ClassifiedPath {
  readonly pathname: string;
  readonly routeClass: SeoRouteClass;
  readonly httpStatus: number;
  readonly robotsDirective: 'noindex, nofollow' | 'none';
  readonly serveSpaShell: boolean;
  readonly dataAppView: 'projects' | 'studio' | 'not-found' | 'none';
}

const STATIC_EXT = /\.(?:js|mjs|css|map|wasm|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|json|webmanifest|gz)$/i;

export function normalizeSeoPath(pathname: string): string {
  const trimmed = pathname.trim() || '/';
  if (trimmed === '/') return '/';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

export function isKnownAppPath(pathname: string): boolean {
  const path = normalizeSeoPath(pathname);
  if (path === '/' || path === '/projects' || path === '/studio' || path === '/index.html') {
    return true;
  }
  if (path.startsWith('/studio/')) return true;
  if (path.startsWith('/lab/')) {
    const allowed = new Set([
      '/lab/shahab',
      '/lab/hamta-benchmark',
      '/lab/graph',
      '/lab/storage',
      '/lab/research',
      '/lab/security',
      '/lab/portal',
    ]);
    return allowed.has(path);
  }
  return false;
}

export function classifyPath(pathname: string): ClassifiedPath {
  const path = normalizeSeoPath(pathname);
  if (path === '/robots.txt') {
    return {
      pathname: path,
      routeClass: 'discovery-robots',
      httpStatus: 200,
      robotsDirective: 'none',
      serveSpaShell: false,
      dataAppView: 'none',
    };
  }
  if (path === '/sitemap.xml') {
    return {
      pathname: path,
      routeClass: 'discovery-sitemap',
      httpStatus: 200,
      robotsDirective: 'none',
      serveSpaShell: false,
      dataAppView: 'none',
    };
  }
  if (path === '/api' || path.startsWith('/api/') || path === '/platform-api' || path.startsWith('/platform-api/') || path === '/v1' || path.startsWith('/v1/')) {
    return {
      pathname: path,
      routeClass: 'api',
      httpStatus: 200,
      robotsDirective: 'none',
      serveSpaShell: false,
      dataAppView: 'none',
    };
  }
  if (STATIC_EXT.test(path) || path.startsWith('/assets/') || path.startsWith('/ort/')) {
    return {
      pathname: path,
      routeClass: 'static-asset',
      httpStatus: 200,
      robotsDirective: 'none',
      serveSpaShell: false,
      dataAppView: 'none',
    };
  }
  if (isKnownAppPath(path)) {
    const dataAppView =
      path === '/' || path === '/projects' || path === '/index.html'
        ? 'projects'
        : path.startsWith('/lab/') || path.startsWith('/studio')
          ? 'studio'
          : 'projects';
    return {
      pathname: path,
      routeClass: 'known-app',
      httpStatus: 200,
      robotsDirective: 'noindex, nofollow',
      serveSpaShell: true,
      dataAppView,
    };
  }
  return {
    pathname: path,
    routeClass: 'unknown',
    httpStatus: 404,
    robotsDirective: 'noindex, nofollow',
    serveSpaShell: false,
    dataAppView: 'not-found',
  };
}

export const ROBOTS_TXT_BODY = `User-agent: *
Disallow: /

# ADR-014 Path B — app-only Web surface; no organic acquisition site.
# Brand: آواپرداز (Avapardaz). Public commercial release: BLOCKED.
`;

export const SITEMAP_XML_BODY = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <!-- ADR-014 Path B: intentional empty sitemap — zero public URLs. -->
</urlset>
`;

export const POSITIONING_STATEMENT_FA =
  'آواپرداز — اولویت محصول: افزونه Adobe Audition (CEP)؛ رابط وب ثانویه و محلی؛ انتشار عمومی تجاری مسدود (BLOCKED).';

export const POSITIONING_STATEMENT_EN =
  'Avapardaz — primary product target: Adobe Audition CEP; Web UI is secondary/local-first; public commercial release is BLOCKED.';

export const HTML_TITLE_FA = 'آواپرداز — فضای کاری محلی (غیرقابل نمایه‌سازی)';
export const HTML_DESCRIPTION_FA =
  'فضای کاری محلی آواپرداز برای پروژه، Studio و Lab. هدف اصلی محصول افزونه Adobe Audition است؛ رابط وب ثانویه است و انتشار عمومی تجاری مسدود می‌باشد. این سطح برای جذب ارگانیک جستجو منتشر نشده است.';

export function assertNoPrivateUrlsInSitemap(sitemapXml: string): void {
  const forbidden = ['/studio', '/lab/', '/projects', '/api/'];
  for (const f of forbidden) {
    if (sitemapXml.includes(`<loc>`) && sitemapXml.toLowerCase().includes(f)) {
      throw new Error(`SITEMAP_PRIVATE_URL:${f}`);
    }
  }
  if (/<url>\s*<loc>/i.test(sitemapXml)) {
    throw new Error('SITEMAP_MUST_BE_EMPTY_UNDER_PATH_B');
  }
}

export function buildNotFoundHtml(pathname: string): string {
  const safe = pathname.replace(/[<>&"]/g, '');
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="robots" content="noindex, nofollow" />
  <title>یافت نشد — آواپرداز</title>
</head>
<body>
  <main>
    <h1>صفحه یافت نشد</h1>
    <p>مسیر <code>${safe}</code> در این فضای کاری تعریف نشده است.</p>
    <p>${POSITIONING_STATEMENT_FA}</p>
  </main>
</body>
</html>`;
}
