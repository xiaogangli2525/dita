// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('./data-contracts').DocumentState} FileState
   * @typedef {Parameters<Store['put']>[1]} Backup
   * @typedef {ReturnType<Store['list']>[number]} Draft
   * @typedef {ReturnType<typeof DitaDraftStore.createDraftStore>} Store
   * @typedef {{on(name:'file:discarded'|'document:changed',handler:(file:FileState)=>void):void,
   * on(name:'file:closed',handler:(path:string)=>void):void,
   * on(name:'workspace:willChange'|'workspace:changed'|'file:opened',handler:()=>void):void}} Events
   * @param {{api:import('./contracts').WorkspaceApi, state:import('./data-contracts').WorkspaceState, events:Events,
   * openFile(path:string):Promise<FileState|null>, setFileContent(file:FileState,text:string,options:{origin:'restore'}):void,
   * toast(message:string,level:string):void, setStatus(message:string):void, downloadXML(text:string,name:string):void}} A */
  function createDraftController(A) {
    /** @param {string} id */
    function get(id) {
      const element = document.getElementById(id);
      if (!element) throw Error('缺少草稿控件 ' + id);
      return element;
    }
    const element = get('draftDialog');
    if (!(element instanceof HTMLDialogElement)) throw Error('草稿对话框不可用');
    const dialog = element;
    /** @type {Map<string,{file:Backup,identity:Parameters<Store['put']>[0],owner:FileState}>} */
    const pending = new Map();
    /** @type {WeakMap<FileState,Backup>} */
    const owned = new WeakMap();
    const scope = () => ({ root: A.state.root, branch: A.state.currentBranch });
    /** @type {Store|undefined} */
    let store;
    /** @type {ReturnType<typeof setTimeout>|undefined} */
    let timer;
    let failed = false, notifiedConflict = '', generation = 0;
    /** @param {unknown} error */
    const message = error => error instanceof Error ? error.message : String(error);
    try { store = root.DitaDraftStore.createDraftStore(root.localStorage); }
    catch (error) { console.warn('草稿存储初始化失败：', message(error)); }
    /** @param {(store:Store)=>void} action */
    function guarded(action) {
      try { if (!store) throw new Error('浏览器存储不可用'); action(store); return true; }
      catch { if (!failed) A.toast('草稿备份不可用或空间不足，请及时保存或下载文档', 'error'); failed = true; return false; }
    }
    const unprotectedFiles = () => [...pending.values()].filter(({ identity, file }) =>
      file.dirty && identity.root === A.state.root && identity.branch === A.state.currentBranch);
    function update() {
      guarded(store => {
        const drafts = store.list(scope()), count = drafts.length, versions = new Map();
        for (const draft of drafts) {
          if (!versions.has(draft.path)) versions.set(draft.path, new Set());
          versions.get(draft.path).add(JSON.stringify([draft.base, draft.current]));
        }
        const conflicts = [...versions].filter(([, values]) => values.size > 1).map(([path]) => path).sort();
        const signature = conflicts.length ? JSON.stringify([scope(), conflicts]) : '';
        if (signature && signature !== notifiedConflict) A.toast('同一文档有多个窗口或历史版本的草稿，已分别保留，请打开草稿核对。', 'info');
        notifiedConflict = signature;
        get('draftsButton').textContent = count ? '恢复草稿 (' + count + ')' + (conflicts.length ? ' · 有不同版本' : '') : '草稿';
        get('draftsButton').title = conflicts.length ? conflicts.join('、') + ' 有不同版本，已分别保留' : '查看可恢复的草稿';
        get('draftsButton').dataset.count = String(count);
        const indicator = get('workspaceDrafts');
        const missing = failed ? unprotectedFiles().length : 0;
        indicator.hidden = !count && !missing;
        indicator.textContent = count ? count + ' 份草稿' + (conflicts.length ? ' · 有不同版本' : '') : '';
        indicator.title = get('draftsButton').title;
        if (missing) {
          indicator.textContent = missing + ' 份未备份';
          indicator.title = '草稿备份失败，请及时保存或下载文档';
        }
        indicator.dataset.conflict = String(Boolean(missing || conflicts.length));
      });
    }
    /** @param {string} key */
    function flushOne(key) {
      const job = pending.get(key);
      if (!job) return;
      const { file, identity, owner } = job;
      if (!guarded(store => store.put(identity, file, owned.get(owner)))) return;
      if (file.dirty) owned.set(owner, file); else owned.delete(owner);
      pending.delete(key);
    }
    function flush() {
      clearTimeout(timer);
      // A quota error on a large Topic must not prevent other drafts or
      // cleanup of a saved file. Only retry backups that actually failed.
      for (const key of pending.keys()) flushOne(key);
      if (!pending.size) failed = false;
      update();
    }
    /** @param {FileState} file */
    function changed(file) {
      if (A.state.filesMap.get(file.path) !== file) return;
      const key = JSON.stringify([A.state.root, A.state.currentBranch, file.path]);
      pending.set(key, { file: { path: file.path, current: file.current, disk: file.disk, dirty: file.dirty }, identity: scope(), owner: file });
      // A close or new keystroke can supersede a clean snapshot before the
      // debounce fires. Retire only this file's backup at the save/undo boundary.
      if (!file.dirty) flushOne(key);
      clearTimeout(timer); timer = setTimeout(flush, 350);
    }
    /** @param {Draft} draft */
    function download(draft) { A.downloadXML(draft.current, (draft.path.split('/').pop() || 'document.xml').replace(/\.(dita|xml|ditamap)$/i, '-draft.xml')); }
    // Versions of long topics usually have the same opening paragraph.
    // Show bounded source excerpts so attribute-only changes are visible too.
    /** @param {Draft} draft */
    function comparison({ base, current }) {
      const details = document.createElement('details'), summary = document.createElement('summary');
      details.className = 'draft-comparison';
      let index = 0, line = 1;
      while (index < base.length && base[index] === current[index]) {
        if (base[index] === '\n' || (base[index] === '\r' && base[index + 1] !== '\n')) line++;
        index++;
      }
      summary.textContent = '对比首处修改 · 第 ' + line + ' 行';
      details.append(summary);
      details.addEventListener('toggle', () => {
        if (details.open) details.scrollIntoView({ block: 'nearest' });
      });
      let suffix = 0;
      while (suffix < Math.min(base.length, current.length) - index && base.at(-1 - suffix) === current.at(-1 - suffix)) suffix++;
      /** @param {string} value @param {string} label */
      function excerpt(value, label) {
        const row = document.createElement('div'), name = document.createElement('span'), text = document.createElement('code');
        const start = index > 64 ? index - 32 : 0, end = Math.min(value.length, index + 112);
        const change = document.createElement('strong'), until = Math.min(end, value.length - suffix);
        name.textContent = label;
        change.textContent = value.slice(index, until);
        text.append((start ? '…' : '') + value.slice(start, index), change, value.slice(until, end) + (value.length > end ? '…' : ''));
        row.append(name, text); details.append(row);
      }
      excerpt(base, '原文'); excerpt(current, '草稿');
      return details;
    }
    function show() {
      generation++;
      flush(); get('draftList').replaceChildren(); get('draftError').textContent = '';
      const readable = guarded(store => {
        const drafts = store.list(scope());
        get('draftError').textContent = store.warnings?.length ? `${store.warnings.length} 份草稿无法读取；原始数据仍保留。` : '';
        if (!drafts.length) get('draftList').textContent = store.warnings?.length ? '没有可直接恢复的有效草稿。' : '当前仓库和分支没有待恢复草稿。';
        for (const draft of drafts) {
          const row = document.createElement('article'), title = document.createElement('strong'), time = document.createElement('small');
          row.dataset.draftId = draft.id;
          title.textContent = draft.path; time.textContent = (draft.fromCurrentWindow ? '当前窗口' : draft.schema === 1 ? '旧版草稿' : '其他窗口／较早会话') + ' · ' + new Date(draft.updatedAt).toLocaleString('zh-CN', { hour12: false }); row.append(title, time);
          const preview = document.createElement('p'); preview.className = 'muted';
          const parsed = new DOMParser().parseFromString(draft.current, 'application/xml');
          preview.textContent = (parsed.querySelector('parsererror') ? draft.current : parsed.documentElement.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160);
          row.append(preview);
          if (draft.base !== draft.current) row.append(comparison(draft));
          const recover = document.createElement('button'); recover.type = 'button'; recover.textContent = '恢复到编辑区';
          recover.addEventListener('click', async () => {
            const ticket = ++generation, workspace = A.api.token;
            const active = () => dialog.open && generation === ticket && workspace === A.api.token;
            recover.disabled = true;
            recover.textContent = '正在核对磁盘…';
            try {
              const file = await A.openFile(draft.path);
              if (!active()) return;
              if (!file) throw Error('已切换文档，请重新选择草稿');
              const response = await A.api.request('/api/file?path=' + encodeURIComponent(draft.path));
              if (!response.ok) throw new Error(await A.api.error(response));
              const freshDisk = await root.DitaBrowserFiles.readXmlResponse(response);
              if (!active()) return;
              if (A.state.activePath !== draft.path || A.state.filesMap.get(draft.path) !== file) throw Error('已切换文档，请重新选择草稿');
              if (freshDisk !== draft.base || file.disk !== draft.base || file.dirty && file.current !== draft.current) throw new Error('磁盘或编辑内容已变化。请下载草稿，与当前文档比较后合并。');
              store.adopt(scope(), draft);
              A.setFileContent(file, draft.current, { origin: 'restore' }); dialog.close();
              A.setStatus('草稿已恢复到编辑区，可撤销；点击保存后写入磁盘');
            } catch (error) {
              if (active()) get('draftError').textContent = draft.path + '：' + message(error);
            } finally {
              recover.disabled = false;
              recover.textContent = '恢复到编辑区';
            }
          });
          const save = document.createElement('button'); save.type = 'button'; save.textContent = '下载草稿'; save.addEventListener('click', () => download(draft));
          const discard = document.createElement('button'); discard.type = 'button'; discard.textContent = '丢弃'; discard.addEventListener('click', () => {
            if (!confirm('丢弃这份恢复草稿？当前磁盘文件不会改变。')) return;
            try { store.remove(scope(), draft.path, draft); show(); }
            catch (error) { get('draftError').textContent = message(error); }
          });
          row.append(recover, save, discard); get('draftList').append(row);
        }
      });
      if (!readable) get('draftError').textContent = '草稿存储无法读取，请保留当前内容并保存或下载文档。';
      else if (pending.size) {
        const unsaved = unprotectedFiles();
        if (unsaved.length) get('draftError').textContent += ' 草稿备份失败，请及时保存或下载：' + unsaved.map(({ file }) => file.path).join('、');
      }
      if (!dialog.open) dialog.showModal();
    }
    A.events.on('document:changed', changed);
    A.events.on('workspace:willChange', () => { generation++; dialog.close(); flush(); });
    A.events.on('workspace:changed', update);
    A.events.on('file:opened', () => { update(); });
    // A clean disk version may coexist with a recoverable draft from an older
    // page. Closing a tab must not cancel retries or discard older backups.
    A.events.on('file:discarded', file => {
      pending.delete(JSON.stringify([A.state.root, A.state.currentBranch, file.path]));
      guarded(store => store.remove(scope(), file.path));
    });
    A.events.on('file:closed', update);
    root.addEventListener('pagehide', flush); root.addEventListener('beforeunload', flush);
    root.addEventListener('storage', event => {
      if (event.key && !/^dita\.draft\.v[12]:/.test(event.key)) return;
      if (dialog.open) show(); else update();
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
    dialog.addEventListener('close', () => { if (!dialog.open) generation++; });
    get('draftsButton').addEventListener('click', show); get('draftClose').addEventListener('click', () => dialog.close());
    return { flush, update, show };
  }
  const api = { createDraftController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDrafts = api;
})(typeof window === 'undefined' ? globalThis : window);
