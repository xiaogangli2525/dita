// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('./data-contracts').MapEntry} Entry
   * @typedef {import('./data-contracts').DocumentState} FileState
   * @param {{state:import('./data-contracts').WorkspaceState,api:import('./contracts').WorkspaceApi,
   * session:{selectMap(path:string):void,selectMapSource(path:string):void,upsertMap(entry:Entry):void,setHistoryTarget(path:string):void},
   * dom:{mapPicker:HTMLElement,tree:HTMLElement,search:HTMLInputElement} & Record<'moveMapUpButton'|'moveMapDownButton'|'promoteMapButton'|'demoteMapButton'|'removeMapButton'|'addTopicrefButton'|'addTopicheadButton',HTMLButtonElement>,
   * setStatus(message:string,error?:boolean):void, setFileContent(file:FileState,text:string):void,
   * openFile(path:string):Promise<unknown>,events:{on(name:string,fn:()=>void):void}}} A
   * @param {{ensureMapAuthorFile(path:string):Promise<FileState>,renderTabs():void,documentLabel(file:FileState):string}} views */
  function createMapController(A, { ensureMapAuthorFile, renderTabs, documentLabel }) {
    const { state, session, dom, setStatus, setFileContent, openFile } = A;
    const fetch = A.api.request, responseError = A.api.error;
    let operationGeneration = 0, busy = false;
    // A new map snapshot owns new entries. Reordering an old path cannot fold a different chapter.
    /** @type {WeakSet<Entry>} */
    const collapsed = new WeakSet();
    A.events.on('workspace:willChange', () => { operationGeneration++; busy = false; });
function renderMapPicker() {
  dom.mapPicker.replaceChildren();
  const label = document.createElement('div');
  label.className = 'map-label';
  const heading = document.createElement('div'), caption = document.createElement('label');
  heading.className = 'map-picker-heading'; caption.htmlFor = 'mapSelect'; caption.textContent = '当前手册';
  const select = document.createElement('select');
  select.id = 'mapSelect';
  for (const map of state.maps) {
    const option = document.createElement('option');
    option.value = map.path;
    const title = map.title?.trim() || map.name || map.path;
    const duplicates = state.maps.filter(m => (m.title?.trim() || m.name) === (map.title?.trim() || map.name));
    option.textContent = duplicates.length > 1 ? title + '（' + map.name + '）' : title;
    select.append(option);
  }
  select.value = state.selectedMap;
  const describeSelection = () => { select.title = select.selectedOptions[0]?.textContent || ''; };
  describeSelection();
  select.addEventListener('change', () => {
    describeSelection();
    operationGeneration++; busy = false;
    session.selectMap(select.value);
    if (!state.activePath) renderTabs();
    updateTree();
  });
  const openButton = document.createElement('button');
  openButton.type = 'button';
  openButton.className = 'map-open-author';
  openButton.textContent = '打开全文';
  openButton.title = '在 Author 编辑区打开整个 DITA Map';
  openButton.disabled=!state.maps.length;
  openButton.addEventListener('click', () => { Promise.resolve(openFile(select.value)).catch(error=>setStatus(error.message,true)); });
  heading.append(caption, openButton);
  label.append(heading, select);
  dom.mapPicker.append(label);
}

// Search temporarily reveals matching branches without changing the user's folds.
/** @param {Entry} entry @param {HTMLButtonElement} button @param {HTMLElement[]} children
 * @param {boolean} filtering @param {number} id */
function branch(entry, button, children, filtering, id) {
  const group = document.createElement('div'), row = document.createElement('div');
  const toggle = document.createElement('button'), body = document.createElement('div');
  group.className = 'map-branch';
  row.className = 'map-branch-row';
  toggle.type = 'button';
  toggle.className = 'map-disclosure';
  body.id = 'map-children-' + id;
  body.className = 'children';
  body.append(...children);
  toggle.setAttribute('aria-controls', body.id);
  const label = button.textContent;
  /** @param {boolean} folded */
  function display(folded) {
    body.hidden = folded;
    toggle.setAttribute('aria-expanded', String(!folded));
    toggle.title = (folded ? '展开 ' : '折叠 ') + label;
    toggle.setAttribute('aria-label', toggle.title);
  }
  display(!filtering && collapsed.has(entry));
  toggle.addEventListener('click', () => {
    display(!body.hidden);
    if (filtering) return;
    if (body.hidden) collapsed.add(entry);
    else collapsed.delete(entry);
  });
  row.append(toggle, button);
  group.append(row, body);
  return group;
}

dom.tree.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || !(event.target instanceof HTMLButtonElement)) return;
  const current = event.target;
  const row = current.closest('.map-branch-row');
  const toggle = row?.querySelector('button.map-disclosure');
  /** @param {Element|null|undefined} group */
  function focusNode(group) {
    const button = group?.querySelector('button.map-node');
    if (button instanceof HTMLButtonElement) button.focus();
  }
  if (event.key === 'ArrowRight') {
    if (!(toggle instanceof HTMLButtonElement)) return;
    if (toggle.getAttribute('aria-expanded') === 'false') toggle.click();
    else focusNode(row?.nextElementSibling);
  } else if (event.key === 'ArrowLeft') {
    if (toggle instanceof HTMLButtonElement && toggle.getAttribute('aria-expanded') === 'true') toggle.click();
    else focusNode(current.closest('.children')?.previousElementSibling);
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    const visible = Array.from(dom.tree.querySelectorAll('button.map-node')).filter(item => !item.closest('[hidden]'));
    const index = visible.indexOf(row?.querySelector('button.map-node') || current);
    const next = visible[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next instanceof HTMLButtonElement) next.focus();
  } else return;
  event.preventDefault();
});

