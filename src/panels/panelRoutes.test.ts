import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePanelRoute, accountPath, adminPath } from './panelRoutes';

test('parsePanelRoute covers account and admin namespaces', () => {
  assert.equal(parsePanelRoute({ pathname: '/account' }).accountPage, 'overview');
  assert.equal(parsePanelRoute({ pathname: '/account/usage' }).accountPage, 'usage');
  assert.equal(parsePanelRoute({ pathname: '/admin' }).adminPage, 'overview');
  assert.equal(parsePanelRoute({ pathname: '/admin/users/usr_1' }).adminPage, 'user-detail');
  assert.equal(parsePanelRoute({ pathname: '/admin/users/usr_1' }).resourceId, 'usr_1');
  assert.equal(parsePanelRoute({ pathname: '/projects' }).isPanel, false);
});

test('accountPath and adminPath helpers stay stable', () => {
  assert.equal(accountPath('overview'), '/account');
  assert.equal(accountPath('devices'), '/account/devices');
  assert.equal(adminPath('overview'), '/admin');
  assert.equal(adminPath('user-detail', 'usr_x'), '/admin/users/usr_x');
});
