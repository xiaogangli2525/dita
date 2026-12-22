// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('../data-contracts').WorkspaceState} WorkspaceState */
  /** @typedef {import('../data-contracts').WorkspaceDirectory} Directory */
  /** @typedef {import('../data-contracts').DocumentState} DocumentState */
  /** @typedef {import('../data-contracts').MapEntry} MapEntry */
  /** @typedef {{-readonly [K in Exclude<keyof WorkspaceState,'filesMap'|'mapAuthorPaths'>]:WorkspaceState[K]}} Fields */

  /** @param {unknown} value @returns {value is Record<string,unknown>} */
  function record(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
  /** @param {unknown} value @returns {value is readonly MapEntry[]} */
  function entries(value) {
    return Array.isArray(value) && value.every(item => record(item) && typeof item.path === 'string' &&
      ['name', 'title', 'sourcePath', 'lockedTitle', 'processingRole', 'type', 'href', 'source'].every(key =>
        item[key] === undefined || typeof item[key] === 'string') &&
      (item.children === undefined || entries(item.children)));
  }
  // Only this service replaces workspace identity, document membership and Map
  // metadata. Controllers read live views and request named operations.
  /** @param {Partial<WorkspaceState>} [state] Mutable UI-only fields coexist with protected domain views. */
  function createSession(state = {}) {
    /** @type {Fields} */
    const values = { root: '', files: [], maps: [], selectedMap: '', selectedMapSourcePath: '',
      repositories: [], branches: [], currentBranch: '', capabilities: { persistence: 'filesystem', git: true },
      activePath: '', historyTargetPath: '', mode: 'visual', ...state };
    const files = new Map(state.filesMap || []);
    // Loading a chapter into the manual cache does not open a tab.
    const opened = new Set(files.keys());
    /** @param {string} path */
    function isOpen(path) { return opened.has(path); }
    let authorPaths = new Set(state.mapAuthorPaths || []);
    const { detached: copy } = typeof module !== 'undefined' ? require('../snapshot-data') : root.DitaSnapshotData;
    const readonlyMap = Object.freeze(/** @satisfies {ReadonlyMap<string,DocumentState>} */ ({ get: key => files.get(key), has: key => files.has(key),
      get size() { return files.size; }, keys: () => files.keys(), values: () => files.values(), entries: () => files.entries(),
      forEach(callback, /** @type {unknown} */ thisArg) { files.forEach((value, key) => callback.call(thisArg, value, key, readonlyMap)); },
      [Symbol.iterator]: () => files[Symbol.iterator]() }));
    const readonlyPaths = Object.freeze(/** @satisfies {ReadonlySet<string>} */ ({ has: path => authorPaths.has(path), get size() { return authorPaths.size; },
      values: () => authorPaths.values(), keys: () => authorPaths.keys(), entries: () => authorPaths.entries(),
      forEach(callback, /** @type {unknown} */ thisArg) { authorPaths.forEach(value => callback.call(thisArg, value, value, readonlyPaths)); },
      [Symbol.iterator]: () => authorPaths[Symbol.iterator]() }));
    /** @type {(keyof Fields)[]} */
    const fields = ['root', 'files', 'maps', 'selectedMap', 'selectedMapSourcePath', 'repositories', 'branches',
      'currentBranch', 'capabilities', 'activePath', 'historyTargetPath', 'mode'];
    /** @template {keyof Fields} K @param {K} key */
    function cloneField(key) { values[key] = copy(values[key]); }
    for (const key of fields) {
      cloneField(key);
      Object.defineProperty(state, key, { enumerable: true, configurable: false, get: () => values[key] });
    }
    Object.defineProperties(state, { filesMap: { enumerable: true, get: () => readonlyMap },
      mapAuthorPaths: { enumerable: true, get: () => readonlyPaths } });
    function defaultMap(preferred = '') {
      return values.maps.find(map => map.path === preferred)?.path || values.maps.find(map =>
        map.path.split('/').pop()?.replace(/\.ditamap$/i, '') === values.currentBranch)?.path || values.maps[0]?.path || '';
    }
    /** @param {unknown} result @returns {asserts result is Directory} */
    function assertDirectory(result) {
      if (!record(result) || typeof result.root !== 'string' || typeof result.workspaceToken !== 'string' || !result.workspaceToken ||
          !entries(result.files) || !entries(result.maps) ||
          result.currentBranch !== undefined && typeof result.currentBranch !== 'string' ||
          result.branches !== undefined && (!Array.isArray(result.branches) || result.branches.some(item =>
            !record(item) || typeof item.name !== 'string' || item.commit !== undefined && typeof item.commit !== 'string')) ||
          result.capabilities !== undefined && (!record(result.capabilities) || typeof result.capabilities.persistence !== 'string' || typeof result.capabilities.git !== 'boolean' ||
            [result.capabilities.pdf, result.capabilities.remoteGit, result.capabilities.gitWrites].some(flag => flag !== undefined && typeof flag !== 'boolean'))) {
        throw Error('工作区响应无效，当前编辑内容已保留');
      }
    }
    /** @param {unknown} result @returns {Directory} */
    function validateWorkspace(result) {
      assertDirectory(result);
      return result;
    }
    /** @param {Directory} result */
    function updateDirectory(result, preserve = false) {
      const previous = values.selectedMap;
      values.root = result.root; values.files = copy(result.files);
      // A directory refresh reads disk. Keep a dirty Map's last valid projection
      // until its own guarded source resolver publishes a newer one.
      values.maps = copy(result.maps.map(map => preserve && files.get(map.path)?.dirty ?
        values.maps.find(item => item.path === map.path) || map : map));
      values.currentBranch = result.currentBranch ?? (preserve ? values.currentBranch : '');
      values.branches = copy(result.branches ?? (preserve ? values.branches : []));
      values.capabilities = copy(result.capabilities ?? (preserve ? values.capabilities : { persistence: 'filesystem', git: true }));
      values.selectedMap = defaultMap(preserve ? previous : '');
      if (!preserve || values.selectedMap !== previous) values.selectedMapSourcePath = '';
    }
    /** @param {unknown} result */
    function replaceWorkspace(result) {
      assertDirectory(result); updateDirectory(result);
      files.clear(); opened.clear(); authorPaths = new Set(); values.activePath = ''; values.historyTargetPath = '';
    }
    /** @param {DocumentState} file @returns {DocumentState} */
    function registerDocument(file) {
      if (!file || typeof file.path !== 'string' || !file.path || typeof file.current !== 'string') throw TypeError('文档记录无效');
      const existing = files.get(file.path);
      if (existing) return existing;
      files.set(file.path, file);
      return file;
    }
    /** @param {string} path */
    function closeDocument(path) {
      files.delete(path); opened.delete(path); authorPaths.delete(path);
      if (values.activePath === path) {
        let pending = '';
        if (/\.ditamap$/i.test(path)) {
          const otherManual = [...opened].some(name => /\.ditamap$/i.test(name));
          for (const name of authorPaths) {
            if (files.get(name)?.dirty) {
              opened.add(name);
              if (!pending || name === values.historyTargetPath) pending = name;
            } else if (!otherManual && !opened.has(name)) files.delete(name);
          }
          authorPaths.clear();
        }
        // A background manual may already have been closed while another
        // tab was active. Its unsaved buffers must remain reachable too.
        for (const file of files.values()) if (file.dirty && !opened.has(file.path)) opened.add(file.path);
        values.activePath = pending || [...opened].pop() || '';
        values.historyTargetPath = values.activePath;
      } else if (values.historyTargetPath === path) values.historyTargetPath = values.activePath;
    }
    /** @param {string} path */
    function activateDocument(path) {
      if (!files.has(path)) throw Error('文档尚未加载：' + path);
      opened.delete(path); opened.add(path);
      values.activePath = path; values.historyTargetPath = path;
    }
    /** @param {MapEntry} map */
    function upsertMap(map) {
      if (!map || typeof map.path !== 'string') throw TypeError('Map 路径无效');
      const index = values.maps.findIndex(item => item.path === map.path), maps = [...values.maps];
      if (index < 0) maps.push(copy(map)); else maps[index] = copy(map);
      values.maps = Object.freeze(maps);
    }
    return Object.freeze({ validateWorkspace, replaceWorkspace,
      refreshDirectory(/** @type {unknown} */ result) { assertDirectory(result); updateDirectory(result, true); },
      isOpen, registerDocument, closeDocument, activateDocument, upsertMap,
      updateMapTitle(/** @type {string} */ path, /** @type {string} */ title) { const map = values.maps.find(item => item.path === path); if (map) upsertMap({ ...map, title }); },
      ensureFile(/** @type {MapEntry} */ entry) { if (!values.files.some(file => file.path === entry.path)) values.files = copy([...values.files, entry]); },
      setRepositories(/** @type {WorkspaceState['repositories']} */ repositories) { if (!Array.isArray(repositories) || repositories.some(item => !item || typeof item.path !== 'string' || typeof item.name !== 'string')) throw TypeError('仓库列表无效'); values.repositories = copy(repositories); },
      selectMap(/** @type {string} */ path) { if (path && !values.maps.some(map => map.path === path)) throw Error('手册不存在：' + path); values.selectedMap = path; values.selectedMapSourcePath = ''; },
      selectMapSource(/** @type {string} */ path) { values.selectedMapSourcePath = path; },
      setHistoryTarget(/** @type {string} */ path) { if (path && !files.has(path)) throw Error('历史目标尚未加载：' + path); values.historyTargetPath = path; },
      setAuthorPaths(/** @type {Iterable<string>} */ paths) { authorPaths = new Set(paths); },
      setMode(/** @type {WorkspaceState['mode']} */ mode) { if (!['visual', 'editor', 'preview', 'review'].includes(mode)) throw TypeError('编辑模式无效'); values.mode = mode; }
    });
  }
  const api = { createSession };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaWorkspaceSession = api;
})(typeof window === 'undefined' ? globalThis : window);
