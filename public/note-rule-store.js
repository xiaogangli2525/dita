// @ts-check
'use strict';
(function(root){
  const rulesCore = typeof module !== 'undefined' ? require('./note-rules-core') : root.DitaNoteRulesCore;
  /** @typedef {import('./data-contracts').NoteRulesSnapshot} Snapshot */
  /** @param {unknown} value @returns {Snapshot} */
  function snapshot(value) {
    if (!value || typeof value !== 'object' || !('config' in value) || !('expectedContent' in value) ||
        value.expectedContent !== null && typeof value.expectedContent !== 'string') throw Error('注脚规则响应无效，请重新读取');
    const { rules } = rulesCore.validate(value.config);
    return { config: {schema:1, rules}, expectedContent: value.expectedContent, supported: true,
      ...('error' in value && typeof value.error === 'string' ? {error:value.error} : {}) };
  }
  /** @param {{api:import('./contracts').WorkspaceApi,events:{on(name:string,fn:()=>void):unknown,emit(name:string):void}}} A */
  function createController(A) {
    /** @type {string|null} */
    let currentContent = null;
    let generation = 0, readSequence = 0;
    A.events.on('workspace:willChange', () => { generation++; currentContent = null; });

    /** @param {RequestInit} [options] @returns {Promise<Snapshot>} */
    async function request(options) {
      const token = A.api.token, epoch = generation;
      function ensureCurrent() {
        if (token !== A.api.token || epoch !== generation) throw Error('工作区已切换，请重新打开规则');
      }
      const response = await A.api.request('/api/note-rules', options);
      ensureCurrent();
      if (!options && response.status === 404) return { config: {schema:1, rules:[]}, expectedContent:null, supported:false };
      if (!response.ok) throw Error(await A.api.error(response));
      const data = await response.json();
      ensureCurrent();
      const result = snapshot(data);
      if (options) {
        readSequence++;
        currentContent = result.expectedContent;
        A.events.emit('note-rules:changed');
      }
      return result;
    }
    async function read() {
      const ticket = ++readSequence, epoch = generation;
      const result = await request();
      if (epoch !== generation) throw Error('工作区已切换，请重新打开规则');
      if (ticket === readSequence) currentContent = result.expectedContent;
      return result;
    }
    /** @param {Snapshot['config']} config @param {string|null} expectedContent */
    async function save(config, expectedContent) {
      return request({
        method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ config: rulesCore.validate(config), expectedContent })
      });
    }
    /** @param {Snapshot|null} s */
    function current(s) { return !s || !s.supported || s.expectedContent === currentContent; }
    /** @param {Snapshot|null} s */
    async function verify(s) {
      if (!s) return;
      const latest = await read();
      if (latest.error) throw Error(latest.error);
      if (latest.expectedContent !== s.expectedContent || latest.supported !== s.supported) throw Error('导出注脚规则已变化，请重新打开交付设置');
    }
    return { read, save, current, verify };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaNoteRuleStore = api;
})(typeof window === 'undefined' ? globalThis : window);
