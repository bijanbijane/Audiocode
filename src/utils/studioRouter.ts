import { isLabModeEnabled } from './labMode';
import { parsePanelRoute } from '../panels/panelRoutes';

export type StudioAppView = 'projects' | 'studio' | 'account' | 'admin' | 'admin-analytics' | 'not-found';
export type StudioWorkspaceTab =
  | 'studio'
  | 'graph'
  | 'storage'
  | 'shahab'
  | 'hamta-benchmark'
  | 'research'
  | 'security'
  | 'portal';

export interface ParsedStudioRoute {
  appView: StudioAppView;
  projectId: string | null;
  activeTab: StudioWorkspaceTab;
  isLabMode: boolean;
  isNotFound: boolean;
}

const LAB_ROUTE_TABS: Record<string, StudioWorkspaceTab> = {
  '/lab/shahab': 'shahab',
  '/lab/hamta-benchmark': 'hamta-benchmark',
  '/lab/graph': 'graph',
  '/lab/storage': 'storage',
  '/lab/research': 'research',
  '/lab/security': 'security',
  '/lab/portal': 'portal',
};

const VALID_LAB_TABS = new Set<string>([
  'shahab',
  'hamta-benchmark',
  'graph',
  'storage',
  'research',
  'security',
  'portal',
]);

function isValidLabTab(value: string | undefined): value is Exclude<StudioWorkspaceTab, 'studio'> {
  return Boolean(value && VALID_LAB_TABS.has(value));
}

function normalizePath(pathname: string): string {
  const trimmed = pathname.trim();
  if (!trimmed || trimmed === '/') return '/';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

export function parseStudioRoute(locationLike?: {
  pathname?: string;
  search?: string;
}): ParsedStudioRoute {
  const rawPath =
    locationLike?.pathname ??
    (typeof window !== 'undefined' ? window.location.pathname : '/');
  const rawSearch =
    locationLike?.search ??
    (typeof window !== 'undefined' ? window.location.search : '');

  const path = normalizePath(rawPath);
  const params = new URLSearchParams(
    rawSearch.startsWith('?') ? rawSearch.slice(1) : rawSearch,
  );
  const queryLab = isLabModeEnabled(rawSearch);
  const queryProject = params.get('project')?.trim() || null;
  const queryView = params.get('view')?.trim().toLowerCase();
  const queryTab = params.get('tab')?.trim().toLowerCase();

  // Admin analytics must win over the generic /admin panel shell.
  if (path === '/admin/analytics') {
    return {
      appView: 'admin-analytics',
      projectId: null,
      activeTab: 'studio',
      isLabMode: false,
      isNotFound: false,
    };
  }

  const panel = parsePanelRoute({ pathname: path });
  if (panel.isPanel && panel.appView) {
    return {
      appView: panel.appView,
      projectId: null,
      activeTab: 'studio',
      isLabMode: false,
      isNotFound: false,
    };
  }

  // Lab sub-routes: /lab/shahab | /lab/graph | /lab/storage | /lab/research | /lab/security | /lab/portal
  if (path in LAB_ROUTE_TABS) {
    return {
      appView: 'studio',
      projectId: queryProject,
      activeTab: LAB_ROUTE_TABS[path],
      isLabMode: true,
      isNotFound: false,
    };
  }

  // Unknown /lab/* must not silently map to Projects (AC-14-008).
  if (path.startsWith('/lab/')) {
    return {
      appView: 'not-found',
      projectId: null,
      activeTab: 'studio',
      isLabMode: false,
      isNotFound: true,
    };
  }

  // Clean project studio path: /studio or /studio/:projectId
  if (path === '/studio' || path.startsWith('/studio/')) {
    let pathId: string | null = null;
    if (path.length > '/studio/'.length) {
      try {
        pathId = decodeURIComponent(path.slice('/studio/'.length));
      } catch {
        pathId = null;
      }
    }
    const validPathId = pathId && pathId.trim().length > 0 ? pathId.trim() : null;
    const resolvedTab: StudioWorkspaceTab =
      queryLab && isValidLabTab(queryTab) ? queryTab : 'studio';

    return {
      appView: 'studio',
      projectId: validPathId ?? queryProject,
      activeTab: resolvedTab,
      isLabMode: queryLab,
      isNotFound: false,
    };
  }

  // Clean projects hub path: /projects or /
  if (path === '/projects' || path === '/') {
    return {
      appView: 'projects',
      projectId: null,
      activeTab: 'studio',
      isLabMode: queryLab,
      isNotFound: false,
    };
  }

  // Backward-compatible root with ?mode=lab&view=<lab-tab> or ?view=studio or ?project=<id>
  if (queryLab && isValidLabTab(queryView)) {
    return {
      appView: 'studio',
      projectId: queryProject,
      activeTab: queryView,
      isLabMode: true,
      isNotFound: false,
    };
  }

  if (queryView === 'studio' || queryProject) {
    const resolvedTab: StudioWorkspaceTab =
      queryLab && isValidLabTab(queryTab) ? queryTab : 'studio';
    return {
      appView: 'studio',
      projectId: queryProject,
      activeTab: resolvedTab,
      isLabMode: queryLab,
      isNotFound: false,
    };
  }

  // AC-14-008 — unknown paths are intentional not-found (not Projects hub).
  return {
    appView: 'not-found',
    projectId: null,
    activeTab: 'studio',
    isLabMode: false,
    isNotFound: true,
  };
}

export function buildStudioRouteUrl(
  target: {
    appView: StudioAppView;
    projectId?: string | null;
    activeTab?: StudioWorkspaceTab;
    preserveLabMode?: boolean;
  },
  currentHref?: string,
): string {
  const baseHref =
    currentHref ??
    (typeof window !== 'undefined' ? window.location.href : 'http://localhost:3000/');
  const url = new URL(baseHref);
  const currentlyLab = isLabModeEnabled(url.search) || Boolean(target.preserveLabMode);

  // Clean legacy view/project/tab query params so path owns the route cleanly
  url.searchParams.delete('view');
  url.searchParams.delete('project');
  url.searchParams.delete('tab');

  if (currentlyLab) {
    if (!url.searchParams.has('lab') && !url.searchParams.has('mode')) {
      url.searchParams.set('mode', 'lab');
    }
  }

  if (target.appView === 'not-found') {
    url.pathname = '/not-found';
  } else if (target.appView === 'account') {
    url.pathname = '/account';
  } else if (target.appView === 'admin-analytics') {
    url.pathname = '/admin/analytics';
  } else if (target.appView === 'admin') {
    url.pathname = '/admin';
  } else if (target.appView === 'projects') {
    url.pathname = '/projects';
  } else if (
    currentlyLab &&
    target.activeTab &&
    target.activeTab !== 'studio'
  ) {
    url.pathname = `/lab/${target.activeTab}`;
    if (target.projectId) {
      url.searchParams.set('project', target.projectId);
    }
  } else {
    url.pathname = target.projectId
      ? `/studio/${encodeURIComponent(target.projectId)}`
      : '/studio';
  }

  return `${url.pathname}${url.search}`;
}
