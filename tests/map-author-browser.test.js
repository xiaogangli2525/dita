'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, execFileSync } = require('node:child_process'), { chromium } = require('playwright-core'), iconv = require('iconv-lite');
const { collectDemoFiles } = require('../scripts/demo-workspace');
const { readTitle, replaceTitle } = require('../public/editor/map-source');

test('Map title writing preserves real HTTP sources, chapter surfaces and shared history', async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-map-author-')), repo = path.join(temporary, 'docs');
  const manual = 'http_httpsusermanual.ditamap';
  const corpus = collectDemoFiles(path.join(__dirname, '../examples/http_httpsusermanual'), manual);
  for (const [name, bytes] of corpus) {
    await fs.mkdir(path.dirname(path.join(repo, name)), { recursive: true });
    await fs.writeFile(path.join(repo, name), bytes);
  }
  const book = '<?xml version="1.0" encoding="GBK"?>\r\n<!--keep-->\r\n<bookmap id="book"><booktitle><booklibrary>模组库</booklibrary><mainbooktitle>HTTP 手册</mainbooktitle><booktitlealt>副标题</booktitlealt></booktitle><chapter href="small.dita"/></bookmap>\r\n<?tail keep?>';
  await fs.writeFile(path.join(repo, 'book.ditamap'), iconv.encode(book, 'gbk'));
  await fs.writeFile(path.join(repo, 'small.dita'), '<topic><title>小节</title><body><p>正文不变</p></body></topic>');
  const protectedMap = '<map><title>HTTP <b>重要</b><?oxy_comment_start author="研发"?>说明<?oxy_comment_end?></title><topicref href="small.dita"/></map>';
  await fs.writeFile(path.join(repo, 'protected.ditamap'), protectedMap);
  const legacy = '<map title = \'Legacy &amp; HTTP\'><topicref href="small.dita"/></map>';
  await fs.writeFile(path.join(repo, 'legacy.ditamap'), legacy);
  const largeMap = '<map><title>Large Map</title><!--' + 'x'.repeat(6 * 1024 * 1024) + '--><topicref href="small.dita"/></map>';
  await fs.writeFile(path.join(repo, 'large.ditamap'), largeMap);
  const chapters = Array.from({ length: 24 }, (_, i) => 'chapter-' + i + '.dita');
  await fs.writeFile(path.join(repo, 'progress.ditamap'), '<map><title>渐进加载</title>' + chapters.map(name => `<topicref href="${name}"/>`).join('') + '</map>');
  for (const name of chapters) await fs.writeFile(path.join(repo, name), `<topic><title>${name}</title><body><p>正文</p></body></topic>`);
  for (const args of [['init'], ['add', '.'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture']]) execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  const port = await new Promise(resolve => { const socket = net.createServer(); socket.listen(0, '127.0.0.1', () => { const port = socket.address().port; socket.close(() => resolve(port)); }); });
  const server = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, DOCS_ROOT: repo, REPOSITORIES_ROOT: temporary, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser;
  t.after(async () => { await browser?.close(); if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); } await fs.rm(temporary, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('server timeout')), 10000); server.stdout.once('data', () => { clearTimeout(timer); resolve(); }); server.once('error', reject); });
  browser = await chromium.launch({ headless: true, ...(process.env.DITA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DITA_CHROMIUM_EXECUTABLE } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] }), errors = [];
  page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + port); await page.waitForFunction(() => window.DitaApp?.state.root);
  const open = async name => {
    await page.evaluate(name => window.DitaApp.openFile(name), name);
    await page.waitForFunction(name => window.DitaApp.state.activePath === name && document.querySelector('[data-map-title]')?.ditaSourceContent === window.DitaApp.state.filesMap.get(name).current, name);
  };
  const current = name => page.evaluate(name => window.DitaApp.state.filesMap.get(name).current, name);
  const save = async name => {
    await page.click('#saveButton'); await page.waitForSelector('#saveScopeDialog[open]');
    await page.click('#saveScopeForm button[type=submit]');
    await page.waitForFunction(name => !window.DitaApp.saving && !window.DitaApp.state.filesMap.get(name).dirty, name);
  };

  await t.test('real HTTP title supports continuous input, grouped undo and redo without remounting chapters', async () => {
    await page.evaluate(() => {
      const parse = DOMParser.prototype.parseFromString;
      window.topicParses = 0;
      DOMParser.prototype.parseFromString = function (...args) {
        const doc = parse.apply(this, args);
        if (['topic', 'reference', 'concept', 'task'].includes(doc.documentElement.localName)) window.topicParses++;
        return doc;
      };
      window.stopCounting = () => { DOMParser.prototype.parseFromString = parse; return window.topicParses; };
    });
    await open(manual);
    const count = await page.evaluate(() => window.stopCounting());
    assert.equal(count, 25, 'each chapter is parsed once for its header and body');
    assert.equal(await page.locator('.map-topic-header strong').count(), 25);
    const original = await current(manual), title = readTitle(original).text;
    assert.equal(await page.locator('.map-topic-surface').count(), 25);
    await page.evaluate(() => { window.retainedTitle = document.querySelector('[data-map-title]'); window.retainedChapter = document.querySelector('.map-topic-surface'); });
    await page.locator('[data-map-title]').click(); await page.keyboard.press('End');
    await page.locator('[data-map-title]').pressSequentially(' TEST', { delay: 30 });
    assert.equal(await current(manual), replaceTitle(original, title + ' TEST'));
    assert.equal(await page.evaluate(name => window.DitaApp.state.filesMap.get(name).history.undo.length, manual), 1);
    assert.equal(await page.evaluate(() => window.retainedTitle.isConnected && window.retainedChapter.isConnected && document.activeElement === window.retainedTitle), true);
    await page.click('#authorUndoButton'); assert.equal(await current(manual), original);
    await page.click('#authorRedoButton'); assert.equal(await current(manual), replaceTitle(original, title + ' TEST'));
    assert.equal(await page.evaluate(() => window.retainedTitle.isConnected && window.retainedChapter.isConnected), true);
    await save(manual);
    const encoding = corpus.get(manual).toString('ascii', 0, 200).match(/encoding\s*=\s*["']([^"']+)/i)?.[1] || 'utf8';
    assert.deepEqual(await fs.readFile(path.join(repo, manual)), iconv.encode(await current(manual), encoding));
    // Reopen from disk, and keep every other real corpus file byte-for-byte.
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root); await open(manual);
    assert.equal(await page.locator('[data-map-title]').textContent(), title + ' TEST');
    for (const [name, bytes] of corpus) if (name !== manual) assert.deepEqual(await fs.readFile(path.join(repo, name)), bytes);
  });

  await t.test('Bookmap title edits preserve GBK, CRLF, library/subtitle and trailing processing instructions', async () => {
    await open('book.ditamap'); await page.locator('[data-map-title]').fill('HTTP 新手册 & HTTPS');
    const expected = book.replace('>HTTP 手册<', '>HTTP 新手册 &amp; HTTPS<');
    assert.equal(await current('book.ditamap'), expected);
    await save('book.ditamap'); assert.deepEqual(await fs.readFile(path.join(repo, 'book.ditamap')), iconv.encode(expected, 'gbk'));
    await page.click('#sourceButton'); assert.equal(await page.inputValue('#editor'), expected.replace(/\r\n/g, '\n'));
    assert.equal(await current('book.ditamap'), expected);
    await page.click('#visualButton'); await page.waitForSelector('[data-map-title]');
    assert.equal(await page.locator('[data-map-title]').textContent(), 'HTTP 新手册 & HTTPS');
  });

  await t.test('protected title markup explains Source editing and cannot be flattened by typing', async () => {
    await open('protected.ditamap');
    assert.equal(await page.locator('[data-map-title]').getAttribute('contenteditable'), 'false');
    assert.match(await page.locator('.map-author-empty').innerText(), /源码模式/);
    await page.locator('[data-map-title]').click(); await page.keyboard.type('UNWANTED');
    assert.equal(await current('protected.ditamap'), protectedMap);
    await page.click('#sourceButton'); assert.equal(await page.inputValue('#editor'), protectedMap);
  });
  await t.test('legacy Map title supports plain clipboard, empty-title recovery and one-step undo', async () => {
    await open('legacy.ditamap');
    await page.locator('[data-map-title]').fill('');
    assert.equal(await current('legacy.ditamap'), legacy.replace('Legacy &amp; HTTP', ''));
    await page.evaluate(() => navigator.clipboard.writeText('HTTP <&>'));
    await page.keyboard.press('Control+v');
    assert.equal(await current('legacy.ditamap'), legacy.replace('Legacy &amp; HTTP', 'HTTP &lt;&amp;&gt;'));
    await page.click('#authorUndoButton'); assert.equal(await current('legacy.ditamap'), legacy.replace('Legacy &amp; HTTP', ''));
    await page.click('#authorUndoButton'); assert.equal(await current('legacy.ditamap'), legacy);
    await page.locator('[data-map-title]').press('Enter'); assert.equal(await current('legacy.ditamap'), legacy);
    await page.locator('[data-map-title]').press('End'); await page.keyboard.insertText(' 新版');
    assert.equal(await current('legacy.ditamap'), legacy.replace('Legacy &amp; HTTP', 'Legacy &amp; HTTP 新版'));
  });
  await t.test('direct Author modules round-trip all real HTTP Topics and patch only their title text', async () => {
    const names = [...corpus.keys()].filter(name => /\.(dita|xml)$/i.test(name));
    const result = await page.evaluate(names => {
      const failures = [];
      for (const name of names) {
        const file = window.DitaApp.state.filesMap.get(name), input = file.current;
        const parsed = window.DitaXmlDom.parseSource(input);
        const surface = window.DitaAuthorRenderer.createAuthorTopic(input, document, false, name, parsed.document);
        if (window.DitaAuthorSource.updateSource(input, surface) !== input) failures.push(name + ': round-trip');
        const title = parsed.tree.children.find(node => node.name === 'title');
        if (title?.close) {
          const heading = surface.querySelector('h2'); heading.append(document.createTextNode(' CHECK'));
          const once = window.DitaAuthorSource.updateSource(input, surface);
          heading.append(document.createTextNode(' AGAIN'));
          const twice = window.DitaAuthorSource.updateSource(once, surface);
          if (twice !== input.slice(0, title.close.start) + ' CHECK AGAIN' + input.slice(title.close.start)) failures.push(name + ': patch');
        }
        if (file.current !== input) failures.push(name + ': live buffer changed');
      }
      return { count: names.length, failures };
    }, names);
    assert.equal(result.count, 25); assert.deepEqual(result.failures, []);
  });
  await t.test('compact chapter DOM retains CALS metadata, nested tables and original XML gaps', async () => {
    const result = await page.evaluate(() => {
      const inner = '<table><tgroup cols="1"><tbody><row><entry>内表</entry></row></tbody></tgroup></table>';
      const table = '<table id="t"><title>表格</title><tgroup cols="2"><colspec colname="a"/><colspec colname="b"/>' +
        '<tbody outputclass="keep"><row id="first"><entry namest="a" nameend="b">单元格</entry></row>' +
        '<row><entry>第二行</entry><entry>' + inner + '</entry></row></tbody></tgroup></table>';
      const input = '<topic><title>标题</title><body>\r\n  <p>保留 <b>行内</b> 空格</p>\r\n  ' + table +
        '\r\n  <section xml:space="preserve">\n<p>甲</p>\n<p>乙</p>\n</section>\r\n</body></topic>';
      const view = window.DitaAuthorRenderer.createAuthorTopic(input, document);
      const body = view.querySelector('[data-dita-body]');
      const metadata = view.querySelector('[data-dita-source=table]').dataset.ditaOriginal;
      const baseline = window.DitaAuthorSource.updateSource(input, view);
      view.querySelector('td').textContent = '更新';
      return { exact: baseline === input, edited: window.DitaAuthorSource.updateSource(input, view) === input.replace('单元格', '更新'),
        count: body.childNodes.length, preserved: body.lastElementChild.childNodes.length, rows: view.querySelectorAll('tr').length,
        metadata: metadata.includes('colspec') && metadata.includes('outputclass="keep"') && !metadata.includes('<row') };
    });
    assert.deepEqual(result, { exact: true, edited: true, count: 3, preserved: 5, rows: 3, metadata: true });
  });
  await t.test('canonical ranges preserve CRLF, CDATA, PI, entities and quoted angle brackets during Author edits', async () => {
    const result = await page.evaluate(async () => {
      const input = '<?xml version="1.0" encoding="GBK"?>\r\n<!DOCTYPE topic [<!ELEMENT topic ANY>]>\r\n<!--keep--><topic id="t"><title>🔧 &amp; HTTP</title><body><p a="a > b"><![CDATA[A < B]]></p><?revision keep?></body></topic>\r\n<?tail keep?>';
      const surface = window.DitaAuthorRenderer.createAuthorTopic(input, document);
      const before = window.DitaAuthorSource.updateSource(input, surface);
      surface.querySelector('h2').append(document.createTextNode(' 更新'));
      const after = window.DitaAuthorSource.updateSource(input, surface);
      const args = { map: { title: 'CDATA', children: [{ type: 'file', path: 'cdata.dita' }] }, files: new Map([['cdata.dita', { current: input }]]) };
      const html = await window.DitaVisualCore.exportMapToHtml(args), md = await window.DitaVisualCore.exportMapToMarkdown(args);
      const preview = new DOMParser().parseFromString(window.DitaVisualCore.renderMarkdownToHtml(md), 'text/html');
      return { unchanged: before === input, exact: after === input.replace('🔧 &amp; HTTP</title>', '🔧 &amp; HTTP 更新</title>'),
        visible: surface.textContent.includes('A < B'), html: html.includes('A &lt; B'),
        md: md.includes('A &lt; B') && preview.body.textContent.includes('A < B') };
    });
    assert.deepEqual(result, { unchanged: true, exact: true, visible: true, html: true, md: true });
  });
  await t.test('a 6 MiB Map can open the save scope and persist an edited title', async () => {
    await open('large.ditamap');
    await page.locator('[data-map-title]').fill('Large Map revised');
    await save('large.ditamap');
    assert.ok(await fs.readFile(path.join(repo, 'large.ditamap'), 'utf8') === largeMap.replace('Large Map', 'Large Map revised'));
  });
  await t.test('slow chapters allow early reading without enabling edits or overwriting a different document', async () => {
    const openProgress = () => page.evaluate(() => { void window.DitaApp.openFile('progress.ditamap'); });
    for (const index of [5, 21]) {
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const pattern = '**/api/file?path=' + chapters[index];
      await page.route(pattern, async route => { await gate; await route.continue(); });
      try {
        await openProgress();
        await page.waitForFunction(n => document.querySelectorAll('.map-topic-preview').length === n, index);
        assert.equal(await page.locator('.map-author-title').getAttribute('contenteditable'), 'false');
        assert.equal(await page.locator('.map-topic-surface,[data-map-title]').count(), 0);
        assert.equal(await page.locator('.map-topic-preview[inert]').count(), index);
        await page.evaluate(() => { window.firstPreview = document.querySelector('.map-topic-preview'); });
        assert.equal(await page.locator('.map-load-progress').getAttribute('aria-valuenow'), String(index));
        if (index === 5) {
          assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.has('chapter-18.dita')), false);
          await open('book.ditamap');
        } else {
          await page.evaluate(() => {
            const chapter = window.readingChapter = document.querySelectorAll('.map-topic-preview')[12];
            chapter.scrollIntoView({ block: 'center', behavior: 'instant' });
            window.readingTop = chapter.getBoundingClientRect().top;
          });
        }
      } finally {
        release();
      }
      await page.waitForFunction(name => window.DitaApp.state.filesMap.has(name), chapters[index]);
      await page.unroute(pattern);
      if (index === 5) {
        assert.equal(await page.locator('.map-load-progress,.map-topic-preview').count(), 0);
        assert.equal(await page.locator('.map-topic-surface').count(), 1);
      } else {
        await page.waitForSelector('[data-map-title]');
        assert.equal(await page.evaluate(() => window.firstPreview === document.querySelector('.map-topic-surface') && !window.firstPreview.inert), true);
        const shift = await page.evaluate(() => window.readingChapter.getBoundingClientRect().top - window.readingTop);
        assert.ok(Math.abs(shift) < 2, 'chapter moved ' + shift + 'px when editing became available');
        assert.deepEqual(await page.locator('.map-topic-surface[contenteditable=true]').evaluateAll(nodes => nodes.map(n => n.dataset.mapTopicPath)), chapters);
      }
    }
  });
  assert.deepEqual(errors, []);
});
