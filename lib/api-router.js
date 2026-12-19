// @ts-check
'use strict';
const { createKnowledgeHandler } = require('./knowledge-routes');
const { saveExisting, remoteBranches } = require('./api-operations');
const referencePaths = require('../public/reference-paths');
const fs = require('fs/promises');
const path = require('path');
const { sendJson, sendText, readJson } = require('./http-utils');
const { handleWorkspaceTools } = require('./workspace-tools');
const { handlePdfExport } = require('./pdf-export');
const { createAiSettings } = require('./ai-settings');
const { createAiHandler } = require('./ai-routes');
const { createTemplateHandler } = require('./template-routes');
const { isDocument, MAX_FILES, MAX_BYTES } = require('./document-batch');
/** @param {string} message */
const gitError = (message, status = 400) => Object.assign(new Error(message), { status });
const PROFILING_ATTRS = ['platform', 'audience', 'product', 'otherprops', 'rev'];

/** @param {import('node:http').IncomingMessage} req @param {number} [limit] @returns {Promise<Record<string,unknown>>} */
async function requestObject(req, limit) {
  const body = await readJson(req, limit);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw gitError('请求内容必须为对象');
  return /** @type {Record<string,unknown>} */ (body);
}

/** @param {unknown} value @param {string} name */
function stringField(value, name) {
  if (typeof value !== 'string') throw gitError(name + ' 必须是字符串');
  return value;
}
/** @param {unknown} value @param {string} name */
function optionalString(value, name) {
  return value == null ? undefined : stringField(value, name);
}

/** @param {Record<string,unknown>} body @returns {import('../public/data-contracts').RemoteGitTarget} */
function remoteTarget(body) {
  return {
    cwd: stringField(body.cwd, 'cwd'), url: stringField(body.url, 'url'),
    branch: stringField(body.branch, 'branch'), upstreamBranch: stringField(body.upstreamBranch, 'upstreamBranch'),
    head: stringField(body.head, 'head'), remoteHead: stringField(body.remoteHead, 'remoteHead')
  };
}

/** @param {URL} address */
function authorities(address) {
  // Clients may omit an explicit port at the scheme's default.
  return address.port ? [address.host] : [address.host, address.host + (address.protocol === 'https:' ? ':443' : ':80')];
}

/** @param {number} port @param {string} [bindHost] @param {string} [publicOrigin] */
function trustedAddresses(port, bindHost, publicOrigin) {
  const urls = ['127.0.0.1', 'localhost', '[::1]'].map(host => new URL(`http://${host}:${port}`));
  if (bindHost) {
    const host = bindHost.includes(':') ? `[${bindHost}]` : bindHost;
    const address = new URL(`http://${host}:${port}`);
    if (!['0.0.0.0', '[::]'].includes(address.hostname)) urls.push(address);
  }
  if (publicOrigin) {
    const address = new URL(publicOrigin);
    if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password ||
        address.pathname !== '/' || address.search || address.hash) throw new Error('PUBLIC_ORIGIN must be an HTTP or HTTPS origin');
    urls.push(address);
  }
  const hosts = new Set(), origins = new Set();
  for (const address of urls) {
    origins.add(address.origin);
    for (const host of authorities(address)) hosts.add(host);
  }
  return { hosts, origins };
}

