// @ts-check
'use strict';
(function (root) {
  const assets = typeof module !== 'undefined' ? require('../asset-core') : root.DitaAssetCore;

  /** @param {string} text */
  function escapeHtmlAttr(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  const codeSpan = /(?<!`)(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)/g;
  /** @param {string} value */
  function codeContent(value) {
    const text = value.replace(/[\r\n]+/g, ' ');
    return text.startsWith(' ') && text.endsWith(' ') && /[^ ]/.test(text) ? text.slice(1, -1) : text;
  }

  /** @param {string} md */
  function highlightMarkdown(md) {
    /** @param {unknown} t */
    function esc(t) { return String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
    const lines = esc(md).split(/\n/);
    let out = [];
    let fenceLength = 0;
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      const fence = /^(`{3,})([^`]*)$/.exec(line);
      if (fence && (!fenceLength || fence[1].length >= fenceLength && !fence[2].trim())) {
        fenceLength = fenceLength ? 0 : fence[1].length;
        out.push('<span class="md-code-fence">' + line + '</span>');
        continue;
      }
      if (fenceLength) { out.push('<span class="md-code-line">' + line + '</span>'); continue; }
      let h = line;
      h = h.replace(/^(#{1,3})\s/, '<span class="md-heading">$1 </span>');
      h = h.replace(/^(&gt;\s?)/, '<span class="md-quote">$1</span>');
      h = h.replace(/^([-*]\s)/, '<span class="md-list">$1</span>');
      h = h.replace(/^(\d+\.\s)/, '<span class="md-list">$1</span>');
      h = h.replace(/^(---\s*)$/, '<span class="md-hr">$1</span>');
      h = h.replace(/^(\|)/, '<span class="md-table">$1</span>');
      h = h.replace(codeSpan, '<span class="md-inline-code">$&</span>');
      h = h.replace(/(\*\*[^*]+\*\*)/g, '<span class="md-bold">$1</span>');
      h = h.replace(/(~~[^~]+~~)/g, '<span class="md-strike">$1</span>');
      h = h.replace(/(!\[[^\]]*\]\([^)]+\))/g, '<span class="md-image">$1</span>');
      h = h.replace(/(\[[^\]]*\]\([^)]+\))/g, '<span class="md-link">$1</span>');
      h = h.replace(/(\[\^\d+\])/g, '<span class="md-fn">$1</span>');
      out.push(h);
    }
    return out.join('\n');
  }
  /** @param {string} md @returns {string} */
  function renderMarkdownToHtml(md) {
    /** @param {unknown} value */
    const esc = value => escapeHtmlAttr(String(value));
    // Decode exported text entities once, then escape for the HTML output.
    /** @type {Record<string,string>} */
    const entities = { amp: '&', lt: '<', gt: '>' };
    /** @param {string} value */
    const plain = value => esc(value.replace(/&(amp|lt|gt|#(?:42|91|92|93|95|96|124|126));/g,
      (_, name) => name[0] === '#' ? String.fromCharCode(Number(name.slice(1))) : entities[name]));
    /** @param {string} src */
    function imgSrc(src) {
      if (/^data:image\/(?:png|jpe?g|gif|bmp|webp|svg\+xml);base64,[a-z\d+/=]+$/i.test(src)) return src;
      if (!assets.safeLinkHref(src) || /^[a-z][a-z\d+.-]*:/i.test(src) && !/^https?:/i.test(src)) return '';
      if (/^https?:/i.test(src) || src.startsWith('/')) return src;
      return '/api/asset?path=' + encodeURIComponent(src);
    }
    /** @param {string} text @param {boolean} inCell */
    function textStyle(text, inCell) {
      const escaped = inCell ? text.replace(/\\\\/g, '\\').split(/<br\s*\/?>/i).map(plain).join('<br>') : plain(text);
      return escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/~~([^~]+)~~/g, '<del>$1</del>').replace(/\*([^*]+)\*/g, '<em>$1</em>')
        .replace(/\[\^(\d+)\]/g, '<sup class="fn-ref">[$1]</sup>');
    }
    /** @param {string} value */
    function literalCellCode(value) {
      // Only the exact generated wrapper is accepted; decoded content is
      // escaped again, so arbitrary HTML in a code sample remains inert.
      return esc(value.replace(/&#(\d+);/g, (entity, digits) => {
        const cp = Number(digits);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : entity;
      }));
    }
    /** @param {string} text */
    function inline(text, inCell = false) {
      // Parse source tokens once. Formatting must never run over generated tags
      // or their attribute values, which could turn nested Markdown into HTML.
      const pattern = new RegExp(codeSpan.source + /|(!?)\[([^\]]*)\]\(([^)]+)\)/.source + (inCell ? /|<pre><code>([\s\S]*?)<\/code><\/pre>|<code>([\s\S]*?)<\/code>/.source : '') +
        /|<a id="(?<anchor>sec-\d+(?:-node-[A-Za-z0-9%_.!~*'()-]+)?)"><\/a>/.source, 'g');
      let result = '', cursor = 0, match;
      while ((match = pattern.exec(text))) {
        result += textStyle(text.slice(cursor, match.index), inCell);
        // Recognise only publication-generated empty anchors, never arbitrary
        // authored HTML or event attributes.
        if (match.groups?.anchor !== undefined) result += '<a id="' + esc(match.groups.anchor) + '"></a>';
        else if (inCell && match[6] !== undefined) result += '<pre><code>' + literalCellCode(match[6]) + '</code></pre>';
        else if (inCell && match[7] !== undefined) result += '<code>' + plain(match[7]) + '</code>';
        else if (match[1] !== undefined) result += '<code>' + esc(codeContent(match[2])) + '</code>';
        else {
          const target = match[3] ? imgSrc(match[5].trim()) : assets.safeLinkHref(match[5].trim());
          result += !target ? plain(match[4]) : match[3]
            ? '<img src="' + esc(target) + '" alt="' + plain(match[4]) + '"/>'
            : '<a href="' + esc(target) + '">' + plain(match[4]) + '</a>';
        }
        cursor = pattern.lastIndex;
      }
      return result + textStyle(text.slice(cursor), inCell);
    }
    /** @param {string} line */
    function tableCells(line) {
      const cells = [];
      let cell = '', backslashes = 0;
      // The first pipe is the leading border. Each subsequent unescaped pipe ends a cell.
      for (const ch of line.trimEnd().slice(1)) {
        if (ch === '|' && backslashes % 2 === 0) {
          cells.push(cell.trim());
          cell = '';
        } else if (ch === '|') {
          cell = cell.slice(0, -1) + '|';
        } else {
          cell += ch;
        }
        backslashes = ch === '\\' ? backslashes + 1 : 0;
      }
      if (cell) cells.push(cell.trim());
      return cells;
    }
    const lines = md.split(/\n/);
    let html = '';
    let i = 0;
    while (i < lines.length) {
      let line = lines[i];
      const fence = /^(`{3,})([^`]*)$/.exec(line);
      if (fence) {
        const lang = fence[2].trim();
        let code = '';
        i++;
        const closing = new RegExp('^`{' + fence[1].length + ',}\\s*$');
        while (i < lines.length && !closing.test(lines[i])) { code += lines[i] + '\n'; i++; }
        i++;
        html += '<pre><code' + (lang ? ' class="language-' + esc(lang) + '"' : '') + '>' + esc(code.replace(/\n$/,'')) + '</code></pre>\n';
        continue;
      }
      const m = line.match(/^(#{1,3})\s+(.*)/);
      if (m) {
        const level = m[1].length;
        html += '<h' + level + '>' + inline(m[2]) + '</h' + level + '>\n';
        i++; continue;
      }
      if (/^---\s*$/.test(line)) { html += '<hr/>\n'; i++; continue; }
      if (/^>\s?/.test(line)) {
        let bq = '';
        while (i < lines.length && /^>\s?/.test(lines[i])) { bq += lines[i].replace(/^>\s?/, '') + '\n'; i++; }
        html += '<blockquote>' + renderMarkdownToHtml(bq) + '</blockquote>\n';
        continue;
      }
      if (line.startsWith('|') && lines[i + 1]?.startsWith('|')) {
        const header = tableCells(line), separator = tableCells(lines[i + 1]);
        // A literal pipe at the start of a CLI example is ordinary text.
        if (header.length && header.length === separator.length && separator.every(cell => /^:?-+:?$/.test(cell))) {
          i += 2;
          html += '<table><thead><tr>';
          header.forEach(h => html += '<th>' + inline(h, true) + '</th>');
          html += '</tr></thead><tbody>';
          while (i < lines.length && lines[i].startsWith('|')) {
            const cells = tableCells(lines[i++]);
            html += '<tr>';
            header.forEach((_, col) => html += '<td>' + inline(cells[col] || '', true) + '</td>');
            html += '</tr>';
          }
          html += '</tbody></table>\n';
          continue;
        }
      }
      const item = /^(?:[-*]|\d+\.)( +)/.exec(line);
      if (item) {
        const ordered = /^\d/.test(line), tag = ordered ? 'ol' : 'ul';
        const marker = ordered ? /^\d+\. +/ : /^[-*] +/;
        html += '<' + tag + '>';
        while (i < lines.length) {
          const prefix = marker.exec(lines[i])?.[0];
          if (!prefix) break;
          const content = [lines[i].slice(prefix.length)];
          i++;
          while (i < lines.length) {
            if (!lines[i].trim()) {
              let next = i + 1;
              while (next < lines.length && !lines[next].trim()) next++;
              if (next < lines.length && lines[next].startsWith(' '.repeat(prefix.length))) {
                content.push(...lines.slice(i, next).map(() => ''));
                i = next;
              } else { i = next; break; }
            } else if (lines[i].startsWith(' '.repeat(prefix.length))) {
              content.push(lines[i].slice(prefix.length));
              i++;
            } else break;
          }
          const first = content[0];
          const blockStart = /^(?:`{3,}|#{1,3} |[-*] |\d+\. |>|\|)/.test(first);
          html += '<li>' + (content.length === 1 && !blockStart ? inline(first) : renderMarkdownToHtml(content.join('\n'))) + '</li>';
        }
        html += '</' + tag + '>\n';
        continue;
      }
      if (line.trim() === '') { i++; continue; }
      let para = line;
      i++;
      while (i < lines.length && lines[i].trim() !== '' && !/^(#{1,3}\s|```|>|\||[-*]\s|\d+\.\s|---)/.test(lines[i])) {
        para += ' ' + lines[i]; i++;
      }
      html += '<p>' + inline(para) + '</p>\n';
    }
    return html;
  }


  const api = { highlightMarkdown, renderMarkdownToHtml };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaMarkdownPreview = api;
})(typeof window === 'undefined' ? globalThis : window);
