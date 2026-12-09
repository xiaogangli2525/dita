// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('../data-contracts').RemoteGitTarget} RemoteGitTarget */
  /** @typedef {import('../data-contracts').RemoteGitStatus} RemoteGitStatus */
  /** @typedef {Extract<RemoteGitStatus, {remoteHead: string}>} CheckedRemote */
  /** @typedef {{maps: readonly import('../data-contracts').MapEntry[], workspaceToken: string}} RemoteWorkspace */
  /** @typedef {{remoteImportDialog: HTMLDialogElement, remoteUpdateDialog: HTMLDialogElement, remoteManualDialog: HTMLDialogElement,
   * remoteImportForm: HTMLFormElement, remoteManualForm: HTMLFormElement,
   * remoteBranch: HTMLSelectElement, remoteManual: HTMLSelectElement, remoteName: HTMLInputElement, remoteUrl: HTMLInputElement,
   * remoteBranchesButton: HTMLButtonElement, remoteImportButton: HTMLButtonElement, remoteUpdateButton: HTMLButtonElement, remoteCheckButton: HTMLButtonElement, remotePullButton: HTMLButtonElement, remotePushButton: HTMLButtonElement}} RemoteElements */
  /** @param {Pick<import('../data-contracts').GitCommitPorts, 'state' | 'api' | 'events' | 'setStatus'> & {state: {readonly activePath: string}}} A
   * @param {{reloadWorkspace(workspace: RemoteWorkspace): Promise<void>, loadRepositories(): Promise<void>, openManual(path: string): Promise<unknown>}} views */
  function createController(A, views) {
    const { reloadWorkspace, loadRepositories, openManual } = views;
    /** @template {string} K @param {K} id */
    const get = id => /** @type {K extends keyof RemoteElements ? RemoteElements[K] : HTMLElement} */ (document.getElementById(id));
    let busy = false, importWorkspace = '';
    /** @type {CheckedRemote | null} */
    let checked = null;
    /** @type {AbortController | null} */
    let checking = null;
    /** @type {AbortController | null} */
    let listing = null;
    const dirty = () => Array.from(A.state.filesMap.values()).some(file => file.dirty);
    const supported = () => A.state.capabilities.remoteGit === true;
    /** @param {RemoteGitTarget} target @returns {RemoteGitTarget} */
    const checkedTarget = ({ cwd, url, branch, upstreamBranch, head, remoteHead }) => ({ cwd, url, branch, upstreamBranch, head, remoteHead });
    /** @param {string} id */
    function message(id, text = '') { get(id).textContent = text; }
    function sync() {
      for (const id of /** @type {const} */ (['remoteImportButton', 'remoteUpdateButton'])) { get(id).disabled = busy || !supported(); get(id).title = supported() ? '' : '远程 Git 需要运行本地服务；在线演示不支持远程仓库'; }
      get('remoteBranchesButton').disabled = busy || Boolean(listing);
      get('remoteBranch').disabled = busy || Boolean(listing);
      const submit = get('remoteImportForm').querySelector(/** @type {'button'} */ ('button[type=submit]'));
      if (submit) submit.disabled = busy || Boolean(listing);
      get('remoteCheckButton').disabled = busy || Boolean(checking);
      get('remotePullButton').disabled = busy || !checked || checked.dirty || dirty() || checked.ahead > 0 || checked.behind < 1;
      get('remotePushButton').disabled = busy || !A.state.capabilities.gitWrites || !checked?.ahead || checked.behind > 0;
    }
    /** @param {string} url @param {object} [body] @param {AbortSignal} [signal] */
    async function request(url, body, signal) {
      const response = await A.api.request(url, body === undefined ? { signal } : { signal, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(await A.api.error(response)); return response.json();
    }
    function protect() { if (dirty()) throw new Error('当前有未保存的编辑内容，请先保存，再加载仓库或拉取更新'); }
    /** @param {string} errorId @param {() => Promise<void>} action */
    async function run(errorId, action) {
      if (busy) return; busy = true; message(errorId);
      const controls = () => [get('remoteImportDialog'), get('remoteUpdateDialog')].flatMap(dialog =>
        Array.from(dialog.querySelectorAll(/** @type {'input' | 'select' | 'button'} */ ('input,select,button'))));
      controls().forEach(el => { el.disabled = true; }); sync();
      try { await action(); }
      catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        checked = null; message(errorId, detail); message(errorId === 'remoteImportError' ? 'remoteImportStatus' : 'remoteUpdateStatus', '操作未完成，可处理错误后重试'); A.setStatus(detail, true);
      }
      finally { busy = false; controls().forEach(el => { el.disabled = false; }); sync(); }
    }
    /** @param {RemoteWorkspace} workspace */
    async function choose(workspace, previous = '') {
      if (previous && workspace.maps.some(map => map.path === previous)) { await openManual(previous); return; }
      get('remoteManual').replaceChildren(); for (const map of workspace.maps) get('remoteManual').add(new Option((map.title || map.name) + ' · ' + map.path, map.path));
      if (workspace.maps.length) get('remoteManualDialog').showModal(); else A.setStatus('仓库已加载，未发现 .ditamap；可从文档导航选择 Topic');
    }
    get('remoteImportButton').addEventListener('click', () => {
      if (busy || !supported()) return; importWorkspace = A.api.token; get('remoteImportForm').reset(); get('remoteBranch').replaceChildren(new Option('默认分支', ''));
      message('remoteImportError'); message('remoteImportStatus'); get('remoteImportDialog').showModal();
    });
    function dismissListing() {
      listing?.abort();
      listing = null;
      sync();
    }
    get('remoteUrl').addEventListener('input', () => {
      dismissListing();
      get('remoteBranch').replaceChildren(new Option('默认分支', ''));
      message('remoteImportError'); message('remoteImportStatus');
    });
    get('remoteBranchesButton').addEventListener('click', async () => {
      if (busy || listing) return;
      const controller = new AbortController(); listing = controller;
      message('remoteImportError'); message('remoteImportStatus', '正在读取远程分支，可取消并继续编辑…');
      sync();
      try {
        if (importWorkspace !== A.api.token) throw new Error('工作区已切换，请重新打开加载窗口');
        const result = await request('/api/remotes/branches', { url: get('remoteUrl').value.trim() }, controller.signal);
        if (listing !== controller) return;
        get('remoteBranch').replaceChildren(new Option('默认分支', ''));
        for (const name of result.branches) get('remoteBranch').add(new Option(name, name));
        if (result.defaultBranch) get('remoteBranch').value = result.defaultBranch;
        message('remoteImportStatus', result.branches.length + ' 个远程分支');
      } catch (error) {
        if (listing !== controller) return;
        const detail = error instanceof Error ? error.message : String(error);
        message('remoteImportError', detail); message('remoteImportStatus', '读取未完成，可重试'); A.setStatus(detail, true);
      } finally {
        if (listing === controller) { listing = null; sync(); }
      }
    });
    get('remoteImportForm').addEventListener('submit', event => {
      event.preventDefault(); if (listing) return; run('remoteImportError', async () => {
        protect(); if (importWorkspace !== A.api.token) throw new Error('工作区已切换，请重新打开加载窗口');
        message('remoteImportStatus', '正在克隆文档库，请稍候…');
        const result = await request('/api/remotes/clone', { url: get('remoteUrl').value.trim(), name: get('remoteName').value.trim(), branch: get('remoteBranch').value });
        await loadRepositories(); if (dirty()) throw new Error('仓库已克隆，但编辑区出现未保存修改。请先保存，再从仓库列表切换');
        const workspace = await request('/api/repository', { repository: result.path }); await reloadWorkspace(workspace); get('remoteImportDialog').close();
        A.setStatus('远程文档库已加载：' + result.name); await choose(workspace);
      });
    });
    /** @param {RemoteGitStatus} status */
    function draw(status) {
      message('remoteRepositoryInfo', status.available ? status.url + '\n分支：' + status.branch + ' → origin/' + status.upstreamBranch + '\n本地提交：' + status.head.slice(0, 8) : status.message);
      if (!status.available) return;
      const notes = ['ahead' in status ? '本地领先 ' + status.ahead + ' 个提交，远程领先 ' + status.behind + ' 个提交' : '点击“检查远程更新”读取远程最新版本'];
      if (status.dirty) notes.push('Git 工作区有改动，需先提交或暂存'); if (dirty()) notes.push('编辑区有未保存内容，需先保存');
      if ('ahead' in status && status.ahead && status.behind) notes.push('历史已分叉，请在 Git 中处理'); message('remoteUpdateStatus', notes.join('；'));
    }
    get('remoteUpdateButton').addEventListener('click', () => {
      if (busy || !supported()) return; checked = null; message('remoteUpdateError'); message('remoteUpdateStatus', '正在读取仓库信息…'); get('remoteUpdateDialog').showModal(); run('remoteUpdateError', async () => draw(await request('/api/remote')));
    });
    function dismissCheck() {
      checking?.abort();
      checking = null;
      checked = null;
      sync();
    }
    get('remoteCheckButton').addEventListener('click', async () => {
      if (busy || checking) return;
      checked = null;
      const controller = new AbortController(); checking = controller;
      message('remoteUpdateError'); message('remoteUpdateStatus', '正在检查远程更新，可关闭窗口继续编辑…');
      sync();
      try {
        /** @type {CheckedRemote} */
        const result = await request('/api/remote/check', {}, controller.signal);
        if (checking !== controller) return;
        if (result?.available !== true || typeof result.dirty !== 'boolean' ||
            ![result.cwd, result.url, result.branch, result.upstreamBranch, result.head, result.remoteHead].every(value => typeof value === 'string' && value.length) ||
            ![result.ahead, result.behind].every(value => Number.isSafeInteger(value) && value >= 0)) throw Error('远程核对结果不完整，请刷新后重试');
        checked = result;
        draw(result);
      } catch (error) {
        if (checking !== controller) return;
        const detail = error instanceof Error ? error.message : String(error);
        message('remoteUpdateError', detail); message('remoteUpdateStatus', '检查未完成，可重试'); A.setStatus(detail, true);
      } finally {
        if (checking === controller) { checking = null; sync(); }
      }
    });
    get('remotePullButton').addEventListener('click', () => run('remoteUpdateError', async () => {
      protect(); if (!checked) throw new Error('请先检查远程更新'); const previous = A.state.activePath, expected = checked; checked = null;
      message('remoteUpdateStatus', '正在重新核对并拉取更新…'); const result = await request('/api/remote/update', checkedTarget(expected));
      if (!result.updated) { draw(result.info); return; }
      await reloadWorkspace(result.workspace); get('remoteUpdateDialog').close(); await choose(result.workspace, previous); A.setStatus('已快进更新到远程版本；文档已重新加载');
    }));
    get('remotePushButton').addEventListener('click', () => run('remoteUpdateError', async () => {
      if (!checked?.ahead || checked.behind || !A.state.capabilities.gitWrites) throw new Error('请先检查推送范围');
      const expected = checked; checked = null;
      message('remoteUpdateStatus', '正在核对并推送已有提交…');
      const result = await request('/api/remote/push', checkedTarget(expected));
      draw(result.info);
      if (result.pushed) A.setStatus('已推送到 origin/' + result.info.upstreamBranch);
    }));
    for (const prefix of /** @type {const} */ (['remoteImport', 'remoteUpdate'])) {
      const dialog = get(`${prefix}Dialog`);
      get(`${prefix}Cancel`).addEventListener('click', () => { if (!busy) { if (prefix === 'remoteUpdate') dismissCheck(); else dismissListing(); dialog.close(); } });
      dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); else if (prefix === 'remoteUpdate') dismissCheck(); else dismissListing(); });
    }
    get('remoteManualCancel').addEventListener('click', () => get('remoteManualDialog').close());
    get('remoteManualForm').addEventListener('submit', async event => { event.preventDefault(); get('remoteManualDialog').close(); try { await openManual(get('remoteManual').value); } catch (error) { A.setStatus(error instanceof Error ? error.message : String(error), true); } });
    A.events.on('document:changed', () => { if (checked) draw(checked); sync(); });
    A.events.on('workspace:willChange', () => { dismissCheck(); dismissListing(); for (const id of /** @type {const} */ (['remoteUpdateDialog', 'remoteImportDialog', 'remoteManualDialog'])) get(id).close(); });
    A.events.on('workspace:changed', sync); sync(); return {};
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaRemoteLibraries = api;
})(typeof window === 'undefined' ? globalThis : window);