// One identity/origin guard precedes every business route. The supplied
// workspace exposes live getters so all services observe the same root/token.
/**
 * @typedef {import('node:http').IncomingMessage} Request
 * @typedef {import('node:http').ServerResponse} Response
 * @typedef {ReturnType<typeof import('./xml-tree').parseXml>['root']} XmlRoot
 * @typedef {{type:'file',path:string}|{type:'directory',path:string,children:InventoryNode[]}} InventoryNode
 * @param {{
 *   workspace:{readonly root:string,readonly token:string,repositoriesRoot:string,snapshot():Promise<unknown>,
 *     selectRepository(name:string):Promise<unknown>,rotateToken():void},
 *   git:ReturnType<typeof import('./git-service').createGitService>,
 *   remoteRepositories?:ReturnType<typeof import('./remote-repositories').createRemoteRepositories>,
 *   documentBatch?:ReturnType<typeof import('./document-batch').createDocumentBatch>,
 *   documents:Pick<typeof import('./document-files'),'readXmlFile'|'writeXmlFile'> & {
 *     checkedResolve(path:string,options?:{create?:boolean}):Promise<string>,walkFileTree():Promise<InventoryNode[]>,
 *     relativePath(path:string):string,isDitaLike(path:string):boolean},
 *   maps:Pick<typeof import('./xml-tree'),'parseXml'|'textOf'|'childElement'> & {
 *     mapNodeToTree:ReturnType<typeof import('./map-reader').createMapReader>['children'],
 *     applyMapOperation(content:string,path:string,request:Parameters<typeof import('./map-operations').editMap>[1]):Promise<unknown>},
 *   port:number,publicOrigin?:string,bindHost?:string,gitWrites?:boolean,demoMode?:boolean
 * }} services
 * @returns {(req:Request,res:Response,pathname:string,searchParams:URLSearchParams)=>Promise<void>}
 */
