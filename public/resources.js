// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = error => error instanceof Error ? error.message : String(error);
  /**
   * @typedef {ReturnType<typeof DitaAuthorSelection.createController>} Selection
   * @typedef {ReturnType<typeof DitaAuthorCommands.createController>} Commands
   * @typedef {ReturnType<Commands['capture']>} Edit
   * @typedef {{label:string,existing?:false,path:string,fragment?:string}|{label:string,existing:true,href:string}} Target
   * @typedef {{path:string,current:string,workspace:string,activePath:string,label:string} &
   *   ((ReturnType<Selection['capture']> & {author:true,edit?:never}) |
   *    {author:true,edit:Edit} | {author:false,edit?:never,start:number,end:number,inline:boolean})} Snapshot
   * @param {{state:Pick<import('./data-contracts').WorkspaceState,'mode'|'filesMap'|'activePath'> & {selectedVisualElement?:Element|null},
   * dom:{visualEditor:HTMLElement,editor:HTMLTextAreaElement},api:import('./data-contracts').CapturePorts['api'],
   * authorCommands:Pick<Commands,'capture'|'replace'>,authorSelection:Selection,
   * ditaCore:Pick<typeof DitaVisualCore,'collectPreviewPaths'|'parseXml'>,
   * manual:{capture(path:string):Promise<import('./data-contracts').ManualSnapshot>,scopePath():string},
   * events:{on(name:string,callback:()=>void):void},setFileContent(file:import('./data-contracts').DocumentState,content:string):unknown,
   * setStatus(message:string,error?:boolean):void}} A
   */
  function createResourceController(A) {
    const { required: get, control } = root.DitaAppDom, xml = root.DitaXmlSource;
    const dialogField = control('resourceDialog', HTMLDialogElement);
    const kindField = control('resourceKind', HTMLSelectElement);
    const targetField = control('resourceTarget', HTMLSelectElement);
    const previewField = control('resourcePreview', HTMLImageElement);
    const labelField = control('resourceLabel', HTMLInputElement);
    const filterField = control('resourceFilter', HTMLInputElement);
    const hrefField = control('resourceHref', HTMLInputElement);
    const widthField = control('resourceWidth', HTMLInputElement);
    const heightField = control('resourceHeight', HTMLInputElement);
    const submit = control('resourceApply', HTMLButtonElement);
    const uploadField = control('resourceUpload', HTMLInputElement);
    /** @param {string} value */
    const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    /** @type {Snapshot|null} */
    let snapshot = null;
    /** @type {Target[]} */
    let targets = [];
    let loadGeneration = 0, manualAddress = false;
    hrefField.addEventListener('input', () => {
      manualAddress = true;
      targetField.selectedIndex = -1;
    });
    function selectedTarget() {
      return targetField.selectedIndex < 0 ? undefined : targets[Number(targetField.value)];
    }
    /** @param {Element} node @param {string} label */
    function setLabel(node, label) {
      if (node.textContent === label) return;
      if (node.querySelector('fn,foreign,[conref]')) throw new Error('说明包含受保护内容，请仅修改地址');
      const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT), texts = []; let text;
      while ((text = walker.nextNode())) texts.push(text);
      if (!texts.length) node.textContent = label; else texts.forEach((text, i) => { text.nodeValue = i === 0 ? label : ''; });
    }
    /** @param {Target|undefined} target */
    function hrefOf(target) { return target?.existing ? target.href : target && snapshot ? root.DitaManualCore.relativeHref(snapshot.path, target.path, target.fragment) : ''; }
    function updatePreview() {
      const image = kindField.value === 'image', target = selectedTarget(), preview = previewField;
      get('resourceDimensions').hidden = !image; get('resourceAddressRow').hidden = image;
      preview.hidden = true; preview.removeAttribute('src');
      if (image && snapshot && target) {
        const url = new URL(hrefOf(target), 'https://dita.invalid/' + snapshot.path);
        if (url.origin === 'https://dita.invalid') { preview.src = '/api/asset?path=' + encodeURIComponent(decodeURIComponent(url.pathname.slice(1))); preview.alt = labelField.value; preview.hidden = false; }
      }
    }
    function updateTarget() { const target = selectedTarget(); if (kindField.value === 'link') hrefField.value = hrefOf(target); updatePreview(); }
    /** @returns {Snapshot} */
    function capture() {
      if (!['visual', 'editor'].includes(A.state.mode)) throw new Error('请先切换到编写或源码模式');
      if (A.state.mode === 'visual') {
        const author = A.authorSelection.capture(), { copy, range } = A.authorSelection.clone(author);
        const block = A.authorSelection.validateRange(range, copy, { body: true });
        if (block.matches('pre,h2,h3,h4')) throw new Error('请在普通正文、列表或表格中放置光标');
        return { ...author, author: true, label: range.collapsed ? '当前光标位置' : '所选文字（图片插在选区之后，链接保留文字格式）' };
      }
      const selection = root.getSelection(), anchor = selection?.anchorNode instanceof Element ? selection.anchorNode : selection?.anchorNode?.parentElement;
      const selected = anchor && A.dom.visualEditor.contains(anchor) ? anchor.closest('p,td,li,pre') : A.state.selectedVisualElement;
      let path = A.state.activePath;
      if (/\.ditamap$/i.test(path)) path = selected?.closest('[data-map-topic-path]')?.getAttribute('data-map-topic-path') || '';
      const file = A.state.filesMap.get(path);
      if (!file || /\.ditamap$/i.test(path)) throw new Error('请打开一个 Topic，或先选择手册中的正文段落');
      const tree = xml.inspectSource(file.current);
      const body = tree.children.find(node => node.kind === 'element' && ['body', 'conbody', 'refbody', 'taskbody'].includes(node.name));
      if (body?.kind !== 'element' || !body.close) throw new Error('当前文档没有可插入的正文');
      let start = body.close.start, end = start, inline = false, label = '正文末尾';
      if (A.state.mode === 'editor') {
        const a = A.dom.editor.selectionStart, b = A.dom.editor.selectionEnd;
        if (a >= body.end && b <= body.close.start) { start = a; end = b; inline = true; label = '当前光标位置'; }
      }
      return { author: false, path, current: file.current, start, end, inline, label, workspace: A.api.token, activePath: A.state.activePath };
    }
    function draw() {
      const query = filterField.value.trim().toLowerCase(), select = targetField; select.replaceChildren();
      for (const [index, target] of targets.entries()) if (!query || target.label.toLowerCase().includes(query)) {
        const option = document.createElement('option'); option.value = String(index); option.textContent = target.label; select.append(option);
      }
      // A late catalog or filter redraw must not replace an address the author typed.
      if (manualAddress) { select.selectedIndex = -1; updatePreview(); return; }
      if (select.options.length) select.selectedIndex = 0;
      updateTarget();
    }
    async function load() {
      if (!snapshot) return;
      const ticket = ++loadGeneration;
      const active = snapshot, kind = kindField.value;
      const current = () => ticket === loadGeneration && snapshot === active && active.workspace === A.api.token && kind === kindField.value;
      manualAddress = false;
      targets = [];
      submit.disabled = uploadField.disabled = true;
      get('resourceError').textContent = '';
      get('resourceMessage').textContent = '正在读取资源…';
      get('resourceUploadRow').hidden = kind !== 'image';
      draw();
      if (kind === 'link') hrefField.value = active.edit?.node.getAttribute('href') || '';
      try {
        const result = await readTargets(kind, Boolean(active.edit));
        if (!current()) return;
        const href = active.edit?.node.getAttribute('href') || '';
        targets = active.edit ? [{ existing: true, href, label: '当前：' + (href || '未设置地址') }, ...result.items] : result.items;
        get('resourceMessage').textContent = result.message;
        draw();
        return ticket;
      } catch (error) {
        if (!current()) return;
        get('resourceMessage').textContent = '';
        get('resourceError').textContent = messageOf(error);
      } finally {
        if (current()) submit.disabled = uploadField.disabled = false;
      }
    }
    /** @param {string} kind @param {boolean} editing */
    async function readTargets(kind, editing) {
      /** @type {Target[]} */
      const nextTargets = [];
      if (kind === 'image') {
        const response = await A.api.request('/api/assets'); if (!response.ok) throw new Error(await A.api.error(response));
        const result = await response.json();
        if (!Array.isArray(result?.files) || result.files.some((/** @type {unknown} */ path) => typeof path !== 'string')) throw Error('图片列表格式无效');
        for (const path of result.files) nextTargets.push({ path, label: path });
        return { items: nextTargets, message: result.truncated ? '图片列表已达上限，请缩小仓库范围。' : '选择已有图片，或上传到当前仓库的 assets 目录。' };
      }
      let manual;
      try { manual = await A.manual.capture(A.manual.scopePath()); }
      catch (error) {
        if (!editing) throw error;
        return { items: nextTargets, message: '可直接修改链接地址，选择功能手册后可浏览其章节。' };
      }
      for (const entry of A.ditaCore.collectPreviewPaths(manual.map.children || [])) {
        const file = manual.files.get(entry.path);
        if (!file) throw Error('未找到章节 ' + entry.path);
        const doc = A.ditaCore.parseXml(file.current), topic = doc.documentElement, topicId = topic.getAttribute('id');
        if (!topicId) continue;
        nextTargets.push({ path: entry.path, fragment: topicId, label: entry.path + ' · ' + (doc.querySelector('title')?.textContent || topicId) });
        for (const section of doc.querySelectorAll('section')) if (section.getAttribute('id')) nextTargets.push({ path: entry.path, fragment: topicId + '/' + section.getAttribute('id'), label: entry.path + ' · ' + (section.querySelector('title')?.textContent || section.getAttribute('id')) });
      }
      return { items: nextTargets, message: '链接目标来自当前功能手册的 Topic 和章节。' };
    }
    /** @param {string} [kind] @param {Element|null} [existing] */
    async function show(kind = 'image', existing = null) {
      try {
        if (dialogField.open) return;
        if (existing) {
          const edit = A.authorCommands.capture(existing);
          if (!['image', 'xref'].includes(edit.node.localName) || edit.node.getAttribute('type') === 'fn') throw new Error('此元素请使用对应的注脚编辑工具');
          kind = edit.node.localName === 'image' ? 'image' : 'link';
          snapshot = { edit, path: edit.file.path, current: edit.current, activePath: A.state.activePath, workspace: A.api.token, author: true, label: '修改已有' + (kind === 'image' ? '图片' : '链接') };
        } else snapshot = capture();
        get('resourceHeading').textContent = snapshot.edit ? snapshot.label : '插入图片或链接';
        kindField.disabled = Boolean(snapshot.edit); kindField.value = kind; filterField.value = '';
        const node = snapshot.edit?.node;
        labelField.value = node ? kind === 'image' ? root.DitaAssetCore.imagePresentation(node).alt : node.textContent || '' : kind === 'link' && snapshot.author && !snapshot.edit ? snapshot.range.toString() : '';
        widthField.value = node?.getAttribute('width') || ''; heightField.value = node?.getAttribute('height') || '';
        hrefField.value = ''; previewField.hidden = true;
        get('resourceError').textContent = ''; get('resourceScope').textContent = snapshot.path + ' · ' + snapshot.label;
        dialogField.showModal(); await load();
      } catch (error) { if (dialogField.open) get('resourceError').textContent = messageOf(error); else A.setStatus(messageOf(error), true); }
    }
    kindField.addEventListener('change', load);
    function cancel() {
      const target = snapshot; snapshot = null; loadGeneration++; dialogField.close();
      if (target?.author) try { if (target.edit) { if (target.edit.file.current === target.current) A.authorSelection.restore(target.edit.surface, target.edit.before); } else A.authorSelection.restoreTarget(target); } catch { /* A stale context is never restored over a newer buffer. */ }
    }
    filterField.addEventListener('input', draw); get('resourceClose').addEventListener('click', cancel);
    targetField.addEventListener('change', () => { manualAddress = false; updateTarget(); });
    dialogField.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
    uploadField.addEventListener('change', async () => {
      const file = uploadField.files?.[0], active = snapshot;
      uploadField.value = '';
      if (!file || !active || uploadField.disabled || kindField.value !== 'image') return;
      submit.disabled = uploadField.disabled = true;
      const ticket = ++loadGeneration;
      const current = () => snapshot === active && ticket === loadGeneration && active.workspace === A.api.token;
      try {
        if (file.size > 2 * 1024 * 1024) throw new Error('图片请限制在 2 MiB 以内');
        if (!snapshot || snapshot.workspace !== A.api.token) throw new Error('工作区已切换');
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!current()) return;
        root.DitaAssetCore.validateImage(file.name, bytes); let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
        const response = await A.api.request('/api/assets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: file.name, base64: root.btoa(binary) }) });
        if (!response.ok) throw new Error(await A.api.error(response));
        const result = await response.json();
        if (!current()) return;
        filterField.value = '';
        if (await load() !== loadGeneration || snapshot !== active) return;
        const index = targets.findIndex(target => !target.existing && target.path === result.path);
        targetField.value = String(index);
        updateTarget();
        get('resourceMessage').textContent = index < 0 ? '图片已上传，但不在当前列表中，请核对仓库中的文件。' : '图片已添加到仓库，应用后插入相对路径，尚未提交 Git。';
      } catch (error) { if (current()) get('resourceError').textContent = messageOf(error); }
      finally { if (current()) submit.disabled = uploadField.disabled = false; }
    });
    get('resourceForm').addEventListener('submit', event => {
      event.preventDefault();
      if (submit.disabled) return;
      try {
        const target = selectedTarget();
        const kind = kindField.value;
        if (kind === 'image' && (!target || !targetField.options.length)) throw new Error('请先选择图片');
        if (!snapshot) throw Error('请重新打开资源选择器');
        const file = A.state.filesMap.get(snapshot.path);
        if (!file || snapshot.workspace !== A.api.token || file.current !== snapshot.current || snapshot.activePath !== A.state.activePath) throw new Error('内容已变化，请重新打开资源选择器');
        if (snapshot.author && A.state.mode !== 'visual' || !snapshot.author && A.state.mode !== 'editor') throw new Error('编辑模式已变化，请重新打开资源选择器');
        const href = kind === 'link' ? hrefField.value.trim() : hrefOf(target);
        // eslint-disable-next-line no-control-regex -- Reject control characters in untrusted input.
        if (!href || /[\u0000-\u001f\u007f\\]/.test(href) || href.startsWith('//') || /^(?!https?:|mailto:)[a-z][a-z\d+.-]*:/i.test(href)) throw new Error('请输入有效的文档相对地址、锚点或 HTTP / HTTPS / mailto 链接');
        const label = labelField.value.trim() || (snapshot.edit ? '' : target?.label || href), dimensions = /** @type {Record<string,string>} */ ({});
        if (kind === 'image') for (const name of ['width', 'height']) {
          const value = (name === 'width' ? widthField : heightField).value.trim();
          if (value && value !== snapshot.edit?.node.getAttribute(name) && (!/^\d+(?:\.\d+)?(?:px|pt|pc|mm|cm|in|em|%)?$/.test(value) || parseFloat(value) <= 0)) throw new Error('图片尺寸请输入正数，例如 320、80mm 或 50%');
          dimensions[name] = value;
        }
        if (snapshot.edit) {
          const edited = /** @type {Element} */ (snapshot.edit.node.cloneNode(true)); edited.setAttribute('href', href);
          if (kind === 'image') {
            const alt = Array.from(edited.children).find(child => child.localName === 'alt');
            if (alt) setLabel(alt, label); else edited.setAttribute('alt', label);
            for (const [name, value] of Object.entries(dimensions)) { if (value) edited.setAttribute(name, value); else edited.removeAttribute(name); }
          } else {
            setLabel(edited, label);
            if (/^(?:https?:|mailto:)/i.test(href)) edited.setAttribute('scope', 'external');
            else if (edited.getAttribute('scope') === 'external') edited.removeAttribute('scope');
          }
          A.authorCommands.replace(snapshot.edit, edited); snapshot = null; loadGeneration++; dialogField.close(); A.setStatus('已修改' + (kind === 'image' ? '图片' : '链接') + '，可撤销；保存后写入工作区'); return;
        }
        if (snapshot.author) {
          const node = document.createElement(kind === 'image' ? 'img' : 'a'); node.setAttribute('data-dita-source', kind === 'image' ? 'image' : 'xref');
          if (kind === 'image') { node.setAttribute('data-dita-href', href); node.setAttribute('alt', label); for (const [name, value] of Object.entries(dimensions)) if (value) node.setAttribute(name, value); }
          else { node.setAttribute('href', href); if (/^(?:https?:|mailto:)/i.test(href)) node.setAttribute('scope', 'external'); node.textContent = label; }
          A.authorSelection.insertInline(snapshot, node, { collapse: kind === 'image', wrap: kind === 'link' });
          snapshot = null; loadGeneration++; dialogField.close(); A.setStatus('已在正文插入' + (kind === 'image' ? '图片' : '链接') + '，可撤销；保存后写入工作区'); return;
        }
        let snippet = kind === 'image' ? '<image href="' + escape(href) + '" alt="' + escape(label) + '"' + Object.entries(dimensions).filter(([, value]) => value).map(([name, value]) => ' ' + name + '="' + escape(value) + '"').join('') + '/>' : '<xref href="' + escape(href) + '"' + (/^(?:https?:|mailto:)/i.test(href) ? ' scope="external"' : '') + '>' + escape(label) + '</xref>';
        if (!snapshot.inline && kind === 'link') snippet = '<p>' + snippet + '</p>';
        const content = file.current.slice(0, snapshot.start) + snippet + file.current.slice(snapshot.end);
        xml.validateXml(content); A.setFileContent(file, content); snapshot = null; loadGeneration++; dialogField.close(); A.setStatus('已插入' + (kind === 'image' ? '图片' : '链接') + '，可撤销；保存后写入磁盘');
      } catch (error) { get('resourceError').textContent = messageOf(error); }
    });
    A.events.on('workspace:willChange', () => { snapshot = null; loadGeneration++; dialogField.close(); });
    A.dom.visualEditor.addEventListener('dblclick', event => { const node = event.target instanceof Element && event.target.closest('[data-dita-source="image"],[data-dita-source="xref"]'); if (node && !node.matches('.fn-ref') && A.state.mode === 'visual') { event.preventDefault(); show('image', node); } });
    return { show, edit: (/** @type {Element} */ element) => show('image', element) };
  }
  const api = { createResourceController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaResources = api;
})(typeof window === 'undefined' ? globalThis : window);
