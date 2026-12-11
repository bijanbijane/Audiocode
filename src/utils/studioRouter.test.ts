import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStudioRouteUrl, parseStudioRoute } from './studioRouter';
import { shouldShowStudioWorkbenchChrome } from '../studio/layoutUtils';

test('parseStudioRoute resolves Hub root and /projects paths cleanly', () => {
  assert.deepEqual(parseStudioRoute({ pathname: '/', search: '' }), {
    appView: 'projects',
    projectId: null,
    activeTab: 'studio',
    isLabMode: false,
    isNotFound: false,
  });

  assert.deepEqual(parseStudioRoute({ pathname: '/projects/', search: '' }), {
    appView: 'projects',
    projectId: null,
    activeTab: 'studio',
    isLabMode: false,
    isNotFound: false,
  });
});

test('parseStudioRoute decodes /studio/:projectId routes and ignores lab tabs when lab mode is off', () => {
  assert.deepEqual(
    parseStudioRoute({ pathname: '/studio/ep%2042', search: '?tab=research' }),
    {
      appView: 'studio',
      projectId: 'ep 42',
      activeTab: 'studio',
      isLabMode: false,
      isNotFound: false,
    },
  );

  assert.deepEqual(
    parseStudioRoute({ pathname: '/studio/demo', search: '?mode=lab&tab=portal' }),
    {
      appView: 'studio',
      projectId: 'demo',
      activeTab: 'portal',
      isLabMode: true,
      isNotFound: false,
    },
  );
});

test('parseStudioRoute resolves all promoted /lab/* R&D routes', () => {
  const labPaths = [
    ['/lab/shahab', 'shahab'],
    ['/lab/graph', 'graph'],
    ['/lab/storage', 'storage'],
    ['/lab/research', 'research'],
    ['/lab/security', 'security'],
    ['/lab/portal', 'portal'],
  ] as const;

  for (const [pathname, expectedTab] of labPaths) {
    const parsed = parseStudioRoute({ pathname, search: '?project=p1' });
    assert.equal(parsed.appView, 'studio');
    assert.equal(parsed.activeTab, expectedTab);
    assert.equal(parsed.isLabMode, true);
    assert.equal(parsed.projectId, 'p1');
    assert.equal(parsed.isNotFound, false);
  }
});

test('parseStudioRoute returns not-found for unknown paths (AC-14-008)', () => {
  const parsed = parseStudioRoute({ pathname: '/marketing', search: '' });
  assert.equal(parsed.appView, 'not-found');
  assert.equal(parsed.isNotFound, true);

  const unknownLab = parseStudioRoute({ pathname: '/lab/unknown-tab', search: '' });
  assert.equal(unknownLab.appView, 'not-found');
  assert.equal(unknownLab.isNotFound, true);
});

test('parseStudioRoute resolves /account and /admin panel shells', () => {
  const account = parseStudioRoute({ pathname: '/account/devices', search: '' });
  assert.equal(account.appView, 'account');
  assert.equal(account.isNotFound, false);

  const admin = parseStudioRoute({ pathname: '/admin/users', search: '' });
  assert.equal(admin.appView, 'admin');
  assert.equal(admin.isNotFound, false);
});

test('parseStudioRoute resolves /admin/analytics', () => {
  const parsed = parseStudioRoute({ pathname: '/admin/analytics', search: '' });
  assert.equal(parsed.appView, 'admin-analytics');
  assert.equal(parsed.isNotFound, false);
  assert.equal(
    buildStudioRouteUrl({ appView: 'admin-analytics' }, 'http://localhost:3000/projects'),
    '/admin/analytics',
  );
});

test('buildStudioRouteUrl produces clean canonical URLs for projects, studio, and all lab views', () => {
  assert.equal(
    buildStudioRouteUrl({ appView: 'projects' }, 'http://localhost:3000/studio/abc?view=studio'),
    '/projects',
  );

  assert.equal(
    buildStudioRouteUrl(
      { appView: 'studio', projectId: 'my proj', activeTab: 'studio' },
      'http://localhost:3000/projects',
    ),
    '/studio/my%20proj',
  );

  for (const tab of ['shahab', 'graph', 'storage', 'research', 'security', 'portal'] as const) {
    assert.equal(
      buildStudioRouteUrl(
        { appView: 'studio', activeTab: tab, preserveLabMode: true, projectId: 'p1' },
        'http://localhost:3000/projects',
      ),
      `/lab/${tab}?mode=lab&project=p1`,
    );
  }
});

test('AC-05-012: unknown path is notFound (not silent Hub)', () => {
  const parsed = parseStudioRoute({ pathname: '/this-route-does-not-exist', search: '' });
  assert.equal(parsed.isNotFound, true);
  assert.equal(parseStudioRoute({ pathname: '/', search: '' }).isNotFound, false);
  assert.equal(parseStudioRoute({ pathname: '/projects', search: '' }).isNotFound, false);
  assert.equal(parseStudioRoute({ pathname: '/studio/p1', search: '' }).isNotFound, false);
});

test('shouldShowStudioWorkbenchChrome returns true only for studio or non-lab mode', () => {
  assert.equal(shouldShowStudioWorkbenchChrome(false, 'studio'), true);
  assert.equal(shouldShowStudioWorkbenchChrome(true, 'studio'), true);
  for (const labTab of ['shahab', 'graph', 'storage', 'research', 'security', 'portal'] as const) {
    assert.equal(shouldShowStudioWorkbenchChrome(true, labTab), false);
  }
});
