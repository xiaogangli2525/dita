// @ts-check
'use strict';
(function (root) {
  /** @param {number} delay @param {AbortSignal} [signal] @returns {Promise<void>} */
  function waitForSlot(delay, signal) {
    return new Promise(resolve => {
      const timer = setTimeout(finish, delay);
      function finish() {
        clearTimeout(timer);
        signal?.removeEventListener('abort', finish);
        resolve();
      }
      if (signal?.aborted) finish();
      else signal?.addEventListener('abort', finish, { once: true });
    });
  }

  /** @param {Pick<import('./knowledge-contracts').CapturePorts,'api'|'ditaCore'> & {
   * state:Pick<import('../data-contracts').WorkspaceState,'root'|'filesMap'>}} A */
  function createBatchCapture(A) {
    /** @param {import('./knowledge-contracts').KnowledgeRecipe} recipe @param {string} model @param {AbortSignal} [signal] */
    async function collect(recipe, model, signal) {
      const workspace = A.api.token;
      /** @param {'capture'|'verify'} endpoint @param {object} body */
      async function post(endpoint, body) {
        const payload = JSON.stringify(body);
        // Cancelled server work can still occupy a slot when the next batch starts.
        // Retry only admission failures for these two read-only requests.
        for (let attempt = 0; ; attempt++) {
          if (signal?.aborted) throw Error('已取消核对');
          if (workspace !== A.api.token) throw Error('工作区已切换，请重新核对');
          const response = await A.api.request('/api/knowledge/' + endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload, signal });
          if (response.status === 429 && attempt < 3) {
            await response.text();
            await waitForSlot(80 * 2 ** attempt, signal);
            continue;
          }
          if (endpoint === 'capture' && response.status === 422) {
            const details = await response.json();
            throw Object.assign(Error(details.error), { noteIssues: details.noteIssues });
          }
          if (!response.ok) throw Error(await A.api.error(response));
          return response.json();
        }
      }
      /** @type {import('./knowledge-contracts').KnowledgeBundle} */
      const bundle = await post('capture', { ...recipe, model });
      const { snapshot, texts, assets } = root.DitaKnowledgeSourceData.hydrate(bundle);
      function current() {
        if (signal?.aborted || workspace !== A.api.token) return false;
        if (recipe.revision || A.state.root !== snapshot.root) return true;
        for (const [path, text] of texts) { const file = A.state.filesMap.get(path); if (file && (file.dirty || file.current !== text)) return false; }
        return true;
      }
      if (!current()) throw Error('此手册有未保存或变化的编辑内容，请先保存后重新核对');
      /** @type {import('./knowledge-contracts').CapturePorts} */
      const isolated = {
        ditaCore: A.ditaCore, manual: { ...root.DitaManualDomain, capture: async () => snapshot, current,
          verifyRules: async () => { if (!current()) throw Error('编辑内容已变化，请重新核对'); } },
        api: { token: snapshot.workspace, error: A.api.error, async request(url) {
          const parsed = new URL(url, 'http://snapshot.invalid'), path = parsed.searchParams.get('path') || '';
          if (parsed.pathname === '/api/provenance') return Response.json(bundle.provenance);
          if (parsed.pathname === '/api/file' && texts.has(path)) return new Response(texts.get(path));
          const asset = assets.get(path);
          if (parsed.pathname === '/api/asset' && asset !== undefined) {
            const bytes = Uint8Array.from(atob(asset), char => char.charCodeAt(0));
            return new Response(bytes, { headers: { 'content-type': /\.svg$/i.test(path) ? 'image/svg+xml' : 'image/' + path.split('.').pop() } });
          }
          return Response.json({ error: '发布快照未包含文件：' + path }, { status: 404 });
        } }
      };
      const result = await root.DitaKnowledgeCapture.createCapture(isolated).collect(recipe.path, { model, version: recipe.version, filterPath: recipe.filterPath, prefixes: recipe.prefixes, previous: recipe.previous }, signal);
      async function verify() {
        if (!current()) throw Error('编辑内容已变化，请保存后重新核对');
        await post('verify', bundle.receipt);
        if (!current()) throw Error('编辑内容已变化，请重新核对');
      }
      // The batch controller verifies every receipt after all captures have finished.
      const part = { ...result.part, source: { ...result.part.source, revision: recipe.revision || '', assets: bundle.receipt.files.filter(file => assets.has(file.path)) } };
      return { part, current, verify };
    }
    return { collect };
  }
  const api = { createBatchCapture };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeBatch = api;
})(typeof window === 'undefined' ? globalThis : window);