function createApiHandler({ workspace, git, remoteRepositories, documents, documentBatch, maps, port, publicOrigin, bindHost, gitWrites = false, demoMode = false }) {
  const handleKnowledge = createKnowledgeHandler({ workspace, git, demoMode });
  const handleAi = createAiHandler({ workspace, provider: createAiSettings({ demoMode }) });
  const handleTemplates = createTemplateHandler({ demoMode });
  const { checkedResolve, walkFileTree, readXmlFile, writeXmlFile, relativePath, isDitaLike } = documents;
  const { parseXml, childElement, textOf, mapNodeToTree, applyMapOperation } = maps;
  /** @param {XmlRoot} root @param {string} mapPath */
  function describeMap(root, mapPath) {
    return { path: mapPath, name: path.basename(mapPath), title: textOf(childElement(childElement(root, 'booktitle'), 'mainbooktitle')).trim() || textOf(childElement(root, 'title')).trim() || path.basename(mapPath), children: mapNodeToTree(root, mapPath) };
  }
  const { runGit, listRepositories, listBranches, gitWorktreeStatus, gitInfo } = git;
  const commits = require('./git-commit').createCommitService({ getRoot: () => workspace.root, runGit, checkedResolve, readXmlFile });
  const { hosts, origins } = trustedAddresses(port, bindHost, publicOrigin);
  return async function handleApi(req, res, pathname, searchParams) {
    // Same-origin GETs omit Origin. Validate Host before bootstrap responses so
    // a DNS-rebound page cannot obtain the workspace token or read documents.
    const host = String(req.headers.host || '').toLowerCase();
    if (!demoMode && !hosts.has(host)) throw gitError('Forbidden host', 403);
    const suppliedToken = req.headers['x-workspace-token'];
    const bootstrap = pathname === '/api/repos' || pathname === '/api/workspace' || pathname === '/api/asset';
    const assertCurrent = () => {
      if ((suppliedToken && suppliedToken !== workspace.token) || (!suppliedToken && !bootstrap)) {
        res.setHeader('x-workspace-stale', '1');
        throw gitError('Workspace changed. Reload before continuing.', 409);
      }
    };
    assertCurrent();
    const origin = req.headers.origin;
    let allowedOrigin = origins.has(origin);
    // The demo contains only disposable sample documents and supports a preview proxy.
    if (demoMode && origin && !allowedOrigin) {
      try {
        const address = new URL(origin);
        allowedOrigin = ['http:', 'https:'].includes(address.protocol) && address.origin === origin && authorities(address).includes(host);
      } catch { /* Invalid origins stay outside the allowlist and are rejected below. */ }
    }
    // Same-origin browser requests (especially GET) often omit the Origin header.
    // Reject only when Origin IS present but does not match (cross-origin CSRF).
    if (origin && !allowedOrigin) {
      sendJson(res, 403, { error: 'Forbidden origin' });
      return;
    }
    if (await handleKnowledge(req, res, pathname)) return;
    if (await handleAi(req, res, pathname)) return;
    if (await handleTemplates(req, res, pathname)) return;
    if (pathname === '/api/git/commit' && ['GET', 'POST'].includes(req.method || '')) {
      if (!gitWrites) throw gitError('Git 提交需要本地工作台', 403);
      if (req.method === 'GET') sendJson(res, 200, await commits.plan());
      else {
        const body = await requestObject(req);
        await documentBatch?.recover(workspace.root);
        sendJson(res, 200, await commits.commit(body));
      }
      return;
    }
    if (await handlePdfExport(req, res, pathname, { readJson })) return;
    if (await handleWorkspaceTools(req, res, pathname, searchParams, { root: workspace.root, readJson, sendJson, checkedResolve, readXmlFile, walkFileTree, runGit, gitWorktreeStatus })) return;
    if (remoteRepositories && pathname.startsWith('/api/remote')) {
      if (demoMode) throw gitError('演示模式不支持远程 Git 操作', 403);
      if (req.method === 'GET' && pathname === '/api/remote') { sendJson(res, 200, await remoteRepositories.info()); return; }
      if (req.method === 'POST') {
        const body = await requestObject(req);
        if (pathname === '/api/remotes/clone') { sendJson(res, 201, await remoteRepositories.clone({
          url: stringField(body.url, 'url'), name: stringField(body.name, 'name'), branch: optionalString(body.branch, 'branch')
        })); return; }
        if (pathname === '/api/remote/check' || pathname === '/api/remotes/branches') {
          assertCurrent();
          const controller = new AbortController();
          const cancel = () => { if (!res.writableFinished) controller.abort(); };
          res.on('close', cancel);
          if (res.destroyed) controller.abort();
          try {
            const result = pathname === '/api/remotes/branches'
              ? await remoteBranches(remoteRepositories, body.url, assertCurrent, controller.signal)
              : await remoteRepositories.check(undefined, { signal: controller.signal });
            if (!controller.signal.aborted) { assertCurrent(); sendJson(res, 200, result); }
          } catch (error) {
            if (!controller.signal.aborted) { assertCurrent(); throw error; }
          } finally { res.off('close', cancel); }
          return;
        }
        if (pathname === '/api/remote/push') {
          if (!gitWrites) throw gitError('Git 推送需要本地工作台', 403);
          sendJson(res, 200, await remoteRepositories.push(remoteTarget(body))); return;
        }
        if (pathname === '/api/remote/update') {
          await documentBatch?.recover(workspace.root);
          const result = await remoteRepositories.update(remoteTarget(body));
          if (result.updated) workspace.rotateToken();
          sendJson(res, 200, result.updated ? { ...result, workspace: await workspace.snapshot() } : result); return;
        }
      }
    }
    if (req.method === 'GET' && pathname === '/api/repos') {
      const repositories = await listRepositories();
      sendJson(res, 200, { root: workspace.repositoriesRoot, repositories, current: workspace.root });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/branches') {
      const git = await listBranches();
      sendJson(res, 200, { root: workspace.root, current: git.current, branches: git.branches });
      return;
    }

    if (req.method === 'POST' && (pathname === '/api/repository' || pathname === '/api/branch')) {
      const body = await requestObject(req);
      if (pathname === '/api/repository') {
        sendJson(res, 200, await workspace.selectRepository(stringField(body.repository, 'repository')));
        return;
      }

      await documentBatch?.recover(workspace.root);
      await git.switchBranch(body.branch);
      workspace.rotateToken();
      sendJson(res, 200, await workspace.snapshot());
      return;
    }

    if (req.method === 'GET' && pathname === '/api/workspace') {
      sendJson(res, 200, await workspace.snapshot());
      return;
    }

    if (req.method === 'GET' && pathname === '/api/tree') {
      const files = await walkFileTree();
      sendJson(res, 200, { root: workspace.root, tree: files });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/git') {
      const info = await gitInfo(searchParams.get('path') ?? '');
      sendJson(res, 200, info || { available: false, status: 'no-git', content: '' });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/attributes') {
      const files = await walkFileTree();
      /** @type {Map<string, Set<string>>} */
      const attrValues = new Map();
      /** @param {XmlRoot} root */
      function collectElements(root) {
        const pending = [root];
        while (pending.length) {
          const node = pending.pop();
          if (!node) break;
          for (const attr of PROFILING_ATTRS) {
            if (!Object.hasOwn(node.attrs, attr)) continue;
            const values = attrValues.get(attr) || new Set();
            attrValues.set(attr, values);
            for (const value of node.attrs[attr].split(/\s+/)) {
              if (value) values.add(value);
            }
          }
          for (const child of node.children) if (child.type === 'element') pending.push(child);
        }
      }
      /** @param {InventoryNode[]} nodes */
      async function collectAttrs(nodes) {
        for (const node of nodes) {
          if (node.type === 'file' && isDitaLike(node.path)) {
            try {
              const file = await checkedResolve(node.path);
              if (!(await fs.stat(file)).isFile()) continue;
              collectElements(parseXml(await readXmlFile(file)).root);
            } catch (error) { console.warn('无法收集文档属性：', node.path, error instanceof Error ? error.message : String(error)); }
          }
          if (node.type === 'directory') await collectAttrs(node.children);
        }
      }
      await collectAttrs(files);
      /** @type {Record<string,string[]>} */
      const result = {};
      for (const [attr, values] of attrValues) result[attr] = [...values].sort();
      sendJson(res, 200, { attributes: result });
      return;
    }
    if (req.method === 'GET' && pathname === '/api/asset') {
      const asset = await checkedResolve(searchParams.get('path') ?? '');
      const stat = await fs.stat(asset);
      if (!stat.isFile()) throw Object.assign(new Error('Asset not found'), { status: 404 });
      const ext = path.extname(asset).toLowerCase();
      const allowedExts = ['.svg', '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'];
      if (!allowedExts.includes(ext)) throw Object.assign(new Error('Unsupported asset type'), { status: 403 });
      const type = ext === '.svg' ? 'image/svg+xml' : ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.gif' ? 'image/gif' : ext === '.bmp' ? 'image/bmp' : ext === '.webp' ? 'image/webp' : 'application/octet-stream';
      const bytes = await fs.readFile(asset);
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'" });
      res.end(bytes);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/map/resolve') {
      const body = await requestObject(req, MAX_BYTES);
      const file = await checkedResolve(stringField(body.path, 'path'));
      if (!/\.ditamap$/i.test(file)) throw gitError('Not a DITA map');
      const parsed = parseXml(stringField(body.content, 'content'));
      if (!['map', 'bookmap'].includes(parsed.root.name)) throw gitError('Not a DITA map');
      sendJson(res, 200, describeMap(parsed.root, stringField(body.path, 'path')));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/map/operation') {
      const body = await requestObject(req, MAX_BYTES);
      const mapFile = await checkedResolve(stringField(body.path, 'path'));
      const stat = await fs.stat(mapFile);
      if (!stat.isFile() || !/\.ditamap$/i.test(mapFile)) throw Object.assign(new Error('Not a DITA map file'), { status: 404 });
      const content = body.content == null ? await readXmlFile(mapFile) : stringField(body.content, 'content');
      const result = await applyMapOperation(content, relativePath(mapFile), {
        operation: stringField(body.operation, 'operation'),
        sourcePath: optionalString(body.sourcePath, 'sourcePath'),
        href: optionalString(body.href, 'href'),
        title: optionalString(body.title, 'title')
      });
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/file') {
      const file = await checkedResolve(searchParams.get('path') ?? '');
      const stat = await fs.stat(file);
      if (!stat.isFile() || !isDitaLike(file) && !/\.ditaval$/i.test(file)) throw Object.assign(new Error('Not a DITA/XML file'), { status: 404 });
      sendText(res, 200, await readXmlFile(file), 'application/xml');
      return;
    }

    // Save As creates a new DITA/XML document in the configured workspace.  The
    // client can opt into replacing an existing file after confirming with the
    // user; by default an existing path is rejected to prevent accidental data
    // loss.
    if (req.method === 'POST' && pathname === '/api/file') {
      await documentBatch?.recover(workspace.root);
      const body = await requestObject(req, MAX_BYTES);
      const requestedPath = stringField(body.path, 'path').replace(/\\/g, '/');
      if (!isDitaLike(requestedPath)) {
        throw Object.assign(new Error('Save As path must end with .dita, .ditamap, or .xml'), { status: 400 });
      }
      const file = await checkedResolve(requestedPath, { create: true });
      const parent = await fs.stat(path.dirname(file)).catch(() => null);
      if (!parent?.isDirectory()) {
        throw Object.assign(new Error('Save As directory does not exist'), { status: 400 });
      }
      const existing = await fs.stat(file).catch(() => null);
      if (existing?.isDirectory()) {
        throw Object.assign(new Error('Save As target is a directory'), { status: 400 });
      }
      if (body.overwrite === true && !existing?.isFile()) {
        throw gitError('另存为目标已在磁盘上移动或删除，请重新选择目标并确认。', 409);
      }
      if (existing?.isFile() && body.overwrite !== true) {
        throw Object.assign(new Error('File already exists'), { status: 409 });
      }
      let content = stringField(body.content, 'content');
      if (body.sourcePath !== undefined) {
        if (typeof body.sourcePath !== 'string') throw Object.assign(new Error('Save As source path is invalid'), { status: 400 });
        const source = await checkedResolve(body.sourcePath, { create: true }), stat = await fs.stat(source).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
        if (stat && !stat.isFile() || !isDitaLike(source)) throw Object.assign(new Error('Save As source is not a DITA/XML file'), { status: 400 });
        content = referencePaths.rebase(content, relativePath(source), relativePath(file));
      }
      const parsed = parseXml(content);
      if (!parsed.root) throw Object.assign(new Error('XML has no root element'), { status: 400 });
      // Resolve Map metadata before committing bytes so an unsupported
      // reference cannot reject Save As after the file has been written.
      const savedPath = relativePath(file), map = /\.ditamap$/i.test(savedPath) && ['map', 'bookmap'].includes(parsed.root.name) ? describeMap(parsed.root, savedPath) : undefined;
      if (existing?.isFile()) await saveExisting(writeXmlFile, file, content, body.expectedContent, workspace.root);
      else await writeXmlFile(file, content, { createOnly: true });
      // The writer verifies an exact encoding round-trip before committing.
      // A later disk read could fail or acknowledge another process's edit.
      sendJson(res, 201, { saved: true, created: !existing, path: savedPath, content, map });
      return;
    }

    if (req.method === 'PUT' && pathname === '/api/file') {
      await documentBatch?.recover(workspace.root);
      const body = await requestObject(req, MAX_BYTES);
      const file = await checkedResolve(stringField(body.path, 'path'));
      const stat = await fs.stat(file);
      if (!stat.isFile() || !isDitaLike(file)) throw Object.assign(new Error('Not a DITA/XML file'), { status: 404 });
      const content = stringField(body.content, 'content');
      const parsed = parseXml(content);
      if (!parsed.root) throw Object.assign(new Error('XML has no root element'), { status: 400 });
      await saveExisting(writeXmlFile, file, content, body.expectedContent, workspace.root);
      sendJson(res, 200, { saved: true, content });
      return;
    }

    if (req.method === 'PUT' && pathname === '/api/file/batch' && documentBatch) {
      const body = await requestObject(req, MAX_BYTES);
      const files = body?.files;
      if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) throw gitError('每批请选择 1 至 ' + MAX_FILES + ' 个文件。');
      for (const file of files) {
        if (!isDocument(file?.path) || typeof file.content !== 'string' || typeof file.expectedContent !== 'string') throw gitError('批量保存请求不完整。');
      }
      try {
        await documentBatch.save(workspace.root, files, {
          validate(content) {
            try { parseXml(content); }
            catch (cause) { throw gitError(cause instanceof Error ? cause.message : String(cause)); }
          }
        });
      } catch (cause) {
        if (!(cause instanceof Error) || !('files' in cause) || !Array.isArray(cause.files) ||
            !('status' in cause) || typeof cause.status !== 'number') throw cause;
        sendJson(res, cause.status, { saved: false, error: cause.message, files: cause.files });
        return;
      }
      sendJson(res, 200, { saved: true, files: files.map(file => ({ path: file.path, status: 'saved' })) });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  };
}
module.exports = { createApiHandler };
