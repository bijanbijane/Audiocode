import type { WorkspaceTab } from '../components/HeaderNav';
import { isLabModeEnabled } from './labMode';

export interface ParsedStudioRoute {
  appView: 'projects' | 'studio';
  projectId: string | null;
  activeTab: WorkspaceTab;
  isLabMode: boolean;
}

export function parseStudioRoute(
  search = typeof window !== 'undefined' ? window.location.search : '',
  pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
): ParsedStudioRoute {
  const lab = isLabModeEnabled(search, pathname);
  const params = new URLSearchParams(search);
  const projectId = params.get('project');
  const rawTab = params.get('tab') as WorkspaceTab | null;
  const allowedTabs: WorkspaceTab[] = ['studio', 'graph', 'storage', 'shahab'];
  const activeTab: WorkspaceTab =
    lab && rawTab && allowedTabs.includes(rawTab) ? rawTab : 'studio';
  const viewParam = params.get('view');
  const appView: 'projects' | 'studio' =
    viewParam === 'projects'
      ? 'projects'
      : viewParam === 'studio' || Boolean(projectId)
        ? 'studio'
        : 'studio';

  return {
    appView,
    projectId,
    activeTab,
    isLabMode: lab,
  };
}

export function buildStudioRouteUrl(route: {
  appView: 'projects' | 'studio';
  projectId?: string | null;
  activeTab?: WorkspaceTab;
  isLabMode?: boolean;
  preserveLabMode?: boolean;
}): string {
  const params = new URLSearchParams();
  if (route.appView === 'projects') {
    params.set('view', 'projects');
  } else if (route.projectId) {
    params.set('project', route.projectId);
  }
  const labActive = route.isLabMode ?? route.preserveLabMode;
  if (labActive) {
    params.set('lab', '1');
    if (route.activeTab && route.activeTab !== 'studio') {
      params.set('tab', route.activeTab);
    }
  }
  const qs = params.toString();
  return qs ? `/?${qs}` : '/';
}
