// @ts-check
'use strict';
(function (root) {
  const structure = typeof module !== 'undefined' ? require('./document-structure') : root.DitaDocumentStructure;
  /** @typedef {NonNullable<import('../data-contracts').ExportInput['loadImageBytes']>} LoadImage */
  const parallelReads = 4;

  /** @param {string[]} paths @param {LoadImage} load */
  async function readImages(paths, load) {
    /** @type {Map<string,string>} */
    const images = new Map();
    /** @type {Map<string, {path:string, severity:'error', message:string}>} */
    const failed = new Map();
    let cursor = 0, cancelled = false;
    async function worker() {
      while (!cancelled && cursor < paths.length) {
        const path = paths[cursor++];
        try {
          const bytes = await load(path);
          if (typeof bytes !== 'string' || !/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(bytes)) throw new Error('未取得有效的内嵌图片数据');
          images.set(path, bytes);
        } catch (error) {
          if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') {
            cancelled = true;
            throw error;
          }
          failed.set(path, { path, severity: 'error', message: '图片无法读取：' + path });
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(parallelReads, paths.length) }, worker));
    if (failed.size) {
      const issues = paths.flatMap(path => failed.get(path) || []);
      throw Object.assign(new Error('图片无法读取，请检查问题清单'), { issues });
    }
    return images;
  }

  /** @param {import('../data-contracts').CapturePublication} prepared
   * @param {{parseXml:(xml:string)=>Document, resolveAssetPath:(href:string, ctx:{topicPath:string})=>string, loadImageBytes?:LoadImage}} options */
  async function prepare(prepared, { parseXml, resolveAssetPath, loadImageBytes }) {
    /** @type {Map<string,string>} */
    const anchors = new Map();
    /** @type {Set<string>} */
    const paths = new Set();
    /** @param {Document} doc @param {string} topicPath */
    function images(doc, topicPath) {
      if (!loadImageBytes) return;
      for (const image of doc.querySelectorAll('image')) {
        const path = resolveAssetPath(image.getAttribute('href') || '', { topicPath });
        if (path && !/^(https?:|data:|\/)/i.test(path)) paths.add(path);
      }
    }
    // Collect anchors and image references in the same parse. Drop each topic
    // before opening the next, keeping only the shared note definitions alive.
    // Decide the note format before the first reference, even when a later
    // chapter contains the first raw table. Markdown markers inside raw HTML
    // would be displayed literally by CommonMark readers.
    let hasTableSpans = false;
    prepared.entries.forEach(({ path }, index) => {
      const file = prepared.files.get(path);
      if (!file) throw new Error('找不到交付文件：' + path);
      const doc = parseXml(file.current), base = 'sec-' + index;
      anchors.set(path + '#', base);
      /** @param {Element} node */
      function visit(node) {
        if (node.localName === 'fn') return;
        if ((node.localName === 'entry' || node.localName === 'stentry') && (node.getAttribute('namest') || node.getAttribute('spanname') ||
            Number(node.getAttribute('morerows')) > 0)) hasTableSpans = true;
        if (node.getAttribute('id')) {
          const fragment = structure.fragment(node);
          const title = node.localName === 'title' && node.parentNode === doc.documentElement;
          anchors.set(path + '#' + fragment, node === doc.documentElement || title ? base : base + '-node-' + encodeURIComponent(fragment));
        }
        for (const child of structure.children(node)) visit(child);
      }
      visit(doc.documentElement);
      images(doc, path);
    });
    /** @type {Map<string,{node:Element,path:string}>} */
    const noteDefinitions = new Map();
    for (const [key, note] of prepared.noteDefinitions) {
      const doc = parseXml(note.xml);
      noteDefinitions.set(key, { node: doc.documentElement, path: note.path });
      images(doc, note.path);
    }
    /** @type {Map<string,string>} */
    const imageDataCache = loadImageBytes ? await readImages([...paths], loadImageBytes) : new Map();
    return { anchors, noteDefinitions, imageDataCache, hasTableSpans };
  }
  const api = { prepare };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaPublicationResources = api;
})(typeof window === 'undefined' ? globalThis : window);
