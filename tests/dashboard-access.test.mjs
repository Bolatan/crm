import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveDashboardAccess, requiresControlledWorkspace } from '../lib/dashboard-access.mjs';

const response = (data, status = 200) => new Response(JSON.stringify(data), { status });
const access = (data, status) => resolveDashboardAccess(async () => response(data, status));

test('checks session without using cached data and retains legacy dashboard for verified legacy sessions', async () => {
  assert.equal(await resolveDashboardAccess(async (url, options) => {
    assert.equal(url, '/backend/v1/auth/me');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'no-store');
    return response({ user: { id: 'user' }, oikMode: false });
  }), 'legacy');
});
test('controlled session routes to OiK; unauthorized session routes to login', async () => {
  assert.equal(await access({ user: { id: 'user' }, oikMode: true }), 'oik');
  assert.equal(await access({ error: 'MFA sign-in required' }, 401), 'login');
});
test('unverified or unavailable session fails closed', async () => {
  for (const data of [{}, {user: {}}, {user: {}, oikMode: 'false'}, {oikMode: false}, {user: [], oikMode: false}]) {
    assert.equal(await access(data), 'error');
  }
  assert.equal(await access({}, 403), 'error');
  assert.equal(await access({}, 500), 'error');
  assert.equal(await resolveDashboardAccess(async () => { throw Error('offline'); }), 'error');
  assert.equal(await resolveDashboardAccess(async () => new Response('not JSON')), 'error');
});
test('only explicit workspace cutover redirects from forbidden responses; body stays readable', async () => {
  const cutover = response({ code: 'OIK_WORKSPACE_REQUIRED' }, 403);
  assert.equal(await requiresControlledWorkspace(cutover), true);
  assert.deepEqual(await cutover.json(), { code: 'OIK_WORKSPACE_REQUIRED' });
  assert.equal(await requiresControlledWorkspace(response({ error: 'You do not have permission to do that' }, 403)), false);
  assert.equal(await requiresControlledWorkspace(response({ code: 'OIK_WORKSPACE_REQUIRED' })), false);
  assert.equal(await requiresControlledWorkspace(new Response('forbidden', {status: 403})), false);
});
