// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('./data-contracts').XmlSourceElement} XmlNode
   * @typedef {import('./data-contracts').EditorMode} Mode
   * @typedef {{active:string,path:string,mode:Mode,scroll:number,workspace:string,bookmark?:unknown}} Position
   * @param {{state:Pick<import('./data-contracts').WorkspaceState,'activePath'|'mode'|'filesMap'>,
   * dom:{visualEditor:HTMLElement},api:{token:string}, events:{on(name:string,fn:()=>void):void},
   * setMode(mode:Mode):void, setStatus(message:string,error?:boolean):void,openFile(path:string,options:{preserveFootnotesScope:boolean}):Promise<unknown>,
   * authorSelection:{blockOf(node:Text):Element|null,PROTECTED:string,bookmark(surface:HTMLElement):unknown,restore(surface:HTMLElement,bookmark:unknown):void,
   * focus(surface:HTMLElement,path:string,start:number,end:number):void}}} A */
  function createController(A) {
    /** @type {Position|null} */
    let previous = null;
    /** @type {Position|null} */
    let lastWriting = null;
    const button = /** @type {HTMLButtonElement} */ (document.getElementById('returnWritingPosition'));
    /** @param {string} path */
    function surface(path) { return A.state.activePath === path ? A.dom.visualEditor : Array.from(/** @type {NodeListOf<HTMLElement>} */ (A.dom.visualEditor.querySelectorAll('.map-topic-surface'))).find(node => node.dataset.mapTopicPath === path); }
    function record() {
      const selected = root.getSelection(), node = selected?.anchorNode, element = node instanceof Element ? node : node?.parentElement;
      if (!node || !A.dom.visualEditor.contains(node)) return;
      const current = /** @type {HTMLElement|null} */ (element?.closest('.map-topic-surface')) || A.dom.visualEditor;
      lastWriting = { active: A.state.activePath, mode: A.state.mode, path: current.dataset.mapTopicPath || A.state.activePath, bookmark: A.authorSelection.bookmark(current), scroll: A.dom.visualEditor.scrollTop, workspace: A.api.token };
    }
    document.addEventListener('selectionchange', record);
    function remember() {
      record();
      previous = lastWriting && lastWriting.workspace === A.api.token && lastWriting.active === A.state.activePath ? lastWriting : { active: A.state.activePath, path: A.state.activePath, mode: A.state.mode, scroll: A.dom.visualEditor.scrollTop, workspace: A.api.token };
      button.hidden = !previous.active;
    }
    /** @param {string} path @param {string} [expectedSource] */
    async function prepare(path, expectedSource) {
      const workspace = A.api.token; remember();
      if (!surface(path) || !['visual', 'preview'].includes(A.state.mode)) { await A.openFile(path, { preserveFootnotesScope: true }); A.setMode('visual'); }
      if (workspace !== A.api.token) throw new Error('工作区已切换');
      const file = A.state.filesMap.get(path), target = surface(path);
      if (!file || !target || target.ditaSourceContent !== file.current || expectedSource !== undefined && expectedSource !== file.current) throw new Error('正文已变化，请刷新后重新定位');
      return { file, target };
    }
    /** @type {Element|null} */
    let located = null;
    function clearHighlight() {
      located?.classList.remove('footnote-located');
      located = null;
      root.CSS?.highlights?.delete('dita-evidence');
    }
    /** @param {Element} node @param {string} [quote] @param {Range|null} [exact] */
    function highlight(node, quote, exact) {
      clearHighlight();
      located = node;
      node.classList.add('footnote-located');
      node.scrollIntoView({ block: 'center', behavior: 'smooth' });
      // Paint a range without altering the editable DOM or the user's selection.
      // Repeated quotes and protected markup keep only the block indicator.
      if (!quote || !(node instanceof HTMLElement) || !root.CSS?.highlights || !root.Highlight) return;
      if (exact) {
        root.CSS.highlights.set('dita-evidence', new root.Highlight(exact));
        return;
      }
      const text = node.textContent || '';
      if (!text.includes(quote) || text.indexOf(quote) !== text.lastIndexOf(quote)) return;
      const { matches } = root.DitaEditorFind.collectMatches(node, quote, true, A.authorSelection);
      if (matches.length === 1) root.CSS.highlights.set('dita-evidence', new root.Highlight(matches[0].range));
    }
    /** @param {string} path @param {string} xmlPath @param {string} [expectedSource] @param {string} [quote]
     * @param {import('./data-contracts').XmlSourceRange} [span] */
    async function node(path, xmlPath, expectedSource, quote, span) {
      const { target } = await prepare(path, expectedSource), match = Array.from(target.querySelectorAll('*')).find(item => item.ditaSourcePath === xmlPath);
      if (!match) throw new Error('此内容未显示在正文中，可使用源码定位');
      const range = span && expectedSource && match instanceof HTMLElement ? root.DitaTextProjection.domRange(expectedSource, match, span) : null;
      const protectedText = range?.startContainer.parentElement?.closest(A.authorSelection.PROTECTED);
      highlight(match.closest('p,td,th,li') || match, quote, protectedText ? null : range);
      A.setStatus('已定位正文 · ' + path);
    }
    /** @param {string} path @param {number} start @param {number} end @param {string} expected */
    async function hit(path, start, end, expected) {
      const { file, target } = await prepare(path);
      if (file.current.slice(start, end) !== expected) throw new Error('正文已变化，请重新搜索');
      const tree = root.DitaXmlSource.inspectSource(file.current);
      /** @type {{item:XmlNode,xmlPath:string}[]} */
      const candidates = [];
      /** @param {XmlNode} item @param {string} xmlPath */
      function visit(item, xmlPath) {
        if (item.start > start || (item.close?.end ?? item.end) < start) return;
        if (item.kind === 'element') { candidates.push({ item, xmlPath }); item.children.filter(child => child.kind === 'element').forEach((child, index) => visit(child, xmlPath ? xmlPath + '/' + index : String(index))); }
      }
      visit(tree, '');
      const chosen = candidates.reverse().map(candidate => ({ ...candidate, node: Array.from(target.querySelectorAll('*')).find(node => node.ditaSourcePath === candidate.xmlPath) })).find(candidate => candidate.node);
      if (!chosen?.node) throw new Error('此内容未显示在正文中，可使用源码定位');
      highlight(chosen.node);
      const prefix = file.current.slice(chosen.item.end, start), wanted = root.DitaManualCore.decode(expected.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ');
      const offset = root.DitaManualCore.decode(prefix.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').length;
      if (wanted && chosen.node.textContent?.slice(offset, offset + wanted.length) === wanted) A.authorSelection.focus(target, chosen.xmlPath, offset, offset + wanted.length);
      A.setStatus('已定位正文 · ' + path);
    }
    button.addEventListener('click', async () => {
      const saved = previous; if (!saved || saved.workspace !== A.api.token) return;
      try {
        if (A.state.activePath !== saved.active) await A.openFile(saved.active, { preserveFootnotesScope: true });
        if (A.state.mode !== saved.mode) A.setMode(saved.mode);
        // Map loading is asynchronous. Wait for its source surface to mount.
        for (let i = 0; i < 50 && !surface(saved.path); i++) await new Promise(resolve => setTimeout(resolve, 20));
        if (saved.workspace !== A.api.token) return;
        const target = surface(saved.path);
        if (!target) throw Error('未找到原编写位置，请重新打开章节');
        clearHighlight();
        A.authorSelection.restore(target, saved.bookmark); A.dom.visualEditor.scrollTop = saved.scroll; previous = null; button.hidden = true;
      } catch (error) { A.setStatus((error instanceof Error ? error.message : String(error)), true); }
    });
    A.events.on('document:changed', clearHighlight);
    A.events.on('file:opened', clearHighlight);
    A.events.on('workspace:willChange', () => { clearHighlight(); previous = lastWriting = null; button.hidden = true; });
    return { node, hit, remember, clearHighlight };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaBodyNavigation = api;
})(typeof window === 'undefined' ? globalThis : window);
