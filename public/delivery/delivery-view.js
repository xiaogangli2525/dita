// @ts-check
'use strict';
(function (root) {
  // A view of the export operation. It never captures, validates or downloads
  // documents; export.js owns those operations and reports their outcome here.
  function createView() {
    /** @param {string} id */
    function get(id) {
      const node = document.getElementById(id);
      if (!node) throw Error('缺少导出控件 ' + id);
      return node;
    }
    const sections = { configure: 'deliveryConfigure', check: 'deliveryCheck', export: 'deliveryReady' };
    const steps = Array.from(document.querySelectorAll('[data-delivery-step]')).filter(button => button instanceof HTMLButtonElement);
    /** @type {keyof typeof sections} */
    let step = 'configure';
    let ready = false, busy = false;
    /** @param {keyof typeof sections} next */
    function show(next) {
      const previous = step;
      step = next === 'export' && !ready ? 'check' : next;
      for (const [name, id] of Object.entries(sections)) get(id).hidden = name !== step;
      for (const button of steps) {
        button.disabled = busy || (button.dataset.deliveryStep === 'export' && !ready);
        if (button.dataset.deliveryStep === step) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
      }
      if (previous !== step) {
        const content = get('modelExportDialog').querySelector('.delivery-dialog-content');
        if (content) content.scrollTop = 0;
      }
    }
    for (const button of steps) {
      const next = button.dataset.deliveryStep;
      if (next === 'configure' || next === 'check' || next === 'export') button.addEventListener('click', () => show(next));
    }
    function invalidate() {
      ready = false;
      get('deliveryCheckStatus').textContent = '点击“发布前检查”，核对文档、图片和链接。';
      get('deliveryReadySummary').textContent = '';
      show('configure');
    }
    function pending() { busy = true; ready = false; get('deliveryReadySummary').textContent = ''; get('deliveryCheckStatus').textContent = '正在核对文档、图片和链接…'; show('check'); }
    /** @param {{name:string,version:string}|null} template */
    function complete(template) {
      const model = get('exportModel'), format = get('exportFormat'), version = get('exportVersion');
      const filter = document.getElementById('exportFilter');
      if (!(model instanceof HTMLSelectElement && format instanceof HTMLSelectElement && version instanceof HTMLInputElement)) {
        throw Error('导出配置不完整，请重新打开交付窗口');
      }
      const layout = template ? template.name + ' v' + template.version :
        ['docx', 'pdf'].includes(format.value) ? '基础版式' : '';
      get('deliveryReadySummary').textContent = [model.selectedOptions[0]?.textContent || '全部型号',
        format.selectedOptions[0]?.textContent, version.value.trim(), filter instanceof HTMLSelectElement ? filter.value : '', layout]
        .filter(Boolean).join(' · ');
      ready = true;
      show('export');
    }
    function failed() { ready = false; get('deliveryCheckStatus').textContent = '请处理下面的问题后重新检查。'; show('check'); }
    function settled() { busy = false; show(step); }
    return { invalidate, pending, complete, failed, settled };
  }
  const api = { createView };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDeliveryView = api;
})(typeof window === 'undefined' ? globalThis : window);