/** @param {readonly Entry[]} nodes */
function renderTree(nodes, filter = '') {
  /** @type {HTMLElement[]} */
  const result = [];
  const term = filter.trim().toLowerCase();
  const highlight = term && new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
  let branchId = 0;
  /** @type {Map<string,string>} */
  const titles = new Map();
  /** @param {readonly Entry[]} nodes */
  function index(nodes) {
    for (const node of nodes || []) {
      if (node.type === 'file' && node.title) titles.set(node.path, node.title);
      if (node.children) index(node.children);
    }
  }
  index(state.files);
  const containerLabels = new Map([['frontmatter', '前置章节'], ['backmatter', '后置章节'], ['booklists', '目录']]);

  /** @param {readonly Entry[]} items @param {boolean} [parentMatched] @param {HTMLElement[]} [output] @returns {HTMLElement[]} */
  function walk(items, parentMatched = false, output = result) {
    for (const node of Array.from(items || [])) {
      const file = state.filesMap.get(node.path);
      const title = file ? documentLabel(file)
        : titles.get(node.path) || (node.type === 'container' ? containerLabels.get(node.title || '') : '') || node.title || node.name || '';
      const matched = !term || title.toLowerCase().includes(term) || node.path?.toLowerCase().includes(term);
      const children = node.children ? walk(node.children, parentMatched || matched, []) : [];
      if (!matched && !parentMatched && !children.length) continue;
      const nodeButton = document.createElement('button');
      nodeButton.type = 'button';
      nodeButton.className = 'map-node';
      nodeButton.dataset.sourcePath = node.sourcePath || '';
      const text = document.createElement('span');
      text.className = 'map-node-label';
      const match = highlight && highlight.exec(title);
      if (match) {
        const mark = document.createElement('mark');
        mark.textContent = match[0];
        text.append(title.slice(0, match.index), mark, title.slice(match.index + match[0].length));
      } else text.textContent = title;
      nodeButton.append(text);
      nodeButton.title = node.path && node.path !== title ? title + '\n' + node.path : title;
      nodeButton.dataset.path = node.path || '';
      nodeButton.dataset.kind = node.type || '';
      if (node.children?.length) nodeButton.classList.add('map-node-parent');
      nodeButton.addEventListener('click', () => {
        session.selectMapSource(node.sourcePath || '');
        if (node.type === 'file') Promise.resolve(openFile(node.path)).catch(error=>setStatus(error.message,true));
        else syncSelection();
      });
      output.push(children.length ? branch(node, nodeButton, children, Boolean(term), ++branchId) : nodeButton);
    }
    return output;
  }

  return walk(nodes);
}

