// @ts-check
'use strict';
(function (root) {
  const xml = typeof module !== 'undefined' ? require('./xml-source') : root.DitaXmlSource;
  const domain = typeof module !== 'undefined' ? require('./manual-core') : root.DitaManualCore;
  /** @param {unknown} value */
  function safeLinkHref(value) {
    // eslint-disable-next-line no-control-regex -- Reject control characters in untrusted input.
    const compact = String(value || '').replace(/[\x00-\x20\x7f]/g, '');
    return /^[a-z][a-z\d+.-]*:/i.test(compact) && !/^(https?:|mailto:|tel:|ftp:)/i.test(compact) ? '' : String(value || '');
  }
/** @param {string} href */
function resolveAssetPath(href, ctx = { topicPath: '' }) {
  if (!href) return '';
  if (/^https?:\/\//i.test(href)) return href;
  const raw = decodeURIComponent(href.split('?')[0].split('#')[0]);
  if (/^(https?:|data:|\/)/i.test(raw)) return raw;
  const topicDir = ctx.topicPath ? ctx.topicPath.replace(/[^/]+$/, '') : '';
  const combined = topicDir + raw;
  const parts = combined.split('/');
  const result = [];
  for (const part of parts) {
    if (part === '..') result.pop();
    else if (part !== '.' && part !== '') result.push(part);
  }
  return result.join('/');
}

  /** @param {Element} node */
  function imagePresentation(node) {
    const alt = Array.from(node.children || []).find(child => child.localName === 'alt')?.textContent ?? node.getAttribute('alt') ?? '';
    /** @param {string} name */
    const size = name => { const value = node.getAttribute(name) || ''; return /^\d+(?:\.\d+)?(?:px|pt|pc|mm|cm|in|em|%)?$/.test(value) && parseFloat(value) > 0 ? value + (/\d$/.test(value) ? 'px' : '') : ''; };
    return { alt, width: size('width'), height: size('height') };
  }
  /** @param {string} name @param {Uint8Array} bytes */
  function validateImage(name, bytes) {
    /** @param {string} message */
    const invalid = message => { throw Object.assign(new Error(message), { code: 'INVALID_IMAGE' }); };
    // eslint-disable-next-line no-control-regex -- Reject control characters in untrusted input.
    if (typeof name !== 'string' || !name || name.length > 150 || /[/\\:*?"<>|\x00-\x1f]/.test(name) || name.startsWith('.')) invalid('图片文件名无效');
    if (!/\.(png|jpe?g|gif|bmp|svg|webp)$/i.test(name) || !bytes.length || bytes.length > 2 * 1024 * 1024) invalid('图片须为 PNG/JPEG/GIF/BMP/SVG/WebP，且不超过 2 MiB');
    /** @param {number} a @param {number} b */
    const ascii = (a, b) => String.fromCharCode(...bytes.subarray(a, b));
    const ext = name.toLowerCase().split('.').pop() || '';
    let valid;
    if (ext === 'png') valid = [137,80,78,71,13,10,26,10].every((byte, index) => bytes[index] === byte);
    else if (/jpe?g/.test(ext)) valid = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    else if (ext === 'gif') valid = /^GIF8[79]a/.test(ascii(0, 6));
    else if (ext === 'bmp') valid = ascii(0, 2) === 'BM';
    else if (ext === 'webp') valid = ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    else {
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        const tree = xml.inspectSource(text);
        valid = tree.name === 'svg' && !/<!DOCTYPE/i.test(text);
        /** @param {import('./data-contracts').XmlSourceElement} node */
        function inspect(node) {
          if (['script', 'foreignobject'].includes(node.name.split(':').at(-1)?.toLowerCase() || '')) valid = false;
          for (const [name, value] of Object.entries(node.attrs)) {
            const local = name.split(':').at(-1)?.toLowerCase() || '';
            if (local.startsWith('on') || ['href', 'src'].includes(local) && /^\s*(javascript:|data:)/i.test(domain.decode(value))) valid = false;
          }
          node.children.filter(child => child.kind === 'element').forEach(inspect);
        }
        inspect(tree);
      } catch { valid = false; }
    }
    if (!valid) invalid('图片格式或内容无效');
  }
  const api = { validateImage, imagePresentation, safeLinkHref, resolveAssetPath };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAssetCore = api;
})(typeof window === 'undefined' ? globalThis : window);
