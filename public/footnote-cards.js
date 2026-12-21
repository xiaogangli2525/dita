// @ts-check
'use strict';
(function (root) {
  /** @typedef {ReturnType<typeof DitaManualDomain.listNotes>['notes'][number]} Note
   * @typedef {(note:Note)=>void} Action */
  /** @template {keyof HTMLElementTagNameMap} T @param {T} tag @param {string} cls @param {string} [text] */
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** @param {HTMLElement} list @param {{locate:Action,edit:Action,rules:Action}} actionsFor */
  function createList(list, actionsFor) {
    /** @type {Set<string>} */
    const expandedContexts = new Set();
    /** @type {Set<string>} */
    const full = new Set();
    function clear() { expandedContexts.clear(); full.clear(); }
    /** @param {readonly Note[]} matches @param {string} term @param {number} total @param {boolean} preserve */
    function render(matches, term, total, preserve) {
      const highlight = term && new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
      /** @param {keyof HTMLElementTagNameMap} tag @param {string} cls @param {string} value */
      function marked(tag, cls, value) {
        const match = highlight && highlight.exec(value);
        if (!match) return el(tag, cls, value);
        const node = el(tag, cls);
        node.append(value.slice(0, match.index), el('mark', '', match[0]), value.slice(match.index + match[0].length));
        return node;
      }
      const top = list.getBoundingClientRect().top;
      const anchor = preserve && Array.from(list.children).find(child => child.getBoundingClientRect().bottom > top);
      const offset = anchor ? anchor.getBoundingClientRect().top - top : 0;
      const scroll = preserve ? list.scrollTop : 0;
      list.replaceChildren();
      if (!matches.length) list.append(el('p', 'footnote-empty', total ? '没有匹配注脚。试试其他型号，或取消“仅看待确认”。' : '还没有注脚。在编写模式将光标放到正文文字后，点击“新增注脚”。'));
      const content = document.createDocumentFragment();
      for (const note of matches) {
        const card = el('article', 'footnote-card');
        const header = el('div', 'footnote-card-heading');
        header.append(el('span', 'footnote-number', note.label || String(note.index + 1)),
          marked('span', !note.unmarked ? 'footnote-model-badge' : 'footnote-unassigned', note.common ? '已确认通用' : note.conditions.join(' ∩ ') || '待确认适用范围'));
        const text = note.text || (note.referenced ? '引用注脚，请在引用源中维护。' : '（空注脚）');
        const excerpt = Array.from(text.split('\n').slice(0, 3).join('\n')).slice(0, 150).join('').trimEnd();
        const key = JSON.stringify([note.path, note.xmlPath, note.publicationPath]);
        card.dataset.note = key; card.dataset.noteIndex = String(note.index);
        card.setAttribute('aria-label', '注脚 ' + (note.label || String(note.index + 1)));
        let body = marked('p', 'footnote-text', text);
        card.append(header, body);
        if (excerpt !== text) {
          const toggle = el('button', 'footnote-read-more');
          toggle.type = 'button';
          /** @param {boolean} open */
          function show(open) {
            const next = marked('p', 'footnote-text', open ? text : excerpt + '…');
            body.replaceWith(next);
            body = next;
            toggle.textContent = open ? '收起全文' : '展开全文';
            toggle.setAttribute('aria-expanded', String(open));
          }
          show(full.has(key) || Boolean(highlight && highlight.test(text) && !highlight.test(excerpt)));
          toggle.addEventListener('click', () => {
            const open = toggle.getAttribute('aria-expanded') !== 'true';
            if (open) full.add(key);
            else full.delete(key);
            show(open);
          });
          card.append(toggle);
        }
        const actions = el('div', 'footnote-actions');
        const locate = el('button', '', '定位正文'); locate.type = 'button'; locate.addEventListener('click', () => actionsFor.locate(note));
        const edit = el('button', 'footnote-edit-button', '编辑注脚'); edit.type = 'button';
        edit.title = note.reused ? '打开公共注脚引用源进行修改' : '修改内容与适用型号';
        if (note.reused) edit.textContent = '编辑引用源';
        edit.addEventListener('click', () => actionsFor.edit(note));
        const rules = el('button', '', '导出型号规则'); rules.type = 'button'; rules.addEventListener('click', () => actionsFor.rules(note));
        actions.append(edit, locate, rules); card.append(actions);
        const context = el('details', 'footnote-card-context');
        const hiddenHit = highlight && !card.querySelector('mark') &&
          [note.context, note.path].some(value => value && highlight.test(value));
        context.open = expandedContexts.has(key) || Boolean(hiddenHit);
        const disclosure = el('summary', '', '命令上下文与来源');
        disclosure.addEventListener('click', () => {
          if (context.open) expandedContexts.delete(key);
          else expandedContexts.add(key);
        });
        context.append(disclosure);
        if (note.context) context.append(marked('p', 'footnote-context', note.context));
        context.append(el('p', 'note-card-impact', (note.reused ? '公共来源 · ' : '本地注脚 · ') + (note.usages?.length || 0) + ' 处使用（当前手册）'),
          marked('small', 'footnote-path', note.path));
        card.append(context); content.append(card);
      }
      list.append(content);
      const target = anchor && Array.from(list.children).find(child => child.getAttribute('data-note') === anchor.getAttribute('data-note'));
      list.scrollTop = target ? list.scrollTop + target.getBoundingClientRect().top - top - offset : scroll;
    }
    /** @param {Note|null} note */
    function highlight(note) {
      list.querySelector('[aria-current="location"]')?.removeAttribute('aria-current');
      if (!note) return false;
      const card = list.querySelector('[data-note-index="' + note.index + '"]');
      if (!card || card.getAttribute('data-note') !== JSON.stringify([note.path,note.xmlPath,note.publicationPath])) return false;
      card.setAttribute('aria-current','location');
      const area = list.getBoundingClientRect(), box = card.getBoundingClientRect();
      if (box.top < area.top || box.bottom > area.bottom) list.scrollTop += box.top - area.top - 3;
      return true;
    }
    return { render, clear, highlight };
  }
  const api = { createList };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaFootnoteCards = api;
})(typeof window === 'undefined' ? globalThis : window);
