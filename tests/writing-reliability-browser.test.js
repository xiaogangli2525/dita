'use strict';
const ui = require('./browser-ui');
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, execFileSync } = require('node:child_process'), { chromium } = require('playwright-core');

test('reliable writing commands, clipboard, templates and body navigation', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-writing-reliability-')), repo = path.join(temp, 'docs'); await fs.mkdir(repo);
  const source = '<?xml version="1.0" encoding="UTF-8"?>\r\n<!--keep--><topic id="a"><title>MQTT 功能</title><body><p id="text" product="M100">前置 TCP<b>协议</b> 中文 &amp; 保留<fn product="M100">型号差异</fn></p><p id="tail">后续段落</p><table id="params"><title>参数表</title><tgroup cols="2"><colspec colname="left" colnum="1" colwidth="1*"/><colspec colname="right" colnum="2" colwidth="2*"/><tbody><row id="r"><entry id="c" colname="left">参数</entry><entry colname="right">说明</entry></row><row><entry>MQTT</entry><entry>1883</entry></row></tbody></tgroup></table><table id="merged"><tgroup cols="2"><colspec colname="c1"/><colspec colname="c2"/><tbody><row><entry namest="c1" nameend="c2">合并</entry></row></tbody></tgroup></table></body></topic>\r\n<?tail keep?>';
  const second = '<topic id="b"><title>HTTP 功能</title><body><p id="second">另一章节 保持不变</p></body></topic>', map = '<map><title>功能手册</title><topicref href="a.dita"/><topicref href="b.dita"/></map>';
  const wide = second.replace('</body>',
    '<table id="fixed"><tgroup cols="2"><colspec colwidth="254mm"/><colspec colwidth="1440pt"/>' +
    '<tbody><row><entry>名称</entry><entry>末列</entry></row></tbody></tgroup></table>' +
    '<table id="mixed"><tgroup cols="3"><colspec colwidth="240px"/><colspec colnum="3" colwidth="2*"/>' +
    '<tbody><row><entry>指令</entry><entry>参数</entry><entry>描述</entry></row></tbody></tgroup></table></body>');
  await fs.writeFile(path.join(repo, 'a.dita'), source); await fs.writeFile(path.join(repo, 'b.dita'), wide); await fs.writeFile(path.join(repo, 'main.ditamap'), map);
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' }); git('init'); git('add', '.'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture');
  const port = await new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const n = s.address().port; s.close(() => resolve(n)); }); });
  const server = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, DOCS_ROOT: repo, REPOSITORIES_ROOT: temp, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser; t.after(async () => { await browser?.close(); if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); } await fs.rm(temp, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { server.stdout.once('data', resolve); server.once('error', reject); });
  browser = await chromium.launch({ headless: true, ...(process.env.DITA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DITA_CHROMIUM_EXECUTABLE } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] }), page = await context.newPage(); page.setDefaultTimeout(8000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + port); await page.waitForFunction(() => window.DitaApp?.state.root);
  const current = () => page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current);
  const open = async name => { await page.evaluate(name => window.DitaApp.openFile(name), name); await page.waitForFunction(name => window.DitaApp.state.activePath === name && (name !== 'main.ditamap' || document.querySelectorAll('.map-topic-surface').length === 2), name); };
  const reset = async () => { await page.evaluate(source => { const a = window.DitaApp; a.setFileContent(a.state.filesMap.get('a.dita'), source); }, source); };
  const undo = async () => page.click('#authorUndoButton');
  const select = async (selector, from = 0, length = 0) => {
    await page.locator(selector).click(); await page.evaluate(({ selector, from, length }) => {
      const block = document.querySelector(selector), point = offset => { const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT); let node; while ((node = walker.nextNode())) { if (offset <= node.length) return [node, offset]; offset -= node.length; } throw Error('range'); };
      const range = document.createRange(); range.setStart(...point(from)); range.setEnd(...point(from + length)); getSelection().removeAllRanges(); getSelection().addRange(range); document.dispatchEvent(new Event('selectionchange'));
    }, { selector, from, length });
  };
  const paste = async (html, text) => { await page.evaluate(async ({ html, text }) => { const data = { 'text/plain': new Blob([text], { type: 'text/plain' }) }; if (html) data['text/html'] = new Blob([html], { type: 'text/html' }); await navigator.clipboard.write([new ClipboardItem(data)]); }, { html, text }); await page.keyboard.press('Control+v'); };
  await open('main.ditamap');
  await t.test('fixed and mixed CALS columns fit the chapter and preserve original widths on save', async () => {
    const measure = id => page.locator('#' + id).evaluate(wrapper => {
      const cells = Array.from(wrapper.querySelectorAll('td'), cell => cell.getBoundingClientRect());
      return { overflow: cells.at(-1).right - wrapper.getBoundingClientRect().right, widths: cells.map(cell => cell.width) };
    });
    try {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const fixed = await measure('fixed'), mixed = await measure('mixed');
        assert.ok(Math.abs(fixed.overflow) < 2, 'fixed column overflow ' + fixed.overflow);
        assert.ok(Math.abs(fixed.widths[1] / fixed.widths[0] - 2) < 0.05);
        assert.ok(Math.abs(mixed.overflow) < 2 && Math.min(...mixed.widths) > 35);
        assert.ok(Math.abs(mixed.widths[2] / mixed.widths[1] - 2) < 0.05);
        if (width === 1440) assert.ok(Math.abs(mixed.widths[0] - 240) < 2);
      }
      await select('#fixed td:last-child', 2);
      await page.keyboard.insertText('补充');
      await page.click('#saveButton'); await page.waitForSelector('#saveScopeDialog[open]'); await page.click('#saveScopeForm button[type=submit]');
      await page.waitForFunction(() => !window.DitaApp.saving);
      assert.equal(await fs.readFile(path.join(repo, 'b.dita'), 'utf8'), wide.replace('末列', '末列补充'));
    } finally {
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
  });
  await t.test('Map drag updates two widths only, survives save and targets the correct Topic', async () => {
    const cell = page.locator('#params td').first();
    const drag = async (node,delta) => {
      await node.evaluate(el=>el.scrollIntoView({block:'center'}));
      const {x,y,width,height} = await node.boundingBox();
      await page.mouse.move(x+width-1,y+height/2); await page.mouse.down();
      await page.mouse.move(x+width-1+delta,y+height/2,{steps:4}); await page.mouse.up();
    };
    const before = await current();
    await drag(cell,55);
    const changed = await current();
    const pair = [...changed.matchAll(/colwidth="([\d.]+)\*"/g)].map(match=>Number(match[1]));
    assert.ok(pair[0]>1 && pair[1]<2); assert.equal(pair[0]+pair[1],3);
    assert.equal(changed,before.replace('colwidth="1*"','colwidth="' + pair[0] + '*"').replace('colwidth="2*"','colwidth="' + pair[1] + '*"'));
    assert.equal(await page.evaluate(()=>window.DitaApp.state.activePath),'main.ditamap');
    await undo(); assert.equal(await current(),before);
    await page.click('#authorRedoButton'); assert.equal(await current(),changed);
    await page.click('#saveButton'); await page.waitForSelector('#saveScopeDialog[open]'); await page.click('#saveScopeForm button[type=submit]');
    await page.waitForFunction(() => !window.DitaApp.saving);
    assert.equal(await fs.readFile(path.join(repo,'a.dita'),'utf8'),changed);
    await undo(); assert.equal(await current(),before);
    const fixed = page.locator('#fixed td').first();
    const other = () => page.evaluate(()=>window.DitaApp.state.filesMap.get('b.dita').current);
    const previous = await other();
    await drag(fixed,45);
    const absolute = (await other()).match(/colwidth="([\d.]+)mm"\/><colspec colwidth="([\d.]+)pt"/);
    assert.ok(absolute && Number(absolute[1])>254 && Number(absolute[2])<1440);
    assert.ok(Math.abs(Number(absolute[1])/25.4+Number(absolute[2])/72-30)<0.00001);
    assert.equal(await current(),before);
    await undo(); assert.equal(await other(),previous);
    await drag(page.locator('#mixed td').first(),60); assert.equal(await other(),previous);
  });
  await t.test('Map property edits reach the right buffer, undo/redo and filesystem save', async () => {
    await page.locator('#text').click(); await ui.openAdvancedProperties(page); const input = page.locator('input[data-attribute="product"]'); await input.fill('M200'); await input.press('Tab');
    assert.match(await current(), /id="text" product="M200"/); assert.equal(await page.evaluate(() => window.DitaApp.state.activePath), 'main.ditamap');
    await undo(); assert.equal(await current(), source); await page.click('#authorRedoButton'); assert.match(await current(), /product="M200"/);
    await page.click('#saveButton'); await page.waitForSelector('#saveScopeDialog[open]'); await page.click('#saveScopeForm button[type=submit]');
    await page.waitForFunction(() => !window.DitaApp.saving); assert.equal(await fs.readFile(path.join(repo, 'a.dita'), 'utf8'), await current()); await reset();
  });
  await t.test('cell source attributes and new attributes use exact XML nodes; bad or stale edits are refused', async () => {
    await page.locator('#params td').first().click(); await ui.openAdvancedProperties(page); assert.equal(await page.inputValue('input[data-attribute="colname"]'), 'left');
    await page.fill('input[data-attribute="id"]', 'renamed-cell'); await page.locator('input[data-attribute="id"]').press('Tab'); assert.match(await current(), /entry id="renamed-cell" colname="left"/); await undo();
    await page.locator('#text').click(); await ui.openAdvancedProperties(page); await page.fill('[aria-label="新属性名"]', 'outputclass'); await page.fill('[aria-label="新属性值"]', 'a & b'); await page.click('.attribute-add-form button'); assert.match(await current(), /outputclass="a &amp; b"/); await undo();
    await page.locator('#text').click(); await ui.openAdvancedProperties(page); await page.fill('[aria-label="新属性名"]', 'invalid name'); await page.click('.attribute-add-form button'); assert.equal(await current(), source);
    await page.evaluate(() => { const a = window.DitaApp; window.staleTarget = a.authorCommands.capture(document.querySelector('#text')); });
    await page.locator('#tail').click(); await page.keyboard.press('End'); await page.keyboard.insertText('更新'); const newer = await current();
    assert.equal(await page.evaluate(() => { try { window.DitaApp.authorCommands.attribute(window.staleTarget, 'product', 'BAD'); return false; } catch { return true; } }), true); assert.equal(await current(), newer); await reset();
  });
  await t.test('delete table removes the complete table and preserves other XML exactly', async () => {
    await page.locator('#params td').first().click(); await page.click('#contextToolbar [data-context-action="delete"]');
    assert.doesNotMatch(await current(), /id="params"|参数表/); assert.match(await current(), /id="merged"/); assert.ok((await current()).startsWith('<?xml version="1.0" encoding="UTF-8"?>\r\n<!--keep-->')); assert.ok((await current()).endsWith('\r\n<?tail keep?>'));
    await undo(); assert.equal(await current(), source);
  });
  await t.test('named CALS columns, rows, headers and widths stay consistent through history', async () => {
    await page.locator('#params td').first().click(); await page.click('[data-context-action="col-after"]');
    assert.match(await current(), /tgroup cols="3"/); assert.equal(await page.locator('#params tr').first().locator('td').count(), 3); await undo();
    await page.locator('#params td').last().click(); await page.click('[data-context-action="col-delete"]'); assert.match(await current(), /tgroup cols="1"/); assert.doesNotMatch(await current(), /colname="right"/); await undo();
    await page.locator('#params td').first().click(); await page.click('[data-context-action="row-after"]'); assert.equal(await page.locator('#params tr').count(), 3); assert.equal((await current()).match(/id="r"/g).length, 1); await undo();
    await page.locator('#params td').first().click(); await page.click('[data-context-action="header"]'); assert.equal(await page.locator('#params th').count(), 2); await undo();
    await page.locator('#params td').first().click(); await page.fill('[aria-label="当前列宽"]', '3*'); await page.locator('[aria-label="当前列宽"]').press('Tab'); assert.match(await current(), /colwidth="3\*"/); await undo(); assert.equal(await current(), source);
    await page.locator('#merged td').click(); assert.equal(await page.locator('[data-context-action="col-after"]').isDisabled(), true); assert.equal(await page.locator('#merged td').getAttribute('colspan'), '2');
  });
  await t.test('native rich clipboard converts formatting and table to DITA, one-step undo and continued writing', async () => {
    await select('#tail', 2); await paste('<p><strong>外部标题</strong></p><table><tr><th>命令</th><th>说明</th></tr><tr><td>AT+OPEN</td><td><em>连接</em></td></tr></table>', '外部标题\n命令\t说明\nAT+OPEN\t连接');
    const xml = await current(); assert.match(xml, /<b>外部标题<\/b>/); assert.match(xml, /<thead><row><entry>命令<\/entry>/); assert.match(xml, /<entry><i>连接<\/i><\/entry>/); assert.doesNotMatch(xml, /<(strong|tr|td|th|em)\b/);
    await undo(); assert.equal(await current(), source); await page.click('#authorRedoButton'); await page.keyboard.insertText('继续编写'); assert.match(await current(), /继续编写/); await reset();
  });
  await t.test('clipboard strips active/foreign metadata and reports complex table fallback without corrupting source', async () => {
    await select('#tail', 1); await paste('<p id="text" onclick="alert(1)"><a href="javascript:alert(1)">安全文字</a><img src="https://example.invalid/x" onerror="alert(1)" alt="图片说明"/><span style="color:red">纯净内容</span></p>', '安全文字图片说明纯净内容');
    assert.match(await current(), /安全文字/); assert.doesNotMatch(await current(), /javascript:|onclick|onerror|<img|style=/); assert.equal((await current()).match(/id="text"/g).length, 1); await undo();
    await select('#tail', 1); await paste('<table><tr><td colspan="2">复杂表格</td></tr></table>', '复杂表格'); assert.match(await current(), /复杂表格/); assert.match(await page.locator('#toast').innerText(), /纯文本/); await undo(); assert.equal(await current(), source);
    await select('#tail', 1, 2); await paste('', '新文本 & 内容'); assert.match(await current(), /新文本 &amp; 内容/); await undo(); assert.equal(await current(), source);
  });
  await t.test('paste retains paragraph applicability and refuses protected or incompatible paragraph selections', async () => {
    await select('#text', 1); await paste('<p>新增段落</p><p>另一段落</p>', '新增段落\n另一段落');
    const xml = await current(); assert.match(xml, /<p product="M100">新增段落<\/p>/); assert.match(xml, /<p product="M100">另一段落<\/p>/); await undo(); assert.equal(await current(), source);
    await select('#text', 0, await page.locator('#text').evaluate(node => node.textContent.length)); await paste('', '禁止覆盖注脚'); assert.equal(await current(), source); assert.match(await page.locator('#status').innerText(), /注脚/);
    await page.evaluate(() => { const range = document.createRange(); range.setStart(document.querySelector('#text').firstChild, 0); range.setEnd(document.querySelector('#tail').firstChild, 2); getSelection().removeAllRanges(); getSelection().addRange(range); });
    await paste('', '跨段落'); assert.equal(await current(), source); assert.match(await page.locator('#status').innerText(), /适用条件|注脚/);
  });
  await t.test('search and note location retain Map surfaces, highlights and a return position', async () => {
    await select('#second', 2); await page.evaluate(() => { window.originalSurface = document.querySelector('.map-topic-surface[data-map-topic-path="b.dita"]'); });
    await page.click('[data-view=search]'); await page.fill('#contentSearchInput', 'TCP协议'); await page.click('#contentSearchButton'); await page.locator('.content-search-result').first().click();
    assert.equal(await page.evaluate(() => window.DitaApp.state.activePath), 'main.ditamap'); assert.equal(await page.evaluate(() => window.DitaApp.state.mode), 'visual'); assert.equal(await page.evaluate(() => window.originalSurface.isConnected), true);
    await page.click('#returnWritingPosition'); assert.equal(await page.evaluate(() => getSelection().anchorNode.parentElement.closest('.map-topic-surface').dataset.mapTopicPath), 'b.dita');
    await ui.openNotes(page); await page.locator('.footnote-actions button').filter({ hasText: '定位正文' }).first().click(); assert.equal(await page.evaluate(() => window.DitaApp.state.activePath), 'main.ditamap'); assert.equal(await page.evaluate(() => window.originalSurface.isConnected), true);
    await ui.openProperties(page);
  });
  await t.test('new document form creates business templates, rejects existing paths and retains Chinese titles', async () => {
    await ui.newDocument(page); await page.selectOption('#newDocumentTemplate', 'command'); await page.fill('#newDocumentTitle', 'MQTT 连接命令'); await page.fill('#newDocumentPath', 'b.dita'); await page.click('#newDocumentSubmit'); await page.waitForFunction(() => document.getElementById('newDocumentError').textContent.includes('已存在')); assert.match(await page.locator('#newDocumentError').innerText(), /已存在/); assert.equal(await current(), source);
    await page.fill('#newDocumentPath', '../escape.dita'); await page.click('#newDocumentSubmit'); assert.match(await page.locator('#newDocumentError').innerText(), /相对/);
    await page.fill('#newDocumentPath', 'mqtt-command.dita'); await page.click('#newDocumentSubmit'); await page.waitForFunction(() => window.DitaApp.state.activePath === 'mqtt-command.dita');
    const xml = await fs.readFile(path.join(repo, 'mqtt-command.dita'), 'utf8'); assert.match(xml, /<reference/); assert.match(xml, /MQTT 连接命令/); assert.match(xml, /<thead>/); assert.equal(await page.evaluate(() => window.DitaApp.state.mode), 'visual');
    await page.setViewportSize({ width: 390, height: 844 }); await ui.newDocument(page); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); await page.click('#newDocumentCancel'); await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await t.test('representative long Topic timing is measured and source edits retain all paragraphs', async () => {
    const result = await page.evaluate(() => {
      const core = window.DitaVisualCore, source = '<topic><title>长手册样例</title><body>' + Array.from({ length: 400 }, (_, i) => '<p id="p' + i + '">参数说明 ' + i + ' MQTT TCP HTTP 中文内容与默认值。</p>').join('') + '</body></topic>';
      const start = performance.now(), surface = core.createAuthorTopic(source), rendered = performance.now() - start, times = []; let current = source;
      document.body.append(surface);
      const parser = DOMParser.prototype.parseFromString;
      let parses = 0;
      DOMParser.prototype.parseFromString = function (...args) { parses++; return parser.apply(this, args); };
      try {
        for (let i = 0; i < 12; i++) { surface.querySelector('#p200').firstChild.data += '字'; const begin = performance.now(); current = core.updateCurrentFromVisual(null, { visualEditor: surface }, current); times.push(performance.now() - begin); }
      } finally { DOMParser.prototype.parseFromString = parser; surface.remove(); }
      const expected = source.replace('参数说明 200 MQTT TCP HTTP 中文内容与默认值。', '$&' + '字'.repeat(12));
      return { parses, paragraphs: surface.querySelectorAll('p').length, rendered, editMedian: times.sort((a, b) => a - b)[6], exactXml: current === expected };
    });
    assert.equal(result.parses, 1); assert.equal(result.paragraphs, 400); assert.equal(result.exactXml, true); t.diagnostic('Long Topic sample (ms): ' + JSON.stringify(result));
  });
  await t.test('first text edit uses the exact mounted source and falls back on mixed changes', async () => {
    const results = await page.evaluate(async () => {
      const core = window.DitaVisualCore, host = document.createElement('div'), dom = { visualEditor: host };
      const source = '<topic><title>T</title><body>\r\n<p>重复</p><table><tgroup cols="1"><tbody><row><entry>重复</entry></row></tbody></tgroup></table></body></topic>';
      document.body.append(host);
      const parser = DOMParser.prototype.parseFromString;
      async function edit(input, mixed, tracking) {
        core.updateVisualFromXml(null, dom, input);
        const cell = host.querySelector('td');
        cell.classList.add('author-selected');
        cell.firstChild.appendData('甲&<>');
        if (mixed) host.querySelector('p').setAttribute('product', 'M100');
        await Promise.resolve();
        let parses = 0;
        DOMParser.prototype.parseFromString = function (...args) { parses++; return parser.apply(this, args); };
        try {
          const current = core.updateCurrentFromVisual(null, dom, input, tracking);
          const expected = input.replace(/<entry>.*?<\/entry>/, '<entry>重复甲&amp;&lt;&gt;</entry>')
            .replace('<p>', mixed ? '<p product="M100">' : '<p>');
          return { parsed: parses > 0, exact: current === expected };
        } finally { DOMParser.prototype.parseFromString = parser; }
      }
      try {
        return [await edit(source, false, false), await edit(source, true, false),
          await edit(source, false, true), await edit(source.replace('<entry>重', '<entry>&#37325;'), false, false)];
      } finally { host.remove(); }
    });
    assert.deepEqual(results, [false, true, true, true].map(parsed => ({ parsed, exact: true })));
  });
  await t.test('nested CALS rows stay inside their own table after editing the inner cell', async () => {
    const exact = await page.evaluate(() => {
      const core = window.DitaVisualCore;
      const table = value => '<table><tgroup cols="1"><tbody><row><entry>' + value + '</entry></row></tbody></tgroup></table>';
      const source = '<topic><title>T</title><body><p>原文</p>' + table(table('嵌套内容')) + '</body></topic>';
      const surface = core.createAuthorTopic(source);
      surface.querySelector('td td').textContent = '修改';
      return core.updateCurrentFromVisual(null, { visualEditor: surface }, source) === source.replace('嵌套内容', '修改');
    });
    assert.equal(exact, true);
  });
  await t.test('mounted table edits recheck shifted paths and reject mixed mutations in the same input', async t => {
    const result = await page.evaluate(async () => {
      const core = window.DitaVisualCore, surface = document.createElement('div'), dom = { visualEditor: surface };
      document.body.append(surface);
      const rows = Array.from({ length: 1200 }, (_, i) => '<row><entry>重复</entry><entry>值' + i + '</entry><entry>重复</entry></row>');
      const body = () => '<topic><title>长表</title><body>\r\n<p>重复</p><!--保留--><table><tgroup cols="3"><tbody>' +
        rows.join('') + '</tbody></tgroup></table></body></topic>';
      let current = body(), parses = 0;
      core.updateVisualFromXml(null, dom, current);
      const parser = DOMParser.prototype.parseFromString, cells = surface.querySelectorAll('td');
      DOMParser.prototype.parseFromString = function (...args) { parses++; return parser.apply(this, args); };
      const sync = () => { current = core.updateCurrentFromVisual(null, dom, current); };
      const samples = [];
      try {
        for (const index of [600, 3, 1199, 400, 21, 990, 500, 7, 11, 820]) {
          const text = cells[index * 3 + 2].firstChild;
          text.appendData('甲');
          await Promise.resolve();
          text.appendData('&<>');
          const start = performance.now();
          sync();
          samples.push(performance.now() - start);
          rows[index] = rows[index].replace('重复</entry></row>', '重复甲&amp;&lt;&gt;</entry></row>');
          if (current !== body()) throw Error('Incorrect row ' + index);
        }
        const fastParses = parses;
        cells[0].firstChild.appendData('一');
        await Promise.resolve();
        cells[2].firstChild.appendData('二');
        sync();
        rows[0] = '<row><entry>重复一</entry><entry>值0</entry><entry>重复二</entry></row>';
        return { fastParses, fallback: parses > fastParses, exact: current === body(), samples };
      } finally { DOMParser.prototype.parseFromString = parser; surface.remove(); }
    });
    assert.equal(result.fastParses, 0);
    assert.ok(result.fallback && result.exact);
    t.diagnostic('1200-row table, edits in different cells (ms) ' + JSON.stringify(result.samples));
  });
  await t.test('continued edits in a 400-row CALS table reuse only the verified plain cell', async () => {
    const result = await page.evaluate(() => {
      const core = window.DitaVisualCore;
      const rows = Array.from({ length: 400 }, (_, i) => '<row><entry>名称</entry><entry>值' + i + '</entry><entry>描述</entry></row>').join('');
      const source = '<topic id="large"><title>参数表</title><body outputclass="keep"><table><tgroup cols="3"><tbody>' +
        rows + '</tbody></tgroup></table></body></topic>';
      const surface = core.createAuthorTopic(source), cells = surface.querySelectorAll('td');
      document.body.append(surface);
      const parser = DOMParser.prototype.parseFromString;
      let current = source, parses = 0;
      const sync = () => { current = core.updateCurrentFromVisual(null, { visualEditor: surface }, current); };
      try {
        cells[601].firstChild.appendData('甲'); sync();
        DOMParser.prototype.parseFromString = function (...args) { parses++; return parser.apply(this, args); };
        for (const text of '乙丙丁&<>012') { cells[601].firstChild.appendData(text); sync(); }
        const continued = parses;
        cells[602].firstChild.appendData('修改'); sync();
        const expected = source.replace('值200</entry><entry>描述', '值200甲乙丙丁&amp;&lt;&gt;012</entry><entry>描述修改');
        return { continued, switched: parses > continued, exact: expected === current };
      } finally { DOMParser.prototype.parseFromString = parser; surface.remove(); }
    });
    assert.deepEqual(result, { continued: 0, switched: true, exact: true });
  });
  await t.test('unchanged footnote numbering does not invalidate a live cell edit', async () => {
    await open('a.dita'); await reset();
    const result = await page.evaluate(async () => {
      const app = window.DitaApp, surface = app.dom.visualEditor;
      await app.notePresentation.ready();
      const cell = surface.querySelector('#params td'), text = cell.firstChild;
      function type(data) {
        text.appendData(data);
        getSelection().collapse(text, text.length);
        surface.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data, bubbles: true }));
      }
      surface.focus(); type('甲');
      await app.notePresentation.ready();
      const parser = DOMParser.prototype.parseFromString;
      let parses = 0;
      DOMParser.prototype.parseFromString = function (...args) { parses++; return parser.apply(this, args); };
      try { type('乙'); type('丙'); }
      finally { DOMParser.prototype.parseFromString = parser; }
      return { parses, current: app.state.filesMap.get('a.dita').current };
    });
    assert.equal(result.current, source.replace('>参数</entry>', '>参数甲乙丙</entry>'));
    assert.equal(result.parses, 0);
    await reset();
  });
  await t.test('live editing reuses the title only while typing inside one paragraph', async () => {
    await open('a.dita'); await reset();
    const result = await page.evaluate(() => {
      const app = window.DitaApp, file = app.state.filesMap.get('a.dita'), surface = app.dom.visualEditor;
      const parser = DOMParser.prototype.parseFromString;
      let parses = 0;
      function type(node, data) {
        node.appendData(data);
        getSelection().collapse(node, node.length);
        surface.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data, bubbles: true }));
      }
      surface.focus();
      const text = surface.querySelector('#tail').firstChild;
      type(text, '甲');
      DOMParser.prototype.parseFromString = function (...args) { parses++; return parser.apply(this, args); };
      try { type(text, '乙'); type(text, '丙'); }
      finally { DOMParser.prototype.parseFromString = parser; }
      type(surface.querySelector('h2').firstChild, '更新');
      return { parses, title: window.DitaDocumentLabel.documentLabel(file), current: file.current };
    });
    assert.equal(result.parses, 0);
    assert.equal(result.title, 'MQTT 功能更新');
    assert.equal(result.current, source.replace('MQTT 功能', result.title).replace('后续段落', '后续段落甲乙丙'));
    await reset();
  });
  await t.test('continued prose editing escapes text and falls back on pending and delivered mutations', async () => {
    const result = await page.evaluate(async () => {
      const core = window.DitaVisualCore;
      let current = '<topic><title>T</title><body>\r\n<p>重复</p><p>重复</p><!--keep--></body></topic>';
      const surface = core.createAuthorTopic(current);
      document.body.append(surface);
      const [a, b] = surface.querySelectorAll('p');
      const sync = () => { current = core.updateCurrentFromVisual(null, { visualEditor: surface }, current); };
      try {
        b.firstChild.appendData('A'); sync();
        b.firstChild.appendData('&<>😃'); await Promise.resolve(); sync();
        const escaped = current;
        a.firstChild.appendData('一'); b.firstChild.appendData('B'); sync();
        b.firstChild.appendData('C'); sync();
        a.setAttribute('product', 'M100'); await Promise.resolve();
        b.firstChild.appendData('D'); sync();
        b.firstChild.appendData('E'); sync();
        a.append(document.createElement('b')); a.lastChild.textContent = '新增'; sync();
        return { escaped, current };
      } finally { surface.remove(); }
    });
    assert.equal(result.escaped, '<topic><title>T</title><body>\r\n<p>重复</p><p>重复A&amp;&lt;&gt;😃</p><!--keep--></body></topic>');
    assert.equal(result.current, '<topic><title>T</title><body>\r\n<p product="M100">重复一<b>新增</b></p><p>重复A&amp;&lt;&gt;😃BCDE</p><!--keep--></body></topic>');
  });
  await t.test('save a Map above the publication dependency limit without rewriting its Topics', async () => {
    const refs = Array.from({ length: 129 }, (_, i) => 'chapter' + i + '.dita');
    for (const name of refs) await fs.writeFile(path.join(repo, name), second);
    const big = '<map><title>Large</title>' + refs.map(name => '<topicref href="' + name + '"/>').join('') + '</map>';
    await fs.writeFile(path.join(repo, 'large.ditamap'), big);
    await page.evaluate(async () => {
      const A = window.DitaApp;
      A.setMode('editor'); await A.openFile('large.ditamap');
      const file = A.state.filesMap.get('large.ditamap');
      A.setFileContent(file, file.current.replace('Large', 'Edited'));
      await A.save.saveCurrent();
    });
    assert.deepEqual(await page.locator('#saveScopeList input').evaluateAll(inputs => inputs.map(input => input.value)), ['large.ditamap']);
    await page.click('#saveScopeConfirm');
    await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('large.ditamap').dirty);
    assert.equal(await fs.readFile(path.join(repo, 'large.ditamap'), 'utf8'), big.replace('Large', 'Edited'));
    assert.equal(await fs.readFile(path.join(repo, refs[128]), 'utf8'), second);
  });
  assert.deepEqual(errors, []);
});
