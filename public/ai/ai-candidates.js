// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('../data-contracts').ManualSnapshot} Snapshot
   * @typedef {{path:string,source:string,title?:string,conditions?:readonly string[],xmlPath?:string,text:string}} Candidate
   * @param {HTMLElement} list */
  function createView(list) {
    /** @type {WeakMap<Snapshot,{map:ReturnType<typeof DitaAiScanCore.mapScopes>,notes:Map<string,ReturnType<typeof DitaAiScanCore.noteScopes>>}>} */
    const scopeCache = new WeakMap();
    /** @param {Candidate} hit @param {Snapshot|null} manual */
    function candidateLabel(hit, manual) {
      const conditions = new Set(hit.conditions);
      if (manual) {
        const scan = root.DitaAiScanCore;
        let cache = scopeCache.get(manual);
        if (!cache) {
          cache = { map: scan.mapScopes(manual.map), notes: new Map() };
          scopeCache.set(manual, cache);
        }
        const variants = [...(cache.map.get(hit.path) || [])];
        if (variants.some(Boolean)) conditions.add('目录引用 · ' + variants.map(v => v || '无条件').join(' 或 '));
        if (!cache.notes.has(hit.path)) cache.notes.set(hit.path, scan.noteScopes({ path: hit.path, current: hit.source }, manual.noteRules?.config));
        for (const [path, label] of cache.notes.get(hit.path) || []) {
          if (hit.xmlPath === path || hit.xmlPath?.startsWith(path + '/') || path.startsWith(hit.xmlPath + '/')) conditions.add(label);
        }
      }
      return [hit.title, hit.path, [...conditions].join(' / ') || '片段未声明条件'].filter(Boolean).join(' · ');
    }
    function clear() { list.replaceChildren(); }
    /** @template {Candidate} T
     * @param {readonly T[]} hits @param {Snapshot|null} manual @param {(hit:T)=>void} choose @param {string} [instruction] */
    function show(hits, manual, choose, instruction = '') {
      clear();
      if (!hits.length) return;
      if (instruction) {
        const prompt = document.createElement('p');
        prompt.className = 'ai-candidate-request';
        prompt.textContent = '本轮要求 · ' + instruction;
        list.append(prompt);
      }
      let offset = 0;
      const more = document.createElement('button');
      more.type = 'button';
      function append() {
        more.remove();
        const end = Math.min(hits.length, offset + (instruction ? 8 : 30));
        const first = offset;
        for (; offset < end; offset++) {
          const hit = hits[offset];
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'ai-candidate';
          const title = document.createElement('strong'), excerpt = document.createElement('span');
          title.textContent = candidateLabel(hit, manual);
          excerpt.textContent = hit.text.slice(0, 240);
          button.append(title, excerpt);
          button.addEventListener('click', () => { if (list.contains(button)) choose(hit); });
          list.append(button);
          if (first && offset === first) button.focus();
        }
        if (offset < hits.length) {
          more.textContent = '显示更多章节（剩余 ' + (hits.length - offset) + ' 章）';
          list.append(more);
        }
      }
      more.addEventListener('click', append);
      append();
      list.scrollTop = 0;
    }
    return { clear, show };
  }
  const api = { createView };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiCandidates = api;
})(typeof window === 'undefined' ? globalThis : window);
