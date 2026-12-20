'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright-core'), iconv = require('iconv-lite');
const tracking = require('../public/oxygen-tracking');
const { collectOxyTrackedChanges } = require('../public/oxygen-core');

test('Oxygen tracking persists real code edits and supports review, history and Map scope', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-oxygen-')), repo = path.join(temp, 'docs'); await fs.mkdir(repo);
  const original = '<?xml version="1.0" encoding="GBK"?>\r\n<!--keep-->\r\n<topic id="a"><title>HTTP</title><body><p id="plain">原始说明</p><codeblock id="code">AT+OPEN\r\n    TIMEOUT=30\r\n    AT+SEND &amp; OK</codeblock><table><tgroup cols="1"><tbody><row><entry id="param">范围 30</entry></row></tbody></tgroup></table></body></topic>\r\n<?tail keep?>';
  const other = '<topic id="b"><title>TCP</title><body><codeblock id="other-code">OPEN</codeblock></body></topic>';
  const prose = '<topic id="typing"><title>Typing</title><body><p id="typing-p">Old prose with a rejection baseline.</p></body></topic>';
  const map = '<map><title>功能手册</title><topicref href="a.dita"/><topicref href="b.dita"/></map>';
  await fs.writeFile(path.join(repo, 'a.dita'), iconv.encode(original, 'gbk')); await fs.writeFile(path.join(repo, 'b.dita'), other); await fs.writeFile(path.join(repo, 'main.ditamap'), map);
  await fs.writeFile(path.join(repo, 'typing.dita'), prose);
  const gbk = '<?xml version="1.0" encoding="GBK"?>\r\n<topic id="ime"><title>中文组字</title><body><p id="ime-p">串口旧说明。</p></body></topic>\r\n';
  await fs.writeFile(path.join(repo, 'ime.dita'), iconv.encode(gbk, 'gbk'));
  const native = await fs.readFile(path.join(__dirname, 'fixtures/oxygen-webauthor-28.1-native.dita'), 'utf8');
  await fs.writeFile(path.join(repo, 'native.dita'), native);
  await fs.writeFile(path.join(repo, 'z-partial.ditamap'), map.replace('a.dita', 'native.dita').replace('b.dita', 'z-late.dita'));
  await fs.writeFile(path.join(repo, 'z-late.dita'), other);
  const insert = '<?oxy_insert_start author="Writer"?>', insertEnd = '<?oxy_insert_end?>';
  const comment = '<?oxy_comment_start author="QA" mid="qa" comment="Check"?>', commentEnd = '<?oxy_comment_end mid="qa"?>';
  const overlapping = '<topic id="overlap"><title>HTTP</title><body><p>Keep ' + insert + 'inserted ' + comment + 'annotated' + insertEnd + ' end' + commentEnd + '.</p><p>' + comment + 'Original ' + insert + 'inserted' + commentEnd + ' text' + insertEnd + '.</p></body></topic>';
  await fs.writeFile(path.join(repo, 'overlap.dita'), overlapping);
  for (const args of [['init'], ['add', '.'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture']]) execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  const port = await new Promise(resolve => { const socket = net.createServer(); socket.listen(0, '127.0.0.1', () => { const number = socket.address().port; socket.close(() => resolve(number)); }); });
  const server = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, DOCS_ROOT: repo, REPOSITORIES_ROOT: temp, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser;
  t.after(async () => { await browser?.close(); if (server.exitCode == null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); } await fs.rm(temp, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('server timeout')), 10000); server.stdout.once('data', () => { clearTimeout(timer); resolve(); }); server.once('error', reject); });
  browser = await chromium.launch({ headless: true, ...(process.env.DITA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DITA_CHROMIUM_EXECUTABLE } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + port); await page.waitForFunction(() => window.DitaApp?.state.root);
  const current = (name = 'a.dita') => page.evaluate(name => window.DitaApp.state.filesMap.get(name).current, name);
  async function open(name) { await page.evaluate(name => window.DitaApp.openFile(name), name); await page.waitForFunction(name => window.DitaApp.state.activePath === name, name); }
  async function configure(on) {
    await page.click('#trackingButton'); await page.locator('#trackingEnabled').setChecked(on); await page.fill('#trackingAuthor', '研发 & QA');
    await page.click('#trackingForm button[type=submit]'); await page.waitForFunction(() => !document.getElementById('trackingDialog').open);
  }
  async function select(selector, begin, end = begin) {
    await page.locator(selector).click();
    await page.evaluate(({ selector, begin, end }) => {
      const block = document.querySelector(selector);
      function point(offset) { const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT); let node; while ((node = walker.nextNode())) { if (offset <= node.length) return [node, offset]; offset -= node.length; } return [block, block.childNodes.length]; }
      const range = document.createRange(); range.setStart(...point(begin)); range.setEnd(...point(end)); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); document.dispatchEvent(new Event('selectionchange'));
    }, { selector, begin, end });
  }
  await open('a.dita');
  let revision;
  await t.test('enabling requires an author and tracks real code replacements without saving automatically', async () => {
    await page.click('#trackingButton'); await page.check('#trackingEnabled'); await page.click('#trackingForm button[type=submit]');
    assert.match(await page.locator('#trackingError').textContent(), /修订作者/); await page.fill('#trackingAuthor', '研发 & QA'); await page.click('#trackingForm button[type=submit]');
    const text = await page.locator('#code').textContent(), at = text.indexOf('30'); await select('#code', at, at + 2); await page.keyboard.insertText('60');
    revision = await current(); assert.match(revision, /oxy_delete/); assert.match(revision, /oxy_insert_start/); assert.match(revision, /author="研发 &amp; QA"/);
    assert.equal(tracking.resolve(revision, false), tracking.setEnabled(original, true));
    assert.equal(tracking.resolve(revision, true), tracking.setEnabled(original.replace('30\r\n', '60\r\n'), true));
    assert.equal(iconv.decode(await fs.readFile(path.join(repo, 'a.dita')), 'gbk'), original);
  });
  await t.test('save and reload retain native PI records, GBK and code whitespace; source remains read-only', async () => {
    await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('a.dita').dirty);
    assert.equal(iconv.decode(await fs.readFile(path.join(repo, 'a.dita')), 'gbk'), revision);
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root); await open('a.dita');
    assert.equal(await current(), revision); assert.equal(await page.locator('#trackingButton').getAttribute('aria-pressed'), 'true');
    await page.click('#sourceButton'); assert.equal(await page.locator('#editor').getAttribute('readonly') !== null, true); await page.click('#visualButton');
  });
  await t.test('code review highlights exact old/new text in place and blocks delivery before review', async () => {
    await page.click('#reviewButton'); await page.selectOption('#reviewScope', 'oxygen');
    assert.equal(await page.locator('#code .oxy-delete').textContent(), '3'); assert.equal(await page.locator('#code .oxy-insert').textContent(), '6');
    assert.equal(await page.locator('#code').textContent(), 'AT+OPEN\n    TIMEOUT=360\n    AT+SEND & OK');
    assert.equal(await page.locator('#code [data-review-decoration]').count(), 0);
    const error = await page.evaluate(async () => { const A = window.DitaApp, snapshot = await A.manual.capture('a.dita'); try { A.manual.prepare(snapshot); return ''; } catch (error) { return error.message; } });
    assert.match(error, /Oxygen 修订/);
  });
  await t.test('reject restores the full original code, undo restores revisions and accept keeps the new code', async () => {
    await page.click('#rejectAllButton'); assert.equal(await current(), tracking.setEnabled(original, true));
    await page.evaluate(() => document.getElementById('undoButton').click()); assert.equal(await current(), revision);
    await page.click('#acceptAllButton'); assert.equal(await current(), tracking.setEnabled(original.replace('30\r\n', '60\r\n'), true));
    await page.click('#closeReviewButton');
  });
  await t.test('continuous typing, code Enter and Tab retain a rejectable original; structural edits fail without mutation', async () => {
    await select('#code', (await page.locator('#code').textContent()).length); await page.keyboard.type('XY'); await page.keyboard.press('Backspace'); await page.keyboard.press('Enter'); await page.keyboard.press('Tab'); await page.keyboard.insertText('新代码😀');
    const value = await current(); assert.ok(tracking.resolve(value, true).includes('    AT+SEND &amp; OKX\r\n        新代码😀'));
    assert.equal(tracking.resolve(value, false), tracking.setEnabled(original.replace('30\r\n', '60\r\n'), true));
    await select('#plain', 2); await page.keyboard.press('Enter'); assert.equal(await current(), value); assert.match(await page.locator('#status').textContent(), /第一版/);
  });
  await t.test('Map tracking covers Topic buffers and keeps their histories independent', async () => {
    await open('main.ditamap'); await page.waitForSelector('[data-map-topic-path="b.dita"] #other-code');
    const sibling = await page.locator('#code').elementHandle();
    const mounted = await page.locator('#other-code').elementHandle(), before = await current('main.ditamap');
    const resolutions = [];
    const record = request => { if (new URL(request.url()).pathname === '/api/map/resolve') resolutions.push(request.url()); };
    page.on('request', record);
    await configure(true);
    assert.equal(await current('main.ditamap'), tracking.setEnabled(before, true));
    await page.click('#authorUndoButton'); assert.equal(await current('main.ditamap'), before);
    await page.click('#authorRedoButton'); assert.equal(await current('main.ditamap'), tracking.setEnabled(before, true));
    assert.ok(await mounted.evaluate(node => node.isConnected));
    assert.ok(await page.evaluate(() => document.querySelector('[data-map-title]').ditaSourceContent === window.DitaApp.state.filesMap.get('main.ditamap').current));
    await select('#other-code', 4); await page.keyboard.type(' X'); const changed = await current('b.dita'); assert.match(changed, /oxy_insert_start/);
    assert.equal(tracking.resolve(changed, false), tracking.setEnabled(other, true));
    await page.click('#authorUndoButton'); assert.equal(await current('b.dita'), other); await page.click('#authorRedoButton'); assert.equal(await current('b.dita'), changed);
    await select('#other-code', 0, 6); await page.keyboard.insertText('CLOSE');
    const replacement = await current('b.dita');
    assert.equal(tracking.resolve(replacement, false), tracking.setEnabled(other, true));
    assert.equal(tracking.resolve(replacement, true), tracking.setEnabled(other.replace('OPEN', 'CLOSE'), true));
    await page.click('#authorUndoButton'); assert.equal(await current('b.dita'), changed);
    await configure(false); await select('#other-code', 6); await page.keyboard.type('!'); const off = await current('b.dita');
    assert.equal(tracking.resolve(off, false).includes('OPEN!'), true);
    assert.ok(await sibling.evaluate(node => node.isConnected), 'editing and history keep the other Topic mounted');
    await page.click('#previewButton');
    await page.locator('.map-topic-surface[contenteditable=false] #other-code').waitFor();
    await page.click('#visualButton');
    await page.locator('.map-topic-surface[contenteditable=true] #other-code').waitFor();
    assert.equal(await sibling.evaluate(node => node.isConnected), false);
    const remounted = await page.locator('#code').elementHandle();
    await select('#other-code', 0);
    await page.keyboard.type('Z');
    await page.click('#authorUndoButton');
    assert.equal(await current('b.dita'), off);
    assert.ok(await remounted.evaluate(node => node.isConnected), 'undo after remount uses the new surface index');
    page.off('request', record);
    assert.deepEqual(resolutions, []);
  });
  await t.test('Map bulk rejection validates every restored file before changing any buffer', async () => {
    await page.evaluate(() => {
      const A = window.DitaApp, file = A.state.filesMap.get('b.dita');
      A.setFileContent(file, file.current.replace('</body>', '<?oxy_delete author="QA" content="&lt;p&gt;unfinished"?></body>'), { origin: 'restore' });
    });
    await page.click('#reviewButton'); await page.selectOption('#reviewScope', 'oxygen');
    const before = await page.evaluate(() => [...window.DitaApp.state.filesMap].map(([path, file]) => [path, file.current]));
    await page.click('#rejectAllButton');
    assert.match(await page.locator('#status').textContent(), /无法批量应用修订/);
    assert.deepEqual(await page.evaluate(() => [...window.DitaApp.state.filesMap].map(([path, file]) => [path, file.current])), before);
  });
  await t.test('prose keeps synchronizing after real keyboard spaces, Unicode, save and reload', async () => {
    await page.click('#closeReviewButton'); await open('typing.dita'); await configure(true);
    await select('#typing-p', 0, 'Old prose with a rejection baseline.'.length);
    await page.keyboard.type('HTTP request timeout 60 seconds ');
    await page.keyboard.insertText('中文 😀');
    const revision = await current('typing.dita');
    assert.equal(tracking.resolve(revision, false), tracking.setEnabled(prose, true));
    assert.match(tracking.resolve(revision, true).replace(/\u00a0/g, ' '), /HTTP request timeout 60 seconds 中文 😀/);
    assert.doesNotMatch(await page.locator('#status').textContent(), /同步失败|空白结构较复杂/);
    await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('typing.dita').dirty);
    assert.equal(await fs.readFile(path.join(repo, 'typing.dita'), 'utf8'), revision);
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root); await open('typing.dita');
    assert.equal(await current('typing.dita'), revision);
    assert.equal((await page.locator('#typing-p').textContent()).replace(/\u00a0/g, ' '), 'HTTP request timeout 60 seconds 中文 😀');
  });
  await t.test('native Chromium composition commits tracked Chinese once and cancellation keeps history untouched', async () => {
    const initial = await current('typing.dita'), initialText = await page.locator('#typing-p').textContent();
    const offset = initialText.length;
    const depth = () => page.evaluate(() => window.DitaApp.state.filesMap.get('typing.dita').history.undo.length);
    await select('#typing-p', offset);
    const before = await depth(), cdp = await page.context().newCDPSession(page);
    try {
      const compose = text => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      await compose('zh'); await compose('zhong');
      assert.equal(await current('typing.dita'), initial);
      assert.equal(await depth(), before);
      await compose('');
      assert.equal(await current('typing.dita'), initial);
      assert.equal(await page.locator('#typing-p').textContent(), initialText);
      assert.equal(await depth(), before);
      await compose('zh'); await compose('zhong');
      assert.equal(await current('typing.dita'), initial);
      await cdp.send('Input.insertText', { text: '中' });
      await page.waitForFunction(() => window.DitaOxygenTracking.resolve(window.DitaApp.state.filesMap.get('typing.dita').current, true).includes('😀中'));
      const changed = await current('typing.dita');
      assert.equal(await depth(), before + 1);
      assert.doesNotMatch(changed, /zhong/);
      assert.equal(tracking.resolve(changed, false), tracking.setEnabled(prose, true));
      await page.keyboard.press('Control+z'); assert.equal(await current('typing.dita'), initial);
      await page.keyboard.press('Control+y'); assert.equal(await current('typing.dita'), changed);
      await select('#typing-p', (await page.locator('#typing-p').textContent()).length);
      await compose('wen'); await cdp.send('Input.insertText', { text: '文' });
      await page.waitForFunction(() => window.DitaOxygenTracking.resolve(window.DitaApp.state.filesMap.get('typing.dita').current, true).includes('😀中文'));
      assert.equal(await depth(), before + 2);
      await page.keyboard.press('Control+z'); assert.equal(await current('typing.dita'), changed);
      await page.keyboard.press('Control+z'); assert.equal(await current('typing.dita'), initial);
      await select('#typing-p', 0, 4);
      await compose('shuru'); assert.equal(await current('typing.dita'), initial);
      await compose('');
      assert.equal(await page.locator('#typing-p').textContent(), initialText);
      assert.equal(await page.evaluate(() => getSelection().toString()), initialText.slice(0, 4));
      assert.equal(await current('typing.dita'), initial);
      assert.equal(await depth(), before);
    } finally { await cdp.detach(); }
  });
  await t.test('Author input crosses an earlier tracked replacement and undo restores its pending revisions', async () => {
    const before = await current('typing.dita');
    const text = await page.locator('#typing-p').textContent();
    await select('#typing-p', 0, text.length);
    const session = await page.context().newCDPSession(page);
    try {
      await session.send('Input.imeSetComposition', { text: 'she', selectionStart: 3, selectionEnd: 3 });
      assert.equal(await current('typing.dita'), before);
      await session.send('Input.insertText', { text: '设置' });
      assert.equal(tracking.resolve(await current('typing.dita'), false), tracking.setEnabled(prose, true));
      assert.match(tracking.resolve(await current('typing.dita'), true), /<p id="typing-p">设置<\/p>/);
      await page.keyboard.press('Control+z'); assert.equal(await current('typing.dita'), before);
    } finally { await session.detach(); }
    await select('#typing-p', 0, text.length);
    await page.keyboard.insertText('设置完成 & 继续');
    const changed = await current('typing.dita');
    assert.equal(tracking.resolve(changed, false), tracking.setEnabled(prose, true));
    assert.match(tracking.resolve(changed, true), /<p id="typing-p">设置完成 &amp; 继续<\/p>/);
    await page.keyboard.press('Control+z');
    assert.equal(await current('typing.dita'), before);
  });
  await t.test('cancelling a native candidate restores the original Source value and selection', async () => {
    await configure(false);
    await page.click('#sourceButton');
    const source = page.locator('#editor'), initial = await source.inputValue();
    const start = initial.indexOf('Typing');
    assert.notEqual(start, -1);
    await source.focus();
    await source.evaluate((node, start) => node.setSelectionRange(start, start + 6), start);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.imeSetComposition', { text: 'shuru', selectionStart: 5, selectionEnd: 5 });
      assert.equal(await current('typing.dita'), initial);
      await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
      assert.equal(await source.inputValue(), initial);
      assert.deepEqual(await source.evaluate(node => [node.selectionStart, node.selectionEnd]), [start, start + 6]);
      assert.equal(await current('typing.dita'), initial);
    } finally { await cdp.detach(); }
  });
  await t.test('real Web Author revisions retain their bytes and author while nearby text is edited, saved and reviewed', async () => {
    await open('native.dita');
    await page.click('#visualButton');
    assert.equal(await page.locator('#trackingButton').getAttribute('aria-pressed'), 'true');
    const originals = collectOxyTrackedChanges(native).map(change => native.slice(change.index, change.index + change.matchLength));
    const code = page.locator('#code-main');
    const retry = (await code.textContent()).indexOf('RETRY=3');
    await select('#code-main', retry, retry + 'RETRY=3'.length);
    await page.keyboard.insertText('RETRY=5');
    const changed = await current('native.dita');
    const eol = native.includes('\r\n') ? '\r\n' : '\n';
    assert.ok(tracking.resolve(changed, true).includes('TIMEOUT=90' + eol + '    RETRY=5'));
    assert.deepEqual(collectOxyTrackedChanges(changed).filter(change => change.author === 'Anonymous')
      .map(change => changed.slice(change.index, change.index + change.matchLength)), originals);
    assert.ok(collectOxyTrackedChanges(changed).some(change => change.author === '研发 & QA'));
    await page.keyboard.press('Control+z');
    assert.equal(await current('native.dita'), native);
    await page.keyboard.press('Control+y');
    assert.equal(await current('native.dita'), changed);
    const timeout = (await code.textContent()).indexOf('90');
    await select('#code-main', timeout, timeout + 2);
    await page.keyboard.insertText('60');
    assert.equal(await current('native.dita'), changed);
    assert.match(await page.locator('#status').textContent(), /其他作者或外部导入/);
    await page.click('#saveButton');
    await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('native.dita').dirty);
    assert.equal(await fs.readFile(path.join(repo, 'native.dita'), 'utf8'), changed);
    await page.reload();
    await page.waitForFunction(() => window.DitaApp?.state.root);
    await open('native.dita');
    await page.click('#reviewButton');
    await page.selectOption('#reviewScope', 'oxygen');
    assert.equal(await page.locator('#diff .oxy-author').filter({ hasText: /^Anonymous$/ }).count(), 4);
    assert.equal(await current('native.dita'), changed);
  });
  await t.test('single rejection preserves overlapping revisions and bulk rejection saves a valid document', async () => {
    await page.click('#closeReviewButton'); await open('overlap.dita');
    await page.click('#reviewButton'); await page.selectOption('#reviewScope', 'oxygen');
    assert.equal(await page.locator('#diff .oxy-change').count(), 4);
    const reject = page.locator('#diff .oxy-insert-type').first().getByRole('button', { name: '拒绝', exact: true });
    await reject.click();
    assert.match(await page.locator('#status').textContent(), /请先处理交叠的修订或批注/);
    assert.equal(await current('overlap.dita'), overlapping);
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('overlap.dita').dirty), false);
    assert.equal(await page.locator('#diff .oxy-change').count(), 4);

    await page.locator('#diff .oxy-comment-type').first().getByRole('button', { name: '接受', exact: true }).click();
    await reject.click();
    const reviewed = overlapping.replace(insert + 'inserted ' + comment + 'annotated' + insertEnd + ' end' + commentEnd, ' end');
    assert.equal(await current('overlap.dita'), reviewed);
    assert.equal(await fs.readFile(path.join(repo, 'overlap.dita'), 'utf8'), overlapping);
    await page.click('#rejectAllButton');
    const expected = reviewed.replace(comment + 'Original ' + insert + 'inserted' + commentEnd + ' text' + insertEnd, 'Original ');
    assert.equal(await current('overlap.dita'), expected);
    await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('overlap.dita').dirty);
    assert.equal(await fs.readFile(path.join(repo, 'overlap.dita'), 'utf8'), expected);
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root); await open('overlap.dita');
    assert.equal(await current('overlap.dita'), expected);
    assert.deepEqual(collectOxyTrackedChanges(expected), []);
  });
  await t.test('GBK tracked IME replacement survives save and reload with exact rejection baseline', async () => {
    await open('ime.dita'); await configure(true);
    await select('#ime-p', 2, 5);
    const initial = await current('ime.dita'), cdp = await page.context().newCDPSession(page);
    try {
      for (const text of ['x', 'xin', 'xinshuo', 'xinshuoming']) {
        await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
        assert.equal(await current('ime.dita'), initial);
      }
      await cdp.send('Input.insertText', { text: '新说明' });
      await page.waitForFunction(() => window.DitaOxygenTracking.resolve(window.DitaApp.state.filesMap.get('ime.dita').current, true).includes('串口新说明。'));
    } finally { await cdp.detach(); }
    const revision = await current('ime.dita');
    assert.doesNotMatch(revision, /xin|shuo|ming/);
    assert.equal(tracking.resolve(revision, false), tracking.setEnabled(gbk, true));
    assert.equal(tracking.resolve(revision, true), tracking.setEnabled(gbk.replace('旧说明', '新说明'), true));
    await page.keyboard.press('Control+z'); assert.equal(await current('ime.dita'), initial);
    await page.keyboard.press('Control+y'); assert.equal(await current('ime.dita'), revision);
    await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('ime.dita').dirty);
    assert.deepEqual(await fs.readFile(path.join(repo, 'ime.dita')), iconv.encode(revision, 'gbk'));
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root); await open('ime.dita');
    assert.equal(await current('ime.dita'), revision);
    await page.click('#reviewButton'); await page.selectOption('#reviewScope', 'oxygen');
    await page.click('#rejectAllButton');
    assert.equal(await current('ime.dita'), tracking.setEnabled(gbk, true));
  });
  await t.test('Map bulk review cannot silently skip an unavailable Topic and recovers after retry', async () => {
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root);
    const unavailable = url => url.pathname === '/api/file' && url.searchParams.get('path') === 'z-late.dita';
    await page.route(unavailable, route => route.fulfill({ status: 503, body: '暂时无法读取章节' }));
    await open('z-partial.ditamap');
    await page.click('#reviewButton');
    await page.selectOption('#reviewScope', 'oxygen');
    await page.locator('[data-map-topic-path="z-late.dita"] .preview-error').waitFor();
    await page.locator('#diff .oxy-change').first().waitFor();
    const original = await current('native.dita');
    assert.equal(await page.isDisabled('#acceptAllButton'), true);
    assert.equal(await page.isDisabled('#rejectAllButton'), true);
    assert.match(await page.innerText('#reviewMeta'), /1 个章节未加载/);
    await page.dispatchEvent('#acceptAllButton', 'click');
    assert.equal(await current('native.dita'), original);
    await page.unroute(unavailable);
    await page.click('#closeReviewButton');
    await page.click('#reviewButton');
    await page.locator('[data-map-topic-path="z-late.dita"] #other-code').waitFor();
    assert.equal(await page.isEnabled('#acceptAllButton'), true);
    assert.doesNotMatch(await page.innerText('#reviewMeta'), /未加载/);
  });
  assert.deepEqual(errors, []);
});
