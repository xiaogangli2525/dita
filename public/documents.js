// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = error => error instanceof Error ? error.message : String(error);
  /** @typedef {import('./data-contracts').DocumentState} FileState
   * @typedef {import('./data-contracts').SaveAcknowledgement & {map?:import('./data-contracts').MapEntry}} Saved
   * @param {{state:Pick<import('./data-contracts').WorkspaceState,'activePath'|'filesMap'|'root'|'currentBranch'>,
   * session:Pick<ReturnType<typeof DitaWorkspaceSession.createSession>,'ensureFile'|'registerDocument'|'upsertMap'>,
   * api:import('./data-contracts').CapturePorts['api'],save:{saveCurrent():Promise<unknown>},maps:{renderPicker():void},
   * events:{on(name:string,handler:()=>void):void,emit(name:string,file:FileState):void},
   * setStatus(text:string,error?:boolean):void,setMode(mode:'visual'):void,validateXml(text:string):unknown,
   * openFile(path:string):Promise<unknown>,downloadXML(content:string,name:string):void,
   * setFileContent(file:FileState,content:string,options:{render:false}):boolean}} A
   * @param {{renderTabs():void,updateActivePanes():void,updateTree():void,refreshWorkspaceTree():Promise<void>}} views */
  function createDocumentController(A, { renderTabs, updateActivePanes, updateTree, refreshWorkspaceTree }) {
    const { state, session, setStatus, setMode } = A;
    const fetch = A.api.request, responseError = A.api.error;
    /** @param {string} value */
    const fileNameFromPath = value => value.split('/').pop() || value;
    const saveFile = () => A.save.saveCurrent();
    let savingAs = false, navigation = 0, saveAsOperation = 0;
    for (const event of ['file:opening', 'file:opened', 'file:closed', 'workspace:willChange']) A.events.on(event, () => { navigation++; });
    A.events.on('workspace:willChange', () => { saveAsOperation++; savingAs = false; });
function downloadFile() {
  const file = state.filesMap.get(state.activePath);
  if (!file) return;
  try {
    A.downloadXML(file.current, fileNameFromPath(file.path));
    setStatus('已发起 XML 下载（UTF-8），请查看浏览器下载记录');
  } catch (error) {
    setStatus(`下载失败：${messageOf(error)}`, true);
  }
}

async function saveAsFile() {
  if (savingAs) { setStatus('正在另存为，请等待当前操作完成'); return false; }
  const file = state.filesMap.get(state.activePath);
  if (!file) return;
  const suggested = file.path || 'new-topic.dita';
  const requested = prompt('请输入相对当前仓库根目录的文件路径：', suggested);
  if (requested == null) return;
  /** @type {string} */
  let target;
  try { target = root.DitaReferencePaths.normalize(requested.trim()); } catch (error) { setStatus(messageOf(error), true); return false; }
  if (!target || !/\.(?:dita|ditamap|xml)$/i.test(target) || target.split('/').some(part => part === '..')) {
    setStatus('另存为路径必须是仓库内的 .dita、.ditamap 或 .xml 文件', true);
    return;
  }

  if (target !== file.path && state.filesMap.get(target)?.dirty) { setStatus('目标文件有未保存修改，请先保存或下载：' + target, true); return; }
  if (target === file.path) { await saveFile(); return; }
  const snapshot = file.current, workspace = A.api.token, startedNavigation = navigation, operation = ++saveAsOperation;
  const originalTarget = state.filesMap.get(target), originalCurrent = originalTarget?.current, originalDisk = originalTarget?.disk;
  const sourcePath = file.path;
  /** @type {string|undefined} */
  let expectedContent;
  /** @type {{file:FileState,current:string,disk:string}|undefined} */
  let sentTarget;
  /** @type {Awaited<ReturnType<typeof DitaDocumentLoader.readGit>>|undefined} */
  let targetGit;
  function guard() {
    if (workspace !== A.api.token || operation !== saveAsOperation) throw new Error('工作区已切换，请重新另存为');
    const current = state.filesMap.get(target);
    if (current !== originalTarget || current && (current.dirty || current.current !== originalCurrent || current.disk !== originalDisk)) throw new Error('目标编辑区已变化，已停止覆盖；请先保存或下载目标文档');
  }
  async function requestSave(overwrite = false) {
    guard();
    const current = state.filesMap.get(target); sentTarget = current && { file: current, current: current.current, disk: current.disk };
    return fetch('/api/file', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: target, content: snapshot, sourcePath, overwrite, expectedContent })
    });
  }

  try {
    A.validateXml(snapshot); savingAs = true; setStatus('正在另存为：' + target);
    let response = await requestSave(false);
    if (response.status === 409) {
      guard();
      const [existing, git] = await Promise.all([
        fetch('/api/file?path=' + encodeURIComponent(target)),
        originalTarget ? null : root.DitaDocumentLoader.readGit(A.api, target)
      ]);
      if (!existing.ok) throw new Error(await responseError(existing));
      expectedContent = await root.DitaBrowserFiles.readXmlResponse(existing);
      guard();
      if (originalTarget && originalDisk !== expectedContent) throw new Error('目标磁盘文件已变化，请重新打开后比较，再执行另存为');
      if (!confirm(`文件已存在，是否覆盖？\n\n${target}`)) return;
      targetGit = git;
      response = await requestSave(true);
    }
    if (!response.ok) throw new Error(await responseError(response));
    /** @type {Saved} */
    const result = await response.json();
    if (workspace !== A.api.token || operation !== saveAsOperation) throw new Error('工作区已切换，已忽略旧的另存为结果');
    const savedPath = result.path || target;
    const store = root.DitaDocumentStore;
    let current = state.filesMap.get(savedPath), preserved = false, changedWorking = false;
    let reviewAgainstPreviousDisk = false;
    if (current) {
      const untouched = current === sentTarget?.file && current.current === sentTarget.current && current.disk === sentTarget.disk;
      const compatibleDisk = current.disk === sentTarget?.disk || current.disk === result.content || typeof expectedContent === 'string' && current.disk === expectedContent;
      if (compatibleDisk) {
        const previousDisk = current.disk;
        store.acknowledgeSave(current, result, false);
        store.rememberReviewBase(state, current, previousDisk);
        if (untouched) changedWorking = A.setFileContent(current, result.content, { render: false });
        A.events.emit('document:changed', current);
      }
      preserved = !untouched;
    } else if (!sentTarget) {
      reviewAgainstPreviousDisk = !result.created && targetGit?.baseline === undefined && typeof expectedContent === 'string';
      const untracked = result.created || targetGit?.baseline === undefined && store.isNewGitFile(targetGit?.status);
      const restored = untracked && typeof expectedContent === 'string' ? store.savedReviewBase(state, savedPath, expectedContent) : undefined;
      current = store.createDocument({ path: savedPath, content: result.content,
        baseline: result.created ? result.content : targetGit?.baseline ?? restored ?? expectedContent ?? result.content,
        gitStatus: untracked ? 'untracked' : 'modified' });
      if (reviewAgainstPreviousDisk) current.reviewAgainstPreviousDisk = true;
      if (typeof expectedContent === 'string') store.rememberReviewBase(state, current, expectedContent);
      session.registerDocument(current);
    } else preserved = true; // The user closed the target while writing; keep it closed.
    session.ensureFile({ type: 'file', path: savedPath, name: fileNameFromPath(savedPath) });
    if (result.map && (!current || current.current === result.content)) {
      session.upsertMap(result.map);
      A.maps.renderPicker();
    }
    if (!preserved && current && navigation === startedNavigation && state.activePath === file.path && state.filesMap.get(file.path) === file && file.current === snapshot) await A.openFile(savedPath);
    else if (changedWorking && state.activePath === savedPath) updateActivePanes();
    renderTabs();
    updateTree();
    setStatus(`已另存为：${savedPath}` + (preserved ? ' · 已保留目标编辑区的后续状态' :
      reviewAgainstPreviousDisk ? ' · Git 基线不可用，审阅对比覆盖前的磁盘版本' : ''));
    return true;
  } catch (error) {
    if (workspace === A.api.token && operation === saveAsOperation) setStatus(`另存为失败：${messageOf(error)}`, true);
    return false;
  } finally { if (operation === saveAsOperation) savingAs = false; }
}

