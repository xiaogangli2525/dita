// @ts-check
'use strict';
(function (root) {
  /** @typedef {Partial<import('./ai-contracts').AiConfiguration> & {editable?:boolean, persisted?:boolean, allowHttp?:boolean, noAuth?:boolean}} Config */
  /** @template {HTMLElement} T @param {string} id @param {{new():T}} type @returns {T} */
  function field(id, type) {
    const node = document.getElementById(id);
    if (!(node instanceof type)) throw Error('模型设置控件不可用 ' + id);
    return node;
  }
  /** @param {{api:Pick<import('../contracts').WorkspaceApi,'request'|'error'>, events:{on(name:string,handler:()=>void):unknown},
   * changed:(value:Config)=>void, pending:()=>void}} options */
  function createController({ api, events, changed, pending }) {
    const dialog = field('aiConnectionDialog', HTMLDialogElement);
    const settings = field('aiConnectionFields', HTMLFieldSetElement), hint = field('aiConnectionHint', HTMLElement);
    const base = field('aiBaseUrl', HTMLInputElement), model = field('aiConnectionModel', HTMLInputElement);
    const key = field('aiKey', HTMLInputElement), http = field('aiAllowHttp', HTMLInputElement), noAuth = field('aiNoAuth', HTMLInputElement);
    const done = field('aiConnectionClose', HTMLButtonElement), submit = field('aiConnectionSave', HTMLButtonElement);
    /** @type {Config|null} */
    let config = null;
    /** @type {HTMLElement|null} */
    let opener = null;
    let saving = false, generation = 0;
    /** @param {Config} value */
    function sync(value) { config = value; }
    /** @param {Config} value */
    function draw(value) {
      sync(value); settings.disabled = value.editable === false;
      base.value = value.baseUrl || ''; model.value = value.model || '';
      key.value = ''; key.placeholder = value.keyConfigured ? '已配置；留空保留当前接口的 Key' : '本机无鉴权服务可留空';
      http.checked = Boolean(value.allowHttp); noAuth.checked = Boolean(value.noAuth);
      hint.textContent = value.editable === false ? '演示模式不连接模型。' : value.persisted ? '已保存到服务端用户配置，重启后仍可使用。' : '保存后在服务端用户配置中记住，Key 不会进入浏览器存储或文档仓库。';
    }
    async function open() {
      if (dialog.open || document.querySelector('dialog[open]:not(#aiDialog)')) return;
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null; dialog.showModal();
      settings.disabled = true; hint.textContent = '正在读取连接设置…';
      const id = ++generation;
      try {
        const response = await api.request('/api/ai/config'); if (!response.ok) throw Error(await api.error(response));
        const value = await response.json(); if (id !== generation || !dialog.open) return;
        draw(value); changed(value); base.focus();
      } catch (error) { if (id === generation) hint.textContent = error instanceof Error ? error.message : '模型连接设置失败'; }
    }
    async function save() {
      if (saving) return;
      const input = { baseUrl: base.value, model: model.value, key: key.value,
        allowHttp: http.checked, noAuth: noAuth.checked };
      const id = generation; saving = true; settings.disabled = true; done.disabled = true; pending();
      try {
        const response = await api.request('/api/ai/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
        if (!response.ok) throw Error(await api.error(response));
        const value = await response.json(); if (id !== generation) return;
        draw(value); changed(value); hint.textContent = '连接已保存，重启后仍可使用。关闭设置即可继续写作。';
      } catch (error) { if (id === generation) hint.textContent = error instanceof Error ? error.message : '模型连接设置失败'; }
      finally {
        key.value = ''; saving = false; done.disabled = false;
        settings.disabled = config?.editable === false; pending();
      }
    }
    function close() {
      if (saving) return;
      generation++; key.value = ''; dialog.close(); const previous = opener; opener = null;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    }
    submit.addEventListener('click', save); done.addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('close', () => { if (!dialog.open && opener) close(); });
    events.on('workspace:willChange', () => { generation++; key.value = ''; dialog.close(); opener = null; });
    return { open, sync, get saving() { return saving; } };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAiConnection = api;
})(typeof window === 'undefined' ? globalThis : window);
