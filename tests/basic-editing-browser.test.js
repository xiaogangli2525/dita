'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright-core'), iconv = require('iconv-lite');

test('basic writing commands preserve content, structure, applicability and undo ownership', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-basic-writing-')), repo = path.join(temp, 'docs'); await fs.mkdir(repo);
  const original = '<?xml version="1.0" encoding="GBK"?>\r\n<!--keep--><topic id="a"><title>手册标题</title><body>\r\n' +
    '<p id="conditioned" product="M100">型号段落</p><p id="different" product="M200">另一型号</p>\r\n' +
    '<p id="plain">ABCDEF</p><p id="tail">GHIJKL</p><p id="rich"><b id="bold">前半后半</b></p>\r\n' +
    '<ul id="list"><li id="one">ONE</li><li id="two">TWO</li><li id="three">THREE</li></ul>\r\n' +
    '<codeblock id="code">AT+OPEN\r\n    AT+SEND</codeblock>\r\n' +
    '<table id="params"><tgroup cols="2"><thead><row><entry>参数</entry><entry>说明</entry></row></thead><tbody><row><entry>A</entry><entry>B</entry></row></tbody></tgroup></table>\r\n' +
    '<table id="merged"><tgroup cols="2"><colspec colname="c1"/><colspec colname="c2"/><tbody><row><entry namest="c1" nameend="c2">合并</entry></row></tbody></tgroup></table>\r\n' +
    '<p id="notes">注脚前<fn product="M100">适用说明</fn>注脚后</p>\r\n' +
    '<p id="picture"><image id="pic" href="assets/one.svg" width="80mm"><alt id="alt-id">原图说明</alt><longdescref href="b.dita"/></image></p>\r\n' +
    '<p id="links"><xref id="link" href="b.dita#b" outputclass="keep"><b id="link-bold">已有</b>链接</xref></p>\r\n' +
    '</body></topic>\r\n<?tail keep?>';
  const other = '<topic id="b"><title>另一个文档</title><body><p id="other">保持另一章</p></body></topic>', map = '<map><title>功能手册</title><topicref href="a.dita"/><topicref href="b.dita"/></map>';
  await fs.writeFile(path.join(repo, 'a.dita'), iconv.encode(original, 'gbk')); await fs.writeFile(path.join(repo, 'b.dita'), other); await fs.writeFile(path.join(repo, 'main.ditamap'), map);
  await fs.mkdir(path.join(repo, 'assets'));
  for (const name of ['one', 'two']) await fs.writeFile(path.join(repo, 'assets', name + '.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="green"/></svg>');
  for (const args of [['init'], ['add', '.'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture']]) execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  const port = await new Promise(resolve => { const socket = net.createServer(); socket.listen(0, '127.0.0.1', () => { const number = socket.address().port; socket.close(() => resolve(number)); }); });
  const server = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, DOCS_ROOT: repo, REPOSITORIES_ROOT: temp, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser;
  t.after(async () => { await browser?.close(); if (server.exitCode == null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); } await fs.rm(temp, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('server timeout')), 10000); server.stdout.once('data', () => { clearTimeout(timer); resolve(); }); server.once('error', reject); });
  browser = await chromium.launch({ headless: true, ...(process.env.DITA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DITA_CHROMIUM_EXECUTABLE } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); page.setDefaultTimeout(10000);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + port); await page.waitForFunction(() => window.DitaApp?.state.root);
  const current = (file = 'a.dita') => page.evaluate(file => window.DitaApp.state.filesMap.get(file).current, file);
  const open = async file => { await page.click('[data-view=search]'); await page.fill('#workspaceSearchInput', file); await page.locator('.workspace-result').filter({ hasText: file }).click(); await page.waitForFunction(file => window.DitaApp.state.activePath === file, file); };
  const reset = async () => page.evaluate(original => { const A = window.DitaApp, file = A.state.filesMap.get('a.dita'); A.setFileContent(file, original); file.history = { undo: [], redo: [] }; }, original);
  async function select(selector, start, end = start, endSelector = selector) {
    await page.locator(selector).click();
    await page.evaluate(({ selector, start, end, endSelector }) => {
      function point(selector, offset) { const block = document.querySelector(selector), walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT); let node; while ((node = walker.nextNode())) { if (offset <= node.length) return [node, offset]; offset -= node.length; } return [block, block.childNodes.length]; }
      const range = document.createRange(); range.setStart(...point(selector, start)); range.setEnd(...point(endSelector, end));
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); document.dispatchEvent(new Event('selectionchange'));
    }, { selector, start, end, endSelector });
  }
  const undo = () => page.click('#authorUndoButton');
  const redo = () => page.click('#authorRedoButton');
  async function paste(text, html = '') {
    await page.evaluate(async ({ text, html }) => { const data = { 'text/plain': new Blob([text], { type: 'text/plain' }) }; if (html) data['text/html'] = new Blob([html], { type: 'text/html' }); await navigator.clipboard.write([new ClipboardItem(data)]); }, { text, html });
    await page.keyboard.press('Control+v');
  }
  async function preserved() {
    const content = await current(); assert.ok(content.startsWith('<?xml version="1.0" encoding="GBK"?>\r\n<!--keep-->')); assert.ok(content.endsWith('\r\n<?tail keep?>'));
    assert.match(content, /<fn product="M100">适用说明<\/fn>/);
    const ids = await page.evaluate(content => [...new DOMParser().parseFromString(content, 'application/xml').querySelectorAll('[id]')].map(node => node.id), content); assert.equal(new Set(ids).size, ids.length);
  }
  await open('a.dita');
  t.beforeEach(async () => { await page.evaluate(() => { document.querySelectorAll('dialog[open]').forEach(node => node.close()); window.DitaApp.setMode('visual'); }); await reset(); });

  async function compose(text = '中') {
    const session = await page.context().newCDPSession(page);
    try {
      const before = await current();
      await session.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 });
      assert.equal(await current(), before);
      if (text) await session.send('Input.insertText', { text });
      else await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    } finally { await session.detach(); }
  }
  const undoCount = () => page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').history.undo.length);
  await t.test('native composition cannot erase a footnote, cross model boundaries or overwrite adjacent cells', async () => {
    // The selection includes the marker text. Resolve its initial [?] label
    // before comparing the exact selection across a native composition.
    await page.evaluate(async () => { await window.DitaApp.notePresentation.ready(); });
    assert.equal(await page.locator('#notes .fn-ref').textContent(), '[1]');
    for (const args of [['#notes', 1, 8], ['#conditioned', 1, 2, '#different'], ['#params td:first-child', 0, 1, '#params td:last-child']]) {
      await select(...args);
      const selection = await page.evaluate(() => getSelection().toString());
      if (args[0] === '#notes') assert.equal(selection, '脚前[1]注脚');
      await compose();
      assert.equal(await current(), original); assert.equal(await undoCount(), 0);
      assert.equal(await page.evaluate(() => getSelection().toString()), selection);
      assert.match(await page.locator('#status').innerText(), /注脚|条件|段落/);
    }
    await select('#merged td', 0, 2); await compose();
    assert.equal(await current(), original.replace('合并', '中')); assert.equal(await undoCount(), 1);
    await undo(); assert.equal(await current(), original);
  });
  await t.test('native composition across compatible paragraphs keeps the surviving anchor and one undo step', async () => {
    await select('#plain', 2, 3, '#tail');
    await compose(''); assert.equal(await current(), original); assert.equal(await undoCount(), 0);
    await compose('中文');
    const expected = original.replace('ABCDEF</p><p id="tail">GHIJKL', 'AB中文<ph id="tail">JKL</ph>');
    assert.equal(await current(), expected); assert.equal(await undoCount(), 1);
    await undo(); assert.equal(await current(), original);
    await redo(); assert.equal(await current(), expected);
  });

  await t.test('Enter in a title retains its complete text through save and mode changes', async () => {
    await select('#visualEditor h2', 2); await page.keyboard.press('Enter'); assert.equal(await current(), original); assert.equal(await page.locator('#visualEditor h2').textContent(), '手册标题');
    await page.keyboard.insertText('新正文'); await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('a.dita').dirty);
    assert.match(iconv.decode(await fs.readFile(path.join(repo, 'a.dita')), 'gbk'), /<title>手册标题<\/title>/);
    await page.evaluate(() => { window.DitaApp.setMode('editor'); window.DitaApp.setMode('visual'); }); assert.equal(await page.locator('#visualEditor h2').textContent(), '手册标题'); await reset();
  });
  await t.test('paragraph splitting preserves conditions, mixed inline text, unique IDs and exact undo', async () => {
    await select('#conditioned', 2); await page.keyboard.press('Enter'); assert.match(await current(), /<p id="conditioned" product="M100">型号<\/p>\s*<p product="M100">段落<\/p>/); await undo(); assert.equal(await current(), original);
    await select('#rich', 2); await page.keyboard.press('Enter'); const changed = await current(); assert.match(changed, /<p id="rich"><b id="bold">前半<\/b><\/p>\s*<p><b>后半<\/b><\/p>/); await preserved(); await undo(); assert.equal(await current(), original); await redo(); assert.equal(await current(), changed); await undo();
  });
  await t.test('code Enter and Tab preserve literal newlines and indentation without HTML tags', async () => {
    await select('#code', 20); await page.keyboard.press('Enter'); assert.match(await current(), / {4}AT\+SEND\r\n {4}<\/codeblock>/); assert.doesNotMatch(await current(), /<br/); await undo(); assert.equal(await current(), original);
    await select('#code', 7); await page.keyboard.press('Tab'); assert.match(await current(), /AT\+OPEN {4}\r\n/); await undo();
    await select('#code', 0, 20); await page.keyboard.press('Tab'); assert.match(await current(), / {4}AT\+OPEN\r\n {8}AT\+SEND/); await page.keyboard.press('Shift+Tab'); assert.equal(await current(), original); await reset();
  });
  await t.test('empty list Enter exits to a paragraph; Tab and Shift+Tab change list hierarchy', async () => {
    await select('#three', 5); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); assert.match(await current(), /<\/ul>\s*<p\/>\s*<codeblock/); assert.doesNotMatch(await current(), /<div|<br/); await undo(); await undo(); assert.equal(await current(), original);
    await select('#two', 2); await page.keyboard.press('Tab'); assert.match(await current(), /<li id="one">ONE<ul><li id="two">TWO<\/li><\/ul><\/li>/); await page.keyboard.press('Shift+Tab'); assert.equal(await current(), original); await reset();
  });
  await t.test('merges retain anchors while differing applicability and protected selections are blocked', async () => {
    await select('#different', 0); await page.keyboard.press('Backspace'); assert.equal(await current(), original); assert.match(await page.locator('#status').textContent(), /适用条件/);
    await select('#tail', 0); await page.keyboard.press('Backspace'); assert.match(await current(), /<p id="plain">ABCDEF<ph id="tail"\/>GHIJKL<\/p>/); await undo(); assert.equal(await current(), original);
    await select('#notes', 0, 8); await page.keyboard.insertText('不能覆盖'); assert.equal(await current(), original);
    await select('#notes', 3); await page.keyboard.press('Delete'); assert.equal(await current(), original); assert.match(await page.locator('#status').textContent(), /受保护/);
    await page.evaluate(() => { const A = window.DitaApp, file = A.state.filesMap.get('a.dita'); A.setFileContent(file, file.current.replace('<p id="plain">', '<p id="plain" conref="b.dita#b/other">')); });
    const referenced = await current(); await select('#plain', 3); await page.keyboard.insertText('不得改写引用'); assert.equal(await current(), referenced); await reset();
  });
  await t.test('cross-paragraph paste and typing are atomic and retain unselected prefix and tail', async () => {
    await select('#plain', 3, 3, '#tail'); await paste('替换'); assert.match(await current(), /<p id="plain">ABC替换<ph id="tail">JKL<\/ph><\/p>/); await undo(); assert.equal(await current(), original);
    await select('#plain', 3, 3, '#tail'); await page.keyboard.insertText('键入'); assert.match(await current(), /ABC键入<ph id="tail">JKL/); await undo(); assert.equal(await current(), original);
    await select('#conditioned', 1, 2, '#different'); await paste('拒绝'); assert.equal(await current(), original); assert.match(await page.locator('#status').textContent(), /适用条件/);
    await select('#plain', 3, 3, '#tail'); await paste('外部\n文字', '<p><strong>外部</strong></p><p>文字</p>'); assert.match(await current(), /<p><b>外部<\/b><\/p>/); assert.match(await current(), /<ph id="tail">JKL<\/ph>/); await undo(); assert.equal(await current(), original);
  });
  await t.test('dragging the column edge creates colspecs once, cancels cleanly and exports the edited ratio', async () => {
    const cell = page.locator('#params th').first(), guide = page.locator('.column-guide');
    await cell.evaluate(node => node.scrollIntoView({block:'center'}));
    const bounds = await cell.boundingBox();
    const x = bounds.x + bounds.width - 1, y = bounds.y + bounds.height/2;
    async function start() {
      await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+70,y,{steps:4});
      await guide.waitFor(); assert.match(await guide.textContent(),/\*.*·.*\*/);
    }
    await start(); assert.equal(await current(), original);
    await page.keyboard.press('Escape'); await page.mouse.up(); assert.ok(await guide.isHidden());
    assert.equal(await undoCount(),0);
    await start(); await page.mouse.up();
    const changed = await current();
    const widths = [...changed.matchAll(/colwidth="([\d.]+)\*"/g)].map(match=>Number(match[1]));
    assert.equal(widths.length,2); assert.equal(widths[0]+widths[1],2); assert.ok(widths[0]>1);
    assert.equal(changed.replace(/<colspec [^>]+colwidth="[^"]+"\/>/g,''),original);
    assert.ok(Math.abs((await cell.boundingBox()).width-bounds.width-70)<2);
    assert.equal(await undoCount(),1);
    await undo(); assert.equal(await current(),original);
    await page.click('#authorRedoButton'); assert.equal(await current(),changed);
    const html = await page.evaluate(([xml,linked])=>window.DitaVisualCore.exportMapToHtml({
      map:{title:'手册',children:[{type:'file',path:'a.dita'},{type:'file',path:'b.dita'}]}, files:new Map([['a.dita',{current:xml}],['b.dita',{current:linked}]])
    }),[changed,other]);
    assert.ok(html.includes('width:' + widths[0]/2*100 + '%'));
    await undo(); assert.equal(await current(),original);
    await page.click('#previewButton'); await cell.evaluate(el=>el.scrollIntoView({block:'center'}));
    await page.mouse.move(x,y); assert.ok(await guide.isHidden());
  });
  await t.test('keyboard navigation retargets table actions before inserting a column', async () => {
    await select('#params td:first-child', 0);
    await require('./browser-ui').openProperties(page);
    await select('#params td:first-child', 0);
    await page.keyboard.press('Tab');
    const heading = page.locator('#params thead .active-column');
    assert.deepEqual(await heading.allTextContents(), ['说明']);
    await page.keyboard.press('Shift+Tab');
    assert.deepEqual(await heading.allTextContents(), ['参数']);
    await page.keyboard.press('Tab');
    const label = await page.locator('#contextToolbar .context-label').innerText();
    assert.equal(await current(), original);
    await page.click('[data-context-action="col-after"]');
    assert.deepEqual(await page.locator('#params tbody td').allTextContents(), ['A', 'B', '']);
    assert.match(label, /正文第 1 行.*第 2 列.*说明/);
    await undo();
    assert.equal(await current(), original);
    const fixture = original.replace('<entry>说明</entry>', '<entry>' + '长参数说明'.repeat(20) + '</entry>');
    await page.evaluate(content => { const A = window.DitaApp; A.setFileContent(A.state.filesMap.get('a.dita'), content); }, fixture);
    await select('#params td:last-child', 0);
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      await require('./browser-ui').openProperties(page);
      assert.ok(await page.locator('#contextToolbar').evaluate(node => node.clientWidth > 0 && node.scrollWidth <= node.clientWidth + 1));
      const positions = await page.locator('#contextToolbar button').evaluateAll(nodes => nodes.map(node => node.offsetLeft));
      assert.deepEqual(positions.slice(0, 3), positions.slice(3, 6));
      assert.equal(positions[2], positions[7]);
      assert.ok((await page.locator('#contextToolbar .context-label').getAttribute('title')).endsWith('长参数说明'.repeat(20)));
    } finally { await page.setViewportSize({ width: 1440, height: 1000 }); }
    await select('#plain', 0);
    assert.equal(await heading.count(), 0);
    assert.equal(await current(), fixture);
    await require('./browser-ui').closePanel(page);
  });
  await t.test('opening and closing settings keeps a visible cell in place without chasing an offscreen selection', async () => {
    const source = original.replace('<body>', '<body>' + ('<p>' + '参数说明与默认值'.repeat(22) + '</p>').repeat(18))
      .replace('</body>', '<p>' + '后续内容'.repeat(500) + '</p></body>');
    await page.evaluate(content => { const A = window.DitaApp; A.setFileContent(A.state.filesMap.get('a.dita'), content); }, source);
    const cell = page.locator('#params td:first-child');
    await cell.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await cell.click();
    const top = () => cell.evaluate(node => node.getBoundingClientRect().top);
    const initial = await top();
    const ui = require('./browser-ui');
    await ui.openProperties(page);
    const width = () => page.locator('#params').evaluate(table => table.getBoundingClientRect().width);
    const narrow = await width();
    await page.click('.table-expand');
    await page.waitForSelector('.layout.table-focus');
    assert.ok(await width() > narrow + 200);
    assert.ok(await cell.evaluate(node => node.contains(getSelection().focusNode)));
    assert.equal(await current(), source);
    await page.keyboard.press('Escape'); await page.waitForSelector('.table-expand');
    assert.equal(await width(), narrow);
    assert.ok(Math.abs(await top() - initial) <= 2);
    await ui.closePanel(page);
    assert.ok(Math.abs(await top() - initial) <= 2);
    const editor = page.locator('#visualEditor');
    await editor.evaluate(node => { node.scrollTop = 0; });
    await ui.openProperties(page);
    assert.equal(await editor.evaluate(node => node.scrollTop), 0);
    assert.equal(await current(), source);
    await ui.closePanel(page);
  });
  await t.test('merged table coordinates include occupied columns and preserve editing restrictions', async () => {
    const source = original.replace(/<table id="merged">.*?<\/table>/, '<table id="merged"><tgroup cols="3">' +
      '<colspec colname="c1"/><colspec colname="c2"/><colspec colname="c3"/>' +
      '<thead><row><entry>参数</entry><entry>默认值</entry><entry>范围</entry></row></thead>' +
      '<tbody><row><entry morerows="1">跨行</entry><entry namest="c2" nameend="c3">跨列</entry></row>' +
      '<row><entry>甲</entry><entry>乙</entry></row></tbody></tgroup></table>');
    await page.evaluate(content => { const A = window.DitaApp; A.setFileContent(A.state.filesMap.get('a.dita'), content); }, source);
    await require('./browser-ui').openProperties(page);
    const location = page.locator('#contextToolbar .context-label'), heading = page.locator('#merged th.active-column');
    await select('#merged tbody tr:first-child td:first-child', 1);
    assert.equal(await location.innerText(), '正文第 1–2 行 · 第 1 列 · 参数');
    await select('#merged tbody tr:first-child td:last-child', 1);
    assert.deepEqual(await heading.allTextContents(), ['默认值', '范围']);
    assert.equal(await location.innerText(), '正文第 1 行 · 第 2–3 列 · 默认值 / 范围');
    await select('#merged tbody tr:last-child td:first-child', 1);
    assert.deepEqual(await heading.allTextContents(), ['默认值']);
    assert.equal(await location.innerText(), '正文第 2 行 · 第 2 列 · 默认值');
    assert.ok(await page.locator('[data-context-action="col-delete"]').isDisabled());
    assert.equal(await page.locator('[aria-label="当前列宽"]').count(), 0);
    const canResize = await page.evaluate(content => {
      const table = new DOMParser().parseFromString(content,'application/xml').querySelector('#merged');
      const probe = () => {
        try { window.DitaTableCore.columnPair(table,table.querySelector('thead entry')); return true; }
        catch { return false; }
      };
      const vertical = probe();
      const tbody = table.querySelector('tbody');
      tbody.lastElementChild.remove();
      tbody.querySelector('entry').removeAttribute('morerows');
      const partial = probe();
      tbody.querySelector('entry').remove();
      tbody.querySelector('entry').setAttribute('namest','c1');
      return [vertical,partial,probe()];
    },source);
    assert.deepEqual(canResize,[false,false,true]);
    await select('#plain', 1); assert.equal(await heading.count(), 0);
    assert.equal(await current(), source);
    await require('./browser-ui').closePanel(page);
  });
  await t.test('Tab moves across header, body and empty cells without cloning or editing the topic', async () => {
    const source = original.replace('<entry>A</entry><entry>B</entry>', '<entry/><entry><p>B</p></entry>');
    await page.evaluate(source => { const A = window.DitaApp; A.setFileContent(A.state.filesMap.get('a.dita'), source); }, source);
    await select('#params th:last-child', 1);
    const result = await page.evaluate(() => {
      const A = window.DitaApp, host = A.dom.visualEditor, table = document.getElementById('params'), file = A.state.filesMap.get('a.dita');
      const depth = file.history.undo.length, dirty = file.dirty, clone = host.cloneNode;
      let clones = 0;
      host.cloneNode = function (deep) { clones++; return clone.call(this, deep); };
      function tab(shiftKey = false, isComposing = false) {
        host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, isComposing, bubbles: true, cancelable: true }));
        const node = getSelection().anchorNode;
        return Array.from(table.querySelectorAll('th,td')).findIndex(cell => cell.contains(node));
      }
      try {
        const cells = [tab(false, true), tab(), tab(), tab(true), tab(true)];
        return { cells, clones, changed: file.dirty !== dirty || file.history.undo.length !== depth };
      } finally { delete host.cloneNode; }
    });
    assert.deepEqual(result, { cells: [1, 2, 3, 2, 1], clones: 0, changed: false });
    assert.equal(await current(), source);
  });
  await t.test('table navigation revalidates once after editing the same live table', async () => {
    await select('#params td:first-child', 1);
    const result = await page.evaluate(() => {
      const host = window.DitaApp.dom.visualEditor, table = host.querySelector('#params');
      const inspect = window.DitaTableCore.inspect, versions = [];
      window.DitaTableCore.inspect = node => { versions.push(node.querySelector('tbody entry').textContent); return inspect(node); };
      const tab = shiftKey => host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
      try {
        tab(false); tab(true);
        const text = table.querySelector('td').firstChild;
        text.appendData('甲'); getSelection().collapse(text, text.length);
        host.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: '甲', bubbles: true }));
        tab(false); tab(true);
        return { versions, sameTable: table === host.querySelector('#params') };
      } finally { window.DitaTableCore.inspect = inspect; }
    });
    assert.deepEqual(result, { versions: ['A', 'A甲'], sameTable: true });
    assert.equal(await current(), original.replace('<entry>A</entry>', '<entry>A甲</entry>'));
    await undo(); assert.equal(await current(), original);
  });
  await t.test('a paragraph split reuses the validated XML when rendering the edit', async () => {
    await select('#plain', 3);
    const result = await page.evaluate(() => {
      const parser = DOMParser.prototype.parseFromString, sources = [];
      DOMParser.prototype.parseFromString = function (source, type) { sources.push(source); return parser.call(this, source, type); };
      try {
        window.DitaApp.dom.visualEditor.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertParagraph', bubbles: true, cancelable: true }));
        const content = window.DitaApp.state.filesMap.get('a.dita').current;
        return { parses: sources.filter(source => source === content).length, content };
      } finally { DOMParser.prototype.parseFromString = parser; }
    });
    assert.match(result.content, /<p id="plain">ABC<\/p>\s*<p>DEF<\/p>/);
    assert.equal(result.parses, 1);
    await undo(); assert.equal(await current(), original);
  });
  await t.test('table dialog sets header and dimensions; Tab navigates cells and appends one undoable row', async () => {
    await select('#plain', 3); await page.selectOption('#authorInsertSelect', 'table'); await page.fill('#tableRows', '2'); await page.fill('#tableCols', '3'); await page.click('#tableInsertForm button[type=submit]');
    assert.equal(await page.locator('#tableInsertDialog').evaluate(node => node.open), false); assert.match(await current(), /<tgroup cols="3"><thead>/); const inserted = await current(); assert.equal(await page.locator('#visualEditor table').count(), 3); await undo(); assert.equal(await current(), original); await redo(); assert.equal(await current(), inserted); await undo();
    await select('#params td:first-child', 1); await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => getSelection().anchorNode.parentElement.closest('td').textContent), 'B'); await page.keyboard.press('Tab'); assert.equal(await page.locator('#params tbody tr').count(), 2); const changed = await current(); await undo(); assert.equal(await current(), original); await redo(); assert.equal(await current(), changed); await undo();
    await select('#merged td', 1); await page.keyboard.press('Tab'); assert.equal(await current(), original); assert.match(await page.locator('#status').textContent(), /合并单元格/);
  });
  await t.test('paragraph/list/note/code conversions retain text and footnotes and are undoable', async () => {
    await select('#plain', 1, 3, '#tail'); await page.selectOption('#authorBlockSelect', 'ol'); assert.match(await current(), /<ol><li id="plain">ABCDEF<\/li><li id="tail">GHIJKL<\/li><\/ol>/); await undo(); assert.equal(await current(), original);
    await select('#two', 1); await page.selectOption('#authorBlockSelect', 'p'); assert.match(await current(), /<\/ul>\s*<p id="two">TWO<\/p>\s*<ul><li id="three">THREE/); await undo(); assert.equal(await current(), original);
    await select('#plain', 2); await page.selectOption('#authorBlockSelect', 'note:warning'); assert.match(await current(), /<note id="plain" type="warning">ABCDEF<\/note>/); await undo();
    await select('#notes', 1); await page.selectOption('#authorBlockSelect', 'ul'); await preserved(); await undo(); assert.equal(await current(), original);
    await select('#plain', 1); await page.selectOption('#authorBlockSelect', 'codeblock'); assert.match(await current(), /<codeblock id="plain">ABCDEF<\/codeblock>/); await undo(); assert.equal(await current(), original);
  });
  await t.test('double-click image edits file, alt and size while retaining child XML and undo', async () => {
    assert.equal(await page.locator('#pic').getAttribute('alt'), '原图说明');
    await require('./browser-ui').openProperties(page); await page.locator('#pic').click(); await page.click('[data-context-action="edit-resource"]'); await page.waitForFunction(() => document.getElementById('resourceTarget').options.length > 1); await page.click('#resourceClose'); await require('./browser-ui').closePanel(page);
    await page.locator('#pic').dblclick(); await page.waitForFunction(() => document.getElementById('resourceTarget').options.length > 1);
    assert.equal(await page.inputValue('#resourceLabel'), '原图说明'); await page.selectOption('#resourceTarget', { label: 'assets/two.svg' }); await page.fill('#resourceLabel', '替换后的图'); await page.fill('#resourceWidth', '50%'); await page.click('#resourceForm button[type=submit]');
    assert.match(await current(), /<image id="pic" href="assets\/two.svg" width="50%"><alt id="alt-id">替换后的图<\/alt><longdescref href="b.dita"\/><\/image>/); assert.equal(await page.locator('#pic').evaluate(node => node.style.width), '50%'); const edited = await current(); await undo(); assert.equal(await current(), original); await redo(); assert.equal(await current(), edited); await undo();
    await select('#plain', 3); await page.keyboard.insertText('X'); await preserved(); assert.match(await current(), /<alt id="alt-id">原图说明<\/alt><longdescref href="b.dita"\/>/); await undo(); assert.equal(await current(), original);
  });
  await t.test('double-click links edits address and label without deleting inline identities', async () => {
    await page.locator('#link-bold').click(); await require('./browser-ui').openProperties(page); assert.equal(await page.locator('#inspectorElement').textContent(), '链接'); assert.ok(await page.locator('[data-context-action="edit-resource"]').isVisible()); await require('./browser-ui').closePanel(page);
    await page.locator('#link').dblclick(); await page.waitForFunction(() => document.getElementById('resourceTarget').options.length > 0); await page.fill('#resourceHref', 'https://example.invalid/guide'); await page.fill('#resourceLabel', '新链接'); await page.click('#resourceForm button[type=submit]');
    assert.match(await current(), /<xref id="link" href="https:\/\/example.invalid\/guide" outputclass="keep" scope="external"><b id="link-bold">新链接<\/b><\/xref>/); await undo(); assert.equal(await current(), original);
    await page.locator('#link').dblclick(); await page.waitForFunction(() => document.getElementById('resourceTarget').options.length > 0); await page.fill('#resourceHref', 'javascript:alert(1)'); await page.click('#resourceForm button[type=submit]'); assert.equal(await current(), original); assert.match(await page.locator('#resourceError').textContent(), /有效/); await page.click('#resourceClose');
  });
  await t.test('stale dialogs do not overwrite newer content; compact screens keep controls reachable', async () => {
    await select('#plain', 1); await page.selectOption('#authorInsertSelect', 'table'); await page.evaluate(() => { const A = window.DitaApp, file = A.state.filesMap.get('a.dita'); A.setFileContent(file, file.current.replace('ABCDEF', 'NEWER')); }); await page.click('#tableInsertForm button[type=submit]'); assert.match(await page.locator('#tableInsertError').textContent(), /变化/); assert.match(await current(), /NEWER/); await page.click('#tableInsertCancel'); await reset();
    await page.setViewportSize({ width: 390, height: 844 }); await select('#plain', 1); await page.selectOption('#authorInsertSelect', 'table'); assert.ok(await page.locator('#tableInsertForm button[type=submit]').isVisible()); assert.ok(await page.locator('#tableCols').isVisible()); await page.click('#tableInsertCancel'); await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await t.test('content settings keep XML fields collapsed and remove duplicate insertion controls', async () => {
    await select('#conditioned', 1); await require('./browser-ui').openProperties(page);
    assert.equal(await page.locator('#inspectorTitle').textContent(), '内容设置'); assert.equal(await page.locator('#inspectorElement').textContent(), '段落');
    assert.equal(await page.locator('#advancedAttributes').evaluate(node => node.open), false); assert.equal(await page.locator('input[data-attribute="product"]').isVisible(), false);
    assert.match(await page.locator('.content-condition').textContent(), /M100/); assert.match(await page.locator('.content-condition').textContent(), /不据此隐藏整段正文/);
    assert.equal(await page.locator('[data-context-action="before"],[data-context-action="after"]').count(), 0);
    await page.click('#advancedAttributes > summary'); await page.fill('input[data-attribute="product"]', 'M200'); await page.locator('input[data-attribute="product"]').press('Tab');
    assert.match(await current(), /id="conditioned" product="M200"/); assert.equal(await page.locator('#advancedAttributes').evaluate(node => node.open), true);
    await page.fill('input[data-attribute="id"]', 'renamed'); await page.locator('input[data-attribute="id"]').press('Tab'); assert.match(await current(), /id="renamed" product="M200"/);
    await undo(); await undo(); assert.equal(await current(), original); await select('#tail', 1); assert.equal(await page.locator('#advancedAttributes').evaluate(node => node.open), false);
    await require('./browser-ui').closePanel(page);
  });
  await t.test('contextual table controls stay available while image deletion only removes the selected image', async () => {
    await select('#params td:first-child', 0); await require('./browser-ui').openProperties(page); assert.equal(await page.locator('#advancedAttributes').evaluate(node => node.open), false); assert.ok(await page.locator('[aria-label="当前列宽"]').isVisible());
    await page.click('[data-context-action="row-after"]'); assert.equal(await page.locator('#params tbody tr').count(), 2); await page.click('[data-context-action="col-after"]'); assert.match(await current(), /cols="3"/); await undo(); await undo(); assert.equal(await current(), original);
    const fixture = original.replace('<entry>A</entry>', '<entry><image id="cellpic" href="assets/one.svg" alt="表内图片"/>A</entry>');
    await page.evaluate(content => { const A = window.DitaApp; A.setFileContent(A.state.filesMap.get('a.dita'), content); }, fixture); await page.locator('#cellpic').click();
    assert.equal(await page.locator('#inspectorElement').textContent(), '图片'); assert.equal(await page.locator('[data-context-action="row-after"]').count(), 0); assert.ok(await page.locator('[data-context-action="edit-resource"]').isVisible());
    await page.click('[data-context-action="remove"]'); assert.equal(await page.locator('#params').count(), 1); assert.equal(await page.locator('#params tbody tr').count(), 1); assert.doesNotMatch(await current(), /id="cellpic"/); await undo(); assert.equal(await current(), fixture); await require('./browser-ui').closePanel(page);
  });
  await t.test('note settings preserve children and delegate footnote models to the existing panel', async () => {
    const fixture = original.replace('<p id="plain">ABCDEF</p>', '<note id="notice" type="warning"><p>段落 <b id="notice-bold">粗体</b></p></note>');
    await page.evaluate(content => { const A = window.DitaApp; A.setFileContent(A.state.filesMap.get('a.dita'), content); }, fixture);
    await page.locator('#notice-bold').click(); await require('./browser-ui').openProperties(page); assert.equal(await page.locator('#inspectorElement').textContent(), '说明');
    await page.selectOption('#contentNoteType', 'tip'); assert.match(await current(), /<note id="notice" type="tip"><p>段落 <b id="notice-bold">粗体<\/b><\/p><\/note>/); await undo(); assert.equal(await current(), fixture);
    await page.locator('#notes [data-dita-source="fn"]').click(); assert.equal(await page.locator('#advancedAttributes').count(), 0); await page.click('[data-context-action="open-notes"]'); assert.ok(await page.locator('#footnotesPanel').isVisible()); await require('./browser-ui').closePanel(page);
  });
  await t.test('content settings remain readonly outside writing and advanced controls fit narrow screens', async () => {
    await page.setViewportSize({ width: 390, height: 844 }); await select('#conditioned', 1); await require('./browser-ui').openAdvancedProperties(page);
    const fit = await page.locator('#advancedAttributes').evaluate(node => { const panel = document.getElementById('inspector').getBoundingClientRect(); return Array.from(node.querySelectorAll('input,button')).every(field => field.getBoundingClientRect().right <= panel.right + 1); }); assert.equal(fit, true);
    await require('./browser-ui').closePanel(page); await page.setViewportSize({ width: 1440, height: 1000 }); await page.click('#previewButton'); await page.click('#inspectorToggleButton'); assert.equal(await page.locator('#attributesPanel input').count(), 0); await page.click('#visualButton'); await require('./browser-ui').closePanel(page);
  });
  await t.test('Shift+Enter stays in DITA paragraphs, Escape releases Tab, and failed native edits restore the acknowledged view', async () => {
    await select('#plain', 3); await page.keyboard.press('Shift+Enter'); assert.match(await current(), /<p id="plain">ABC<\/p>\s*<p>DEF<\/p>/); await undo(); assert.equal(await current(), original);
    await select('#code', 2); await page.keyboard.press('Escape'); await page.keyboard.press('Tab'); assert.notEqual(await page.evaluate(() => document.activeElement.id), 'visualEditor');
    await page.evaluate(() => { const host = document.getElementById('visualEditor'); host.insertBefore(document.createElement('h2'), host.firstChild); host.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertParagraph' })); });
    assert.equal(await current(), original); assert.equal(await page.locator('#visualEditor h2').count(), 1); assert.equal(await page.locator('#visualEditor h2').textContent(), '手册标题');
  });
  await t.test('Map keystrokes target only the current Topic and saving/reopening retains exact content', async () => {
    await open('main.ditamap'); await page.locator('.map-topic-surface #other').waitFor();
    await select('.map-topic-surface #notes', 1, 8); await compose();
    assert.equal(await current(), original); assert.equal(await current('main.ditamap'), map);
    assert.equal(await current('b.dita'), other);
    await select('.map-topic-surface #plain', 3); await page.keyboard.press('Enter'); await page.keyboard.insertText('Map正文'); const changed = await current(); assert.match(changed, /Map正文/); assert.equal(await current('b.dita'), other); assert.equal(await current('main.ditamap'), map);
    await undo(); await undo(); assert.equal(await current(), original); await redo(); await redo(); assert.equal(await current(), changed);
    await open('a.dita'); await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('a.dita').dirty); assert.equal(iconv.decode(await fs.readFile(path.join(repo, 'a.dita')), 'gbk'), changed);
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root); await open('a.dita'); assert.equal(await current(), changed); await preserved();
  });
  assert.deepEqual(errors, []);
});