function updateTree(filter = dom.search.value) {
  const searched = Boolean(filter && filter.trim()) && !state.selectedMap;
  const source = searched ? state.files : (state.maps.find(map => map.path === state.selectedMap)?.children || state.files);
  dom.tree.replaceChildren(...renderTree(source, filter));
  if (!dom.tree.childElementCount) {
    const empty = document.createElement('p'); empty.className = 'sidebar-empty'; empty.setAttribute('role', 'status');
    empty.textContent = filter.trim() ? '没有匹配的文档，试试标题或文件路径。' : state.selectedMap ? '当前手册暂无章节，可在目录结构工具中添加引用。' : '暂无文档，可新建文档或加载文档库。';
    dom.tree.append(empty);
  }
  syncSelection();
}

function syncSelection() {
  for (const button of dom.tree.querySelectorAll('button.map-node')) {
    if (!(button instanceof HTMLButtonElement)) continue;
    const selected = state.selectedMapSourcePath ? button.dataset.sourcePath === state.selectedMapSourcePath : Boolean(state.activePath && button.dataset.path === state.activePath);
    button.classList.toggle('selected', selected);
    if (state.activePath && button.dataset.path === state.activePath) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    if (selected && !button.closest('.children[hidden]')) button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  updateMapToolbar();
}

function updateMapToolbar() {
  const hasMap = Boolean(state.selectedMap);
  const hasSelection = hasMap && state.selectedMapSourcePath !== '';
  for (const button of [dom.moveMapUpButton, dom.moveMapDownButton, dom.promoteMapButton, dom.demoteMapButton, dom.removeMapButton, dom.addTopicrefButton]) {
    button.disabled = busy || !hasSelection;
  }
  dom.addTopicheadButton.disabled = busy || !hasMap;
}

/** @param {string} operation @param {{sourcePath?:string,href?:string,title?:string}} [details] */
async function applyMapOperation(operation, details = {}) {
  if (!state.selectedMap || busy) return null;
  const mapPath = state.selectedMap, workspace = A.api.token, sourcePath = details.sourcePath !== undefined ? details.sourcePath : state.selectedMapSourcePath;
  const generation = ++operationGeneration; busy = true; updateMapToolbar();
  const current = () => generation === operationGeneration && workspace === A.api.token && mapPath === state.selectedMap;
  try {
    const file = await ensureMapAuthorFile(mapPath);
    if (!current()) return null;
    const before = file.current;
    const response = await fetch('/api/map/operation', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: mapPath, content: before, operation,
        ...details, sourcePath })
    });
    if (!response.ok) throw new Error(await responseError(response));
    /** @type {{map:Entry,content:string,selectedSourcePath?:string}} */
    const result = await response.json();
    if (!current()) return null;
    if (file.current !== before) throw new Error('Map 已修改，请重新执行结构操作');
    session.upsertMap(result.map);
    setFileContent(file, result.content);
    if (state.activePath !== mapPath) await openFile(mapPath);
    session.setHistoryTarget(mapPath);
    session.selectMapSource(result.selectedSourcePath || '');
    updateTree('');
    renderTabs();
    setStatus('Map 结构已更新；可撤销，按 Ctrl/Cmd+S 保存');
    return result;
  } catch (error) {
    if (current()) setStatus(`Map 结构操作失败：${(error instanceof Error ? error.message : String(error))}`, true);
    return null;
  } finally { if (generation === operationGeneration) { busy = false; updateMapToolbar(); } }
}

function promptMapTarget() {
  const input = prompt('请输入要添加的 DITA 文件路径（相对当前 Map）：');
  if (input === null) return '';
  const value = input.trim();
  if (!value) return '';
  if (!/\.dita$/i.test(value)) {
    setStatus('Map 引用必须指向 .dita 文件', true);
    return '';
  }
  return value;
}


    return { renderPicker: renderMapPicker, updateTree, applyOperation: applyMapOperation, promptTarget: promptMapTarget };
  }
  const api = { createMapController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaMapController = api;
})(typeof window === 'undefined' ? globalThis : window);