const { required: get, control } = root.DitaAppDom, templates = root.DitaDocumentTemplates;
const newDocumentForm = control('newDocumentForm', HTMLFormElement);
const newDocumentDialog = control('newDocumentDialog', HTMLDialogElement);
const newDocumentTemplate = control('newDocumentTemplate', HTMLSelectElement);
const newDocumentPath = control('newDocumentPath', HTMLInputElement);
const newDocumentTitle = control('newDocumentTitle', HTMLInputElement);
let creating = false, creationWorkspace = '', creationGeneration = 0;
/** @param {boolean} locked */
function lockCreation(locked) {
  for (const field of newDocumentForm.querySelectorAll('input,select,button')) field.toggleAttribute('disabled', locked);
}
A.events.on('workspace:willChange', () => {
  creationGeneration++; creating = false; creationWorkspace = '';
  lockCreation(false); newDocumentDialog.close();
});
for (const [kind, [label]] of Object.entries(templates.definitions)) newDocumentTemplate.add(new Option(label, kind));
function suggestion() { return 'new-' + newDocumentTemplate.value + (newDocumentTemplate.value === 'ditamap' ? '.ditamap' : '.dita'); }
function createNewDocument() {
  if (creating) return;
  creationGeneration++; creationWorkspace = A.api.token; newDocumentForm.reset(); newDocumentPath.value = suggestion(); get('newDocumentError').textContent = '';
  newDocumentDialog.showModal(); newDocumentTitle.focus();
}
newDocumentTemplate.addEventListener('change', () => {
  const input = newDocumentPath; if (/^new-[^/]+\.(dita|ditamap)$/.test(input.value)) input.value = suggestion();
});
get('newDocumentCancel').addEventListener('click', () => { if (!creating) newDocumentDialog.close(); });
newDocumentDialog.addEventListener('cancel', event => { if (creating) event.preventDefault(); });
newDocumentForm.addEventListener('submit', async event => {
  event.preventDefault(); if (creating) return;
  const generation = creationGeneration, workspace = creationWorkspace;
  const current = () => generation === creationGeneration && workspace === A.api.token;
  const kind = newDocumentTemplate.value, map = kind === 'ditamap';
  let target = newDocumentPath.value.trim().replace(/\\/g, '/');
  try {
    if (creationWorkspace !== A.api.token) throw new Error('工作区已切换，请重新打开新建表单');
    if (!/\.(dita|ditamap|xml)$/i.test(target)) target += map ? '.ditamap' : '.dita';
    if (target.split('/').some(part => !part || part === '..' || part === '.') || target.includes('\0')) throw new Error('请输入仓库内的相对文件路径');
    if (map !== /\.ditamap$/i.test(target)) throw new Error(map ? '目录文件须使用 .ditamap 扩展名' : '正文文件请使用 .dita 或 .xml 扩展名');
    if (state.filesMap.get(target)?.dirty) throw new Error('目标文件有未保存修改，请先保存或下载');
    const content = templates.create(kind, newDocumentTitle.value.trim() || '新建文档', target);
    A.validateXml(content); creating = true; lockCreation(true);
    // New templates create files only. Existing documents stay intact.
    const response = await fetch('/api/file', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: target, content, overwrite: false }) });
    if (!current()) return;
    if (response.status === 409) throw new Error('文件已存在，请换一个文件名');
    if (!response.ok) throw new Error(await responseError(response));
    /** @type {Saved} */
    const result = await response.json(); if (!current()) return;
    await refreshWorkspaceTree(); if (!current()) return;
    const savedPath = result.path || target, file = root.DitaDocumentStore.createDocument({ path: savedPath, content: result.content, gitStatus: 'untracked' });
    session.registerDocument(file);
    await A.openFile(savedPath); if (!current()) return;
    setMode('visual'); newDocumentDialog.close(); setStatus('已创建：' + savedPath);
  } catch (error) { if (current()) get('newDocumentError').textContent = messageOf(error); }
  finally { if (current()) { creating = false; lockCreation(false); } }
});

    return { downloadFile, saveAsFile, createNewDocument };
  }
  const api = { createDocumentController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaDocuments = api;
})(typeof window === 'undefined' ? globalThis : window);
