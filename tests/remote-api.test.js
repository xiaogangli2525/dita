'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const { fixture, url } = require('./remote-fixture'), { createApiHandler } = require('../lib/api-router'), { createWorkspaceLock } = require('../lib/workspace-lock');
test('remote routes enforce origin/identity and rotate workspace identity after actual updates', async t => {
  const f = await fixture(t); let token = 'initial', handler;
  const workspace = { get root() { return f.root; }, get token() { return token; }, rotateToken() { token = 'updated'; }, snapshot: async () => ({ root: f.root, workspaceToken: token }) };
  const lock = createWorkspaceLock(), server = http.createServer((req, res) => lock(req.method !== 'GET', () => { const parsed = new URL(req.url, 'http://localhost'); return handler(req, res, parsed.pathname, parsed.searchParams); }).catch(error => { res.writeHead(error.status || 500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: error.message })); }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port, base = 'http://127.0.0.1:' + port;
  handler = createApiHandler({ workspace, git: f.base, remoteRepositories: f.remote, documents: {}, maps: {}, port });
  const request = (route, body, extra = {}) => fetch(base + route, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-workspace-token': token, ...extra }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal((await request('/api/remotes/branches', { url }, { 'x-workspace-token': '' })).status, 409); assert.equal((await request('/api/remotes/clone', { url, name: 'blocked' }, { origin: 'https://bad.invalid' })).status, 403);
  assert.equal((await request('/api/remotes/clone', { url: 'file:///outside', name: 'blocked' })).status, 400);
  const cloned = await request('/api/remotes/clone', { url, name: 'manual' }); assert.equal(cloned.status, 201); f.select((await cloned.json()).path); await f.advance();
  const checked = await (await request('/api/remote/check', {})).json(); assert.equal(checked.behind, 1); assert.equal(token, 'initial');
  const updated = await (await request('/api/remote/update', checked)).json(); assert.equal(updated.workspace.workspaceToken, 'updated');
  assert.equal((await request('/api/remote/check', {}, { 'x-workspace-token': 'initial' })).status, 409);
  const latest = await (await request('/api/remote/check', {})).json(); assert.equal((await (await request('/api/remote/update', latest)).json()).updated, false);
});

test('pending remote listing and update checks let local requests finish and reject stale results', async t => {
  for (const route of ['/api/remotes/branches', '/api/remote/check']) await t.test(route, async t => {
    const { workspaceAccess } = require('../lib/api-operations');
    const { createWorkspaceLock } = require('../lib/workspace-lock');
    const lock = createWorkspaceLock();
    let started, finish, token = 'first';
    const ready = new Promise(resolve => { started = resolve; });
    const listing = new Promise(resolve => { finish = resolve; });
    const workspace = { root: '/sample', get token() { return token; } };
    const delayed = async () => { started(); await listing; return { branches: ['main'], defaultBranch: 'main' }; };
    const remote = { listBranches: delayed, check: delayed };
    let handle;
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost'), access = workspaceAccess(req.method, url.pathname);
      const run = () => handle(req, res, url.pathname, url.searchParams);
      (access === 'none' ? run() : lock(access === 'write', run)).catch(error => {
        res.writeHead(error.status || 500); res.end(error.message);
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { finish(); server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
    const port = server.address().port, base = 'http://127.0.0.1:' + port;
    handle = createApiHandler({ workspace, port, git: {}, maps: {}, remoteRepositories: remote, documents: {
      checkedResolve: async () => __filename, isDitaLike: () => true, readXmlFile: async () => '<topic/>'
    } });
    const headers = { 'x-workspace-token': token };
    const pending = fetch(base + route, { method: 'POST', headers, body: JSON.stringify({url}) });
    await ready;
    try {
      const response = await fetch(base + '/api/file?path=topic.dita', { headers, signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 200); assert.equal(await response.text(), '<topic/>');
      token = 'second';
    } finally { finish(); }
    const stale = await pending;
    assert.equal(stale.status, 409); assert.equal(stale.headers.get('x-workspace-stale'), '1');
    for (const path of ['/api/remote/update', '/api/remotes/clone', '/api/remote/push']) {
      assert.equal(workspaceAccess('POST', path), 'write');
    }
  });
});

for (const endpoint of ['/api/remote/check', '/api/remotes/branches']) test('closing ' + endpoint + ' aborts the Git query', async t => {
  let handler, finish;
  const started = new Promise(resolve => { finish = resolve; });
  let cancelled;
  const done = new Promise(resolve => { cancelled = resolve; });
  const workspace = { root: '/sample', token: 'token' };
  const query = async (expected, { signal }) => {
    assert.equal(expected, endpoint.endsWith('check') ? undefined : 'https://example.com/docs.git');
    finish();
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    cancelled(signal.aborted);
    throw Object.assign(Error('cancelled'), { name: 'AbortError' });
  };
  const remote = { check: query, listBranches: query };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    handler(req, res, u.pathname, u.searchParams).catch(error => { if (!res.destroyed) res.end(error.message); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const port = server.address().port;
  handler = createApiHandler({ workspace, port, git: {}, maps: {}, documents: {}, remoteRepositories: remote });
  const controller = new AbortController();
  const pending = fetch('http://127.0.0.1:' + port + endpoint, { method: 'POST', headers: { 'x-workspace-token': 'token' }, body: JSON.stringify({ url: 'https://example.com/docs.git' }), signal: controller.signal });
  await started;
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(await Promise.race([done, new Promise(resolve => setTimeout(() => resolve(false), 2000))]), true);
});
