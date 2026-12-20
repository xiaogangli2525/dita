// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = (error) => (error instanceof Error ? error.message : String(error));
  /** @typedef {ReturnType<typeof DitaTemplateCore.normalizePackage>} Pack
   * @typedef {{package:Pack,sha256:string}} Installed
   * @typedef {{root:string,branch:string,path:string,title:string}} Context
   * @param {{api:Pick<typeof DitaWorkspaceClient,'token'|'request'|'error'>,changed:()=>void}} dependencies */
  function createController({ api, changed }) {
    const core = root.DitaTemplateCore,
      { required: get, control } = root.DitaAppDom;
    const dialog = control('templateDialog', HTMLDialogElement);
    /** @type {Installed[]} */
    let library = [];
    /** @type {Context|null} */
    let context = null;
    /** @type {Pack|null} */
    let draft = null;
    /** @type {HTMLElement|null} */
    let opener = null;
    let generation = 0,
      editing = 0,
      pending = false,
      loadError = '';
    const { formField, inputOf, metadata, renderEditor, edited, watermarkPreview } =
      root.DitaTemplateEditor.createEditor(() => draft);
    /** @param {Pack} pack */
    const optionLabel = (pack) =>
      pack.name +
      ' · ' +
      pack.version +
      ' · ' +
      pack.formats.map((format) => (format === 'pdf' ? 'PDF' : 'Word')).join(' / ') +
      (pack.renderer === 'manual-v1' ? ' · 旧版' : '');
    const active = () =>
      library.find((item) => core.key(item.package) === control('exportTemplate', HTMLSelectElement).value);
    /** @param {string} format */
    const storageKey = (format) =>
      'dita.template-choice.v2:' + JSON.stringify([context?.root, context?.branch, context?.path, format]);
    const legacyStorageKey = () =>
      'dita.template-choice.v1:' + JSON.stringify([context?.root, context?.branch, context?.path]);
    /** @param {string} message */
    function warn(message) {
      get('exportTemplateWarning').textContent = message;
      get('exportTemplateWarning').hidden = !message;
    }
    function remember() {
      if (!context) return;
      const fields = Object.fromEntries(Object.entries(metadata).map(([field, id]) => [field, formField(id).value]));
      try {
        localStorage.setItem(
          storageKey(formField('exportFormat').value),
          JSON.stringify({ key: control('exportTemplate', HTMLSelectElement).value, fields })
        );
      } catch {
        warn('模板和信息仅保留在本页，浏览器偏好存储不可用。模板包本身仍保存在服务端。');
      }
    }
    function invalidate() {
      remember();
      describe();
      changed();
    }
    function describe() {
      const item = active();
      get('exportTemplateInfo').textContent = item
        ? `${item.package.page.size} · ${item.package.cover.enabled ? '含封面' : '无封面'} · ${item.package.watermark.enabled ? '水印已启用' : '无水印'} · ${item.package.formats.map((format) => (format === 'pdf' ? 'PDF' : 'Word')).join(' / ')} · v${item.package.version} · ${item.sha256.slice(0, 10)}`
        : '沿用基础版式；选择企业模板可应用封面、页眉页脚和水印，不修改原始 DITA。';
      get('exportTemplateFields').hidden = !item;
      control('templateShare', HTMLButtonElement).disabled = !item;
      if (item) {
        const source = core.watermarkSource(item.package);
        if (item.package.watermark.enabled)
          get('exportTemplateInfo').textContent +=
            source.kind === 'image'
              ? ' · 图片水印'
              : source.kind === 'text'
                ? ' · 文字水印'
                : ' · 未配置 Logo/水印图，当前不显示水印';
        if (item.package.renderer === 'manual-v1')
          get('exportTemplateInfo').textContent += ' · 可升级新版排版后另存为新版本，或复制当前模板继续编辑';
      }
    }
    /** @param {string} format */
    function format(format) {
      const supported = ['pdf', 'docx'].includes(format),
        select = control('exportTemplate', HTMLSelectElement),
        previous = select.value;
      get('exportTemplatePanel').hidden = !supported;
      get('exportTemplatePanel').setAttribute('aria-label', format === 'docx' ? 'Word 交付模板' : 'PDF 交付模板');
      if (!supported) return;
      let saved;
      try {
        saved = JSON.parse(
          localStorage.getItem(storageKey(format)) ||
            (format === 'pdf' ? localStorage.getItem(legacyStorageKey()) : 'null') ||
            'null'
        );
      } catch {
        warn('模板选择备份无法读取，本次使用默认版式；原始浏览器数据仍保留。');
      }
      const available = library.filter((item) => item.package.formats.includes(format));
      select.replaceChildren(new Option('沿用基础版式', ''));
      for (const item of available) select.add(new Option(optionLabel(item.package), core.key(item.package)));
      const hasSavedChoice = typeof saved?.key === 'string';
      const requested = hasSavedChoice
        ? saved.key
        : previous && available.some((item) => core.key(item.package) === previous)
          ? previous
          : '';
      if (hasSavedChoice && requested === '') {
        select.value = '';
        if (loadError) warn('模板库读取失败：' + loadError + '；当前使用已确认的基础版式。');
      } else if (requested && available.some((item) => core.key(item.package) === requested)) select.value = requested;
      else if (requested) {
        select.add(new Option('缺少模板 · ' + requested, requested));
        select.value = requested;
        warn('原绑定模板不可用（当前格式不支持），请导入原版本或明确选择其他版式。');
      } else if (loadError) {
        select.add(new Option('模板不可用 · 请重新选择', '__unavailable__'));
        select.value = '__unavailable__';
        warn('模板库读取失败：' + loadError);
      } else if (format === 'docx' && !hasSavedChoice) {
        const standard = available.find((item) => item.package.id === 'enterprise-blue') || available[0];
        if (standard) select.value = core.key(standard.package);
      }
      if (saved?.fields && typeof saved.fields === 'object') {
        for (const [field, element] of Object.entries(metadata))
          if (typeof saved.fields[field] === 'string' && saved.fields[field].length <= 160)
            formField(element).value = saved.fields[field];
      }
      describe();
    }
    /** @param {unknown} item @returns {Installed} */
    function installed(item) {
      if (
        !item ||
        typeof item !== 'object' ||
        !('sha256' in item) ||
        typeof item.sha256 !== 'string' ||
        !('package' in item)
      )
        throw Error('模板库记录不完整');
      return { sha256: item.sha256, package: core.normalizePackage(item.package) };
    }
    /** @param {Context} next */
    async function load(next) {
      const id = ++generation,
        workspace = api.token;
      context = next;
      library = [];
      loadError = '';
      control('exportTemplate', HTMLSelectElement).replaceChildren(new Option('沿用基础版式', ''));
      warn('');
      for (const [field, element] of Object.entries(metadata))
        formField(element).value = field === 'manual.title' ? next.title : '';
      try {
        const response = await api.request('/api/templates');
        if (!response.ok) throw Error(await api.error(response));
        const value = await response.json();
        if (id !== generation || workspace !== api.token) return;
        library = value.templates.map(installed);
        for (const item of library)
          control('exportTemplate', HTMLSelectElement).add(new Option(optionLabel(item.package), core.key(item.package)));
        if (value.warnings.length || value.temporary)
          warn(
            [value.temporary ? '演示模式：导入模板只保留至服务重启。' : '', ...value.warnings].filter(Boolean).join('；')
          );
      } catch (error) {
        if (id === generation && workspace === api.token) loadError = messageOf(error);
      } finally {
        if (id === generation && workspace === api.token) format(formField('exportFormat').value);
      }
    }
    /** @param {string} format @param {{model:string,version:string}} values */
    function capture(format, values) {
      if (!['pdf', 'docx'].includes(format) || !control('exportTemplate', HTMLSelectElement).value) return null;
      const item = active();
      if (!item || !item.package.formats.includes(format))
        throw Error('所选模板不可用或不支持当前格式，请导入原版本或选择其他版式。');
      return core.capture(item.package, {
        ...Object.fromEntries(Object.entries(metadata).map(([field, element]) => [field, formField(element).value])),
        'manual.model': values.model,
        'manual.version': values.version
      });
    }
    function open() {
      editing++;
      setPending(false);
      for (const file of dialog.querySelectorAll('input[type=file]'))
        if (file instanceof HTMLInputElement) file.value = '';
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const selectedFormat = formField('exportFormat').value;
      draft = core.upgrade(
        active()?.package || core.builtins().find((pack) => pack.formats.includes(selectedFormat)) || core.builtins()[0]
      );
      draft.formats = [
        ...new Set([...draft.formats, ...(['pdf', 'docx'].includes(selectedFormat) ? [selectedFormat] : [])])
      ];
      draft.id = 'company-manual';
      draft.name = '我的企业模板';
      draft.version = '1.0.0';
      if (!draft.company.name) draft.company.name = formField('exportCompany').value;
      renderEditor();
      get('templateError').textContent = '';
      dialog.showModal();
      get('templateName').focus();
    }
    async function install() {
      if (pending) return;
      const token = api.token,
        owner = context,
        ticket = editing;
      try {
        const pack = edited();
        setPending(true);
        const response = await api.request('/api/templates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(pack)
        });
        if (!response.ok) throw Error(await api.error(response));
        const value = await response.json();
        if (token !== api.token || owner !== context || ticket !== editing || !dialog.open) return;
        const saved = installed(value);
        const key = core.key(saved.package);
        library = library.filter((item) => core.key(item.package) !== key);
        library.push(saved);
        if (![...control('exportTemplate', HTMLSelectElement).options].some((option) => option.value === key))
          control('exportTemplate', HTMLSelectElement).add(new Option(optionLabel(pack), key));
        control('exportTemplate', HTMLSelectElement).value = key;
        formField('exportCompany').value = pack.company.name;
        invalidate();
        dialog.close();
      } catch (error) {
        if (ticket === editing && dialog.open && owner === context && token === api.token)
          get('templateError').textContent = messageOf(error);
      } finally {
        if (ticket === editing) setPending(false);
      }
    }
    /** @param {boolean} value */
    function setPending(value) {
      pending = value;
      control('templateSave', HTMLButtonElement).disabled = value;
      control('templateDownload', HTMLButtonElement).disabled = value;
      control('templateDetails', HTMLFieldSetElement).disabled = value;
    }
    /** @param {Pack} pack @param {string} property @param {string|null} next */
    function replaceAsset(pack, property, next) {
      let old;
      switch (property) {
        case 'company.logo':
          old = pack.company.logo;
          pack.company.logo = next;
          break;
        case 'cover.background':
          old = pack.cover.background;
          pack.cover.background = next;
          break;
        case 'watermark.asset':
          old = pack.watermark.asset;
          pack.watermark.asset = next;
          break;
        default:
          throw Error('未知的模板图片');
      }
      if (old && ![pack.company.logo, pack.cover.background, pack.watermark.asset].includes(old)) delete pack.assets[old];
    }
    /** @param {HTMLInputElement} input @param {string} property @param {string} label */
    async function asset(input, property, label) {
      const file = input.files?.[0];
      if (!file) return;
      if (pending) {
        input.value = '';
        return;
      }
      const id = editing;
      setPending(true);
      try {
        if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 500000)
          throw Error('请选择不超过 500 KB 的 PNG/JPEG 图片');
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(Error('图片读取失败'));
          reader.readAsDataURL(file);
        });
        if (typeof data !== 'string') throw Error('图片读取失败');
        const picture = new Image();
        picture.src = data;
        await picture.decode();
        if (id !== editing || !dialog.open) return;
        if (picture.naturalWidth > 8000 || picture.naturalHeight > 8000)
          throw Error('模板图片尺寸请限制在 8000 像素以内');
        const pack = edited(),
          name = 'assets/' + label + (file.type === 'image/png' ? '.png' : '.jpg');
        pack.assets[name] = data;
        replaceAsset(pack, property, name);

        draft = core.normalizePackage(pack);
        renderEditor();
        get('templateError').textContent = '';
      } catch (error) {
        if (id === editing) get('templateError').textContent = messageOf(error);
      } finally {
        if (id === editing) {
          input.value = '';
          setPending(false);
        }
      }
    }
    for (const id of [
      'templateWatermarkSource',
      'templateWatermarkFit',
      'templateWatermarkWidth',
      'templateWatermarkY',
      'templateWatermarkRotation',
      'templateWatermarkTone',
      'templateOpacity',
      'templateWatermark',
      'templateCompany',
      'templatePaper'
    ])
      get(id).addEventListener('input', watermarkPreview);
    control('exportTemplate', HTMLSelectElement).addEventListener('change', () => {
      const item = active();
      if (item?.package.company.name) formField('exportCompany').value = item.package.company.name;
      invalidate();
    });
    for (const element of Object.values(metadata)) get(element).addEventListener('input', invalidate);
    get('templateManage').addEventListener('click', open);
    get('templateUpgrade').addEventListener('click', () => {
      try {
        draft = core.upgrade(edited());
        draft.version = draft.version.replace(/(\d+)(-[a-z0-9.-]+)?$/, (_, patch) => String(Number(patch) + 1));
        renderEditor();
        get('templateError').textContent = '已切换新版排版，保存为新版本，不会覆盖旧模板。';
      } catch (error) {
        get('templateError').textContent = messageOf(error);
      }
    });
    control('templateShare', HTMLButtonElement).addEventListener('click', () => {
      const pack = active()?.package;
      if (pack)
        root.DitaBrowserFiles.downloadText(
          JSON.stringify(pack, null, 2),
          core.key(pack) + '.dita-template.json',
          'application/json'
        );
    });
    get('templateClose').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      if (!dialog.open) {
        editing++;
        opener?.focus({ preventScroll: true });
      }
    });
    control('modelExportDialog', HTMLDialogElement).addEventListener('close', () => {
      if (!control('modelExportDialog', HTMLDialogElement).open) {
        generation++;
        if (dialog.open) dialog.close();
      }
    });
    get('templateForm').addEventListener('submit', (event) => {
      event.preventDefault();
      void install();
    });
    control('templateDownload', HTMLButtonElement).addEventListener('click', () => {
      try {
        const pack = edited();
        root.DitaBrowserFiles.downloadText(
          JSON.stringify(pack, null, 2),
          core.key(pack) + '.dita-template.json',
          'application/json'
        );
      } catch (error) {
        get('templateError').textContent = messageOf(error);
      }
    });
    const importer = inputOf('templateImport');
    importer.addEventListener('change', async () => {
      const file = importer.files?.[0];
      if (!file || pending) return;
      const id = editing;
      setPending(true);
      try {
        if (file.size > 2200000) throw Error('模板包过大');
        const pack = core.normalizePackage(JSON.parse(await file.text()));
        if (id !== editing || !dialog.open) return;
        draft = pack;
        renderEditor();
        get('templateError').textContent =
          pack.renderer === 'manual-v1'
            ? '旧模板将保留原版式；如需新排版，请点击“升级新版排版”后另存新版本。'
            : '已载入模板包，核对后点击“保存并使用”。';
      } catch (error) {
        if (id === editing && dialog.open) get('templateError').textContent = messageOf(error);
      } finally {
        if (id === editing) {
          importer.value = '';
          setPending(false);
        }
      }
    });
    for (const [input, property, label] of [
      ['templateLogo', 'company.logo', 'logo'],
      ['templateBackground', 'cover.background', 'cover'],
      ['templateWatermarkImage', 'watermark.asset', 'watermark']
    ])
      get(input).addEventListener('change', () => void asset(inputOf(input), property, label));
    for (const [id, property] of [
      ['templateClearLogo', 'company.logo'],
      ['templateClearBackground', 'cover.background'],
      ['templateClearWatermark', 'watermark.asset']
    ])
      get(id).addEventListener('click', () => {
        try {
          const pack = edited();
          replaceAsset(pack, property, null);
          draft = core.normalizePackage(pack);
          renderEditor();
        } catch (error) {
          get('templateError').textContent = messageOf(error);
        }
      });
    return {
      load,
      capture,
      format,
      lock: (/** @type {boolean} */ value) => {
        get('exportTemplatePanel')
          .querySelectorAll('input,select,button')
          .forEach((element) => {
            if (
              element instanceof HTMLInputElement ||
              element instanceof HTMLSelectElement ||
              element instanceof HTMLButtonElement
            )
              element.disabled = value;
          });
        if (!value) describe();
      }
    };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaDeliveryTemplates = api;
})(typeof window === 'undefined' ? globalThis : window);
