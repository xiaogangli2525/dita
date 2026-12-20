// @ts-check
'use strict';
(function (root) {
  /** @typedef {ReturnType<typeof DitaTemplateCore.normalizePackage>} Pack
   * @param {()=>Pack|null} getDraft */
  function createEditor(getDraft) {
    const core = root.DitaTemplateCore,
      { required: get, control } = root.DitaAppDom;
    /** @param {string} id */
    function formField(id) {
      const item = get(id);
      if (item instanceof HTMLSelectElement || item instanceof HTMLInputElement) return item;
      throw Error('无效的模板字段 ' + id);
    }
    /** @param {string} id */
    const inputOf = (id) => control(id, HTMLInputElement);
    /** @type {Record<string,string>} */
    const metadata = {
      'manual.title': 'exportTitle',
      'manual.releaseDate': 'exportDate',
      'manual.documentId': 'exportDocumentId',
      'manual.classification': 'exportClassification',
      'company.name': 'exportCompany'
    };
    const pageOptions = {
      '': '无',
      'company.name': '企业名称',
      'manual.title': '手册标题',
      'manual.model': '适用型号',
      'manual.version': '文档版本',
      'manual.releaseDate': '发布日期',
      'manual.documentId': '文档编号',
      'manual.classification': '文档级别',
      'page.current': '当前页',
      'page.total': '总页数',
      'page.currentTotal': '当前页 / 总页数'
    };
    const sections = /** @type {const} */ ([
      ['Header', 'header'],
      ['Footer', 'footer']
    ]);
    const positions = /** @type {const} */ ([
      ['Left', 'left'],
      ['Center', 'center'],
      ['Right', 'right']
    ]);
    for (const [part] of sections)
      for (const [side] of positions)
        get('template' + part + side).replaceChildren(
          ...Object.entries(pageOptions).map(([value, label]) => new Option(label, value))
        );
    function watermarkSettings() {
      const draft = getDraft();
      if (!draft) throw Error('请先打开模板');
      return {
        source: formField('templateWatermarkSource').value,
        fit: formField('templateWatermarkFit').value,
        widthPercent: Number(formField('templateWatermarkWidth').value),
        offsetYPercent: Number(formField('templateWatermarkY').value),
        rotationDeg: Number(formField('templateWatermarkRotation').value),
        tone: formField('templateWatermarkTone').value,
        opacity:
          formField('templateOpacity').value === String(draft.watermark.opacity * 100)
            ? draft.watermark.opacity
            : Number(formField('templateOpacity').value) / 100,
        enabled: inputOf('templateWatermark').checked
      };
    }
    function paper() {
      const size = formField('templatePaper').value;
      if (size !== 'Letter' && size !== 'A4') throw Error('不支持的纸张');
      return size;
    }
    function watermarkPreview() {
      const draft = getDraft();
      if (!draft) return;
      const settings = watermarkSettings(),
        source = core.watermarkSource({ ...draft, watermark: { ...draft.watermark, ...settings } });
      const picture = control('templateWatermarkPicture', HTMLImageElement),
        text = get('templateWatermarkText'),
        page = get('templateWatermarkPage');
      picture.hidden = source.kind !== 'image';
      text.hidden = source.kind !== 'text';
      const whole = source.kind === 'image' && settings.fit === 'page',
        target = source.kind === 'image' ? picture : text;
      page.style.aspectRatio = core.sizes[paper()].join(' / ');
      if (source.kind === 'image') picture.src = draft.assets[source.asset];
      if (source.kind === 'text')
        text.textContent =
          source.field === 'company.name'
            ? formField('templateCompany').value
            : formField(metadata[source.field] || (source.field === 'manual.model' ? 'exportModel' : 'exportVersion'))
                .value;
      target.style.cssText = whole
        ? 'left:0;top:0;width:100%;height:100%;max-height:100%;transform:none;'
        : `left:50%;top:${settings.offsetYPercent}%;width:${settings.widthPercent}%;max-height:30%;transform:translate(-50%,-50%) rotate(${settings.rotationDeg}deg);`;
      target.style.opacity = String(settings.opacity);
      target.style.filter = settings.tone === 'grayscale' ? 'grayscale(1)' : 'none';
      for (const id of ['templateWatermarkWidth', 'templateWatermarkY', 'templateWatermarkRotation'])
        formField(id).disabled = whole || draft.renderer === 'manual-v1';
      get('templateWatermarkHint').textContent =
        source.kind === 'none'
          ? settings.enabled
            ? '未选到水印图片。请上传企业 Logo 或专用水印图，也可明确选择文字水印。'
            : '水印已关闭。'
          : source.kind === 'image'
            ? '使用原始图片，保持图形与比例；预览仅显示水印位置。'
            : '当前为文字水印，与企业 Logo 分开设置。';
    }
    function renderEditor() {
      const draft = getDraft();
      if (!draft) return;
      const p = core.upgrade(draft),
        modern = draft.renderer === 'manual-v2';
      formField('templateId').value = p.id;
      formField('templateName').value = p.name;
      formField('templateVersion').value = p.version;
      inputOf('templateFormatsPdf').checked = p.formats.includes('pdf');
      inputOf('templateFormatsDocx').checked = p.formats.includes('docx');
      formField('templateCompany').value = p.company.name;
      formField('templatePaper').value = p.page.size;
      formField('templateLayout').value = p.cover.layout;
      formField('templatePrimary').value = p.colors.primary;
      formField('templateAccent').value = p.colors.accent;
      inputOf('templateCover').checked = p.cover.enabled;
      inputOf('templateWatermark').checked = p.watermark.enabled;
      formField('templateOpacity').value = String(p.watermark.opacity * 100);
      inputOf('templateOpacity').max = modern ? '100' : '15';
      get('templateUpgrade').hidden = modern;
      for (const id of [
        'templateCoverText',
        'templateWatermarkSource',
        'templateWatermarkFit',
        'templateWatermarkTone',
        'templateHeaderGap',
        'templateFooterGap',
        'templateFooterRule',
        'templateFormatsDocx'
      ])
        formField(id).disabled = !modern;
      formField('templateCoverText').value = p.cover.textColor ?? '';
      formField('templateWatermarkSource').value = p.watermark.source ?? '';
      formField('templateWatermarkFit').value = p.watermark.fit ?? '';
      formField('templateWatermarkWidth').value = String(p.watermark.widthPercent ?? '');
      formField('templateWatermarkY').value = String(p.watermark.offsetYPercent ?? '');
      formField('templateWatermarkRotation').value = String(p.watermark.rotationDeg ?? '');
      formField('templateWatermarkTone').value = p.watermark.tone ?? '';
      inputOf('templateFooterRule').checked = Boolean(p.footer.rule);
      formField('templateHeaderGap').value = String(p.header.gapMm ?? '');
      formField('templateFooterGap').value = String(p.footer.gapMm ?? '');
      inputOf('templateFrontFooter').checked = p.regions.frontMatter.footer;
      inputOf('templateBodyHeader').checked = p.regions.body.header;
      inputOf('templateBodyFooter').checked = p.regions.body.footer;
      inputOf('templateHeaderRule').checked = Boolean(p.header.rule);
      for (const [part, key] of sections)
        for (const [side, position] of positions) formField('template' + part + side).value = p[key][position];
      for (const [id, path] of /** @type {const} */ ([
        ['templateLogoStatus', p.company.logo],
        ['templateBackgroundStatus', p.cover.background],
        ['templateWatermarkStatus', p.watermark.asset]
      ]))
        get(id).textContent = path || '未设置';
      watermarkPreview();
    }
    function edited() {
      const draft = getDraft();
      if (!draft) throw Error('请先打开模板');
      const p = structuredClone(draft);
      p.id = formField('templateId').value.trim();
      p.name = formField('templateName').value.trim();
      p.version = formField('templateVersion').value.trim();
      p.company.name = formField('templateCompany').value.trim();
      p.formats = ['pdf', 'docx'].filter(
        (format) => inputOf(format === 'pdf' ? 'templateFormatsPdf' : 'templateFormatsDocx').checked
      );
      p.page.size = paper();
      p.cover.layout = formField('templateLayout').value;
      p.colors.primary = formField('templatePrimary').value;
      p.colors.accent = formField('templateAccent').value;
      p.cover.enabled = inputOf('templateCover').checked;
      p.watermark.enabled = inputOf('templateWatermark').checked;
      p.watermark.opacity = watermarkSettings().opacity;
      if (draft.renderer === 'manual-v2') {
        p.cover.textColor = formField('templateCoverText').value;
        p.watermark = { ...p.watermark, ...watermarkSettings() };
        p.header.gapMm = Number(formField('templateHeaderGap').value);
        p.footer.gapMm = Number(formField('templateFooterGap').value);
        p.footer.rule = inputOf('templateFooterRule').checked;
      }
      p.regions.frontMatter.footer = inputOf('templateFrontFooter').checked;
      p.regions.body.header = inputOf('templateBodyHeader').checked;
      p.regions.body.footer = inputOf('templateBodyFooter').checked;
      p.header.rule = inputOf('templateHeaderRule').checked;
      for (const [part, key] of sections)
        for (const [side, position] of positions) p[key][position] = formField('template' + part + side).value;
      return core.normalizePackage(p);
    }
    return { formField, inputOf, metadata, renderEditor, edited, watermarkPreview };
  }
  const api = { createEditor };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaTemplateEditor = api;
})(typeof window === 'undefined' ? globalThis : window);
