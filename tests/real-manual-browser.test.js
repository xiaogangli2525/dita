'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { spawn, execFileSync } = require('node:child_process'), { createHash } = require('node:crypto');
const { chromium } = require('playwright-core'), { unzipSync, strFromU8 } = require('fflate');
const { collectDemoFiles } = require('../scripts/demo-workspace');
const templates = require('../public/delivery/template-core');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const compact = text => text.replace(/\s+/g, '');

test('real HTTP manual survives visual editing, review, save and two-model delivery with explicit format limits', async t => {
  const sourceRoot = path.join(__dirname, '../examples/http_httpsusermanual'), mapPath = 'http_httpsusermanual.ditamap';
  const englishMap = 'http_httpsusermanual_en.ditamap';
  const chineseOriginals = collectDemoFiles(sourceRoot, mapPath);
  const originals = new Map([...chineseOriginals, ...collectDemoFiles(sourceRoot, englishMap)]);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-real-manual-')), repo = path.join(temp, 'docs');
  const output = process.env.DITA_MANUAL_QA_DIR;
  if (output) await fs.mkdir(output, { recursive: true });
  for (const [name, bytes] of originals) { await fs.mkdir(path.dirname(path.join(repo, name)), { recursive: true }); await fs.writeFile(path.join(repo, name), bytes); }
  for (const args of [['init'], ['add', '.'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Real manual acceptance copy']]) execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  const port = await new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const p = server.address().port; server.close(() => resolve(p)); }); });
  const server = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, DOCS_ROOT: repo, REPOSITORIES_ROOT: temp, PORT: String(port), DITA_TEMPLATE_DIR: path.join(temp, 'templates'), DITA_AI_CONFIG_FILE: path.join(temp, 'ai.json'), DITA_AI_BASE_URL: '', DITA_AI_API_KEY: '', DITA_AI_MODEL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser;
  t.after(async () => { await browser?.close(); if (server.exitCode == null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); } await fs.rm(temp, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('server timeout')), 10000); server.stdout.once('data', () => { clearTimeout(timer); resolve(); }); server.once('error', reject); });
  browser = await chromium.launch({ headless: true, ...(process.env.DITA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DITA_CHROMIUM_EXECUTABLE } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } }), errors = [], deliveries = [];
  page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(15000);
  await page.goto('http://127.0.0.1:' + port); await page.waitForFunction(() => window.DitaApp?.state.root);
  const open = file => page.evaluate(file => window.DitaApp.openFile(file), file);
  const editedPath = 'topics/r_https_example.dita', original = originals.get(editedPath).toString('utf8');
  const expected = original.replace('SSL相应参数设置', 'SSL相关参数设置');
  assert.notEqual(expected, original);
  async function stage(name, action) {
    let passed = false;
    await t.test(name, async () => { await action(); passed = true; });
    assert.ok(passed, 'Stop dependent acceptance steps after: ' + name);
  }
  await stage('editing keeps native DITA and commands intact; review marks disappear only after acceptance and disk changes only on save', async () => {
    await open(editedPath);
    const note = page.locator('#visualEditor [data-dita-source="note"]').filter({ hasText: 'SSL相应参数设置' }); await note.waitFor();
    await note.click();
    await note.evaluate(element => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT); let node;
      while ((node = walker.nextNode())) if (node.data.includes('相应参数')) break;
      if (!node) throw Error('Expected source text not rendered');
      const start = node.data.indexOf('相应参数'), range = document.createRange(); range.setStart(node, start); range.setEnd(node, start + 2);
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); document.dispatchEvent(new Event('selectionchange'));
    });
    await page.keyboard.insertText('相关');
    await page.waitForFunction(({ editedPath, expected }) => window.DitaApp.state.filesMap.get(editedPath).current === expected, { editedPath, expected });
    assert.equal(await fs.readFile(path.join(repo, editedPath), 'utf8'), original);
    await page.click('#reviewButton');
    const removed = page.locator('#visualEditor [data-review-text="old"]'), added = page.locator('#visualEditor [data-review-text="new"]');
    assert.equal(await removed.textContent(), '应'); assert.equal(await added.textContent(), '关');
    assert.match(await removed.evaluate(node => getComputedStyle(node).textDecorationLine), /line-through/);
    assert.notEqual(await removed.evaluate(node => getComputedStyle(node).backgroundColor), await added.evaluate(node => getComputedStyle(node).backgroundColor));
    await page.locator('#diff').getByRole('button', { name: '接受此块', exact: true }).click();
    assert.equal(await page.locator('#visualEditor [data-review-text]').count(), 0);
    assert.equal(await fs.readFile(path.join(repo, editedPath), 'utf8'), original);
    await page.click('#saveButton'); await page.waitForFunction(editedPath => !window.DitaApp.state.filesMap.get(editedPath).dirty, editedPath);
    assert.equal(await fs.readFile(path.join(repo, editedPath), 'utf8'), expected);
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root); await open(editedPath);
    assert.match(await page.locator('#visualEditor').innerText(), /SSL相关参数设置/);
  });
  const sourcePackage = process.env.DITA_MANUAL_TEMPLATE_FILE ? JSON.parse(await fs.readFile(process.env.DITA_MANUAL_TEMPLATE_FILE, 'utf8')) : templates.builtins().find(pack => pack.id === 'enterprise-blue' && pack.version === '1.2.0');
  const pack = templates.normalizePackage({ ...sourcePackage, id: 'acceptance-enterprise', version: '1.0.0', formats: ['pdf', 'docx'] });
  const imported = await page.evaluate(async pack => { const response = await window.DitaApp.api.request('/api/templates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pack) }); if (!response.ok) throw Error(await window.DitaApp.api.error(response)); return response.json(); }, pack);
  assert.equal(imported.sha256, hash(JSON.stringify(pack)));
  await open(mapPath);
  for (const model of ['ML307G', 'ML307N']) {
    let expectedNotes = [], expectedCommands = [], mergedTables = [];
    for (const format of ['html', 'md', 'pdf', 'docx']) await stage(model + ' ' + format + ' contains the saved edit and filtered notes with matching provenance', async () => {
      await page.click('#exportMenuButton'); await page.locator('#exportModel:not(:disabled)').waitFor();
      await page.selectOption('#exportFilter', 'filters/filter_tbd.ditaval'); await page.locator('#exportModel:not(:disabled)').waitFor();
      await page.selectOption('#exportModel', model); await page.check('#exportPrefixNotes'); await page.selectOption('#exportFormat', format);
      await page.fill('#exportVersion', 'V6.2.1-验收');
      if (['pdf', 'docx'].includes(format)) {
        await page.selectOption('#exportTemplate', templates.key(pack));
        await page.fill('#exportTitle', 'HTTP/HTTPS用户手册'); await page.fill('#exportCompany', pack.company.name || '文档交付验收');
        await page.fill('#exportDocumentId', 'HTTP-ACCEPTANCE');
      }
      await page.click('#modelExportForm [value=check]');
      await page.waitForFunction(() => !document.querySelector('[data-delivery-step=export]').disabled || document.getElementById('modelExportError').textContent.trim(), null, { timeout: 60000 });
      const error = await page.locator('#modelExportError').innerText();
      if (format === 'md') assert.match(await page.locator('#exportFormatHint').innerText(), /合并单元格.*内嵌 HTML/);
      assert.equal(error, '');
      const pending = page.waitForEvent('download', { timeout: 60000 }); await page.click('#modelExportForm [value=download]');
      const download = await pending, bytes = await fs.readFile(await download.path()), filename = download.suggestedFilename();
      if (output) await fs.writeFile(path.join(output, filename), bytes);
      await page.waitForFunction(filename => window.DitaApp.lastDeliveryRecord?.filename === filename, filename);
      const record = await page.evaluate(() => window.DitaApp.lastDeliveryRecord);
      assert.equal(record.outputSha256, hash(bytes)); assert.equal(record.model, model); assert.equal(record.filterPath, 'filters/filter_tbd.ditaval');
      assert.equal(record.modelNotePrefixPolicy, 'explicit-prefix-v1'); assert.deepEqual(record.unsavedPaths, []);
      assert.equal(record.documents.find(doc => doc.path === editedPath).sha256, hash(expected));
      let text, notes;
      if (format === 'html') {
        const doc = await browser.newPage(); await doc.setContent(bytes.toString('utf8'));
        expectedNotes = await doc.locator('.export-footnotes > ol > li').allTextContents(); expectedNotes = expectedNotes.map(text => text.replace(/↩\s*返回正文/g, '').trim());
        assert.ok(expectedNotes.length > 0);
        mergedTables = await doc.locator('table:has([colspan], [rowspan])').evaluateAll(tables => tables.map(table => table.outerHTML));
        assert.ok(mergedTables.length);
        text = await doc.locator('body').innerText(); notes = expectedNotes.join('\n');
        expectedCommands = [...new Set(text.match(/AT\+[A-Z][A-Z0-9_]*/g) || [])]; assert.ok(expectedCommands.length >= 10);
        await doc.close();
      } else if (format === 'md') {
        const md = bytes.toString('utf8');
        ({ text, notes } = await page.evaluate(({ md, mergedTables }) => {
          const doc = new DOMParser().parseFromString(md, 'text/html');
          const tables = [...doc.querySelectorAll('table')].map(table => table.outerHTML);
          if (JSON.stringify(tables) !== JSON.stringify(mergedTables)) throw Error('Merged table differs from HTML');
          const items = doc.querySelectorAll('.export-footnotes > ol > li');
          if ([...doc.querySelectorAll('.fn-ref a')].some(a => !doc.getElementById(a.hash.slice(1)))) throw Error('Missing table note');
          return { text: doc.body.textContent, notes: [...items].map(li => li.textContent).join('\n') };
        }, { md, mergedTables }));
        assert.match(text, /分包是在网络包/);
        assert.ok(notes);
      } else if (format === 'pdf') {
        assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
        const pdfPath = path.join(temp, model + '.pdf'); await fs.writeFile(pdfPath, bytes);
        const mm = value => value * 72 / 25.4, margins = pack.page.marginsMm, [width, height] = templates.sizes[pack.page.size];
        // Compare body text across page breaks without inserting running headers/footers into a long note.
        text = execFileSync('pdftotext', ['-layout', '-x', String(Math.floor(mm(margins.left)) - 1), '-y', String(Math.floor(mm(margins.top)) - 1), '-W', String(Math.ceil(mm(width - margins.left - margins.right)) + 2), '-H', String(Math.ceil(mm(height - margins.top - margins.bottom)) + 2), pdfPath, '-'], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
        const offset = [...text.matchAll(/^\s*注脚\s*$/gm)].at(-1)?.index; assert.ok(offset != null); notes = text.slice(offset);
      } else {
        const zip = unzipSync(bytes), xml = strFromU8(zip['word/document.xml']);
        assert.match(strFromU8(zip['word/settings.xml']), /<w:updateFields(?: w:val="(?:true|1)")?\s*\/>/, 'request field refresh on open');
        ({ text, notes } = await page.evaluate(xml => {
          const doc = new DOMParser().parseFromString(xml, 'application/xml'), children = [...doc.getElementsByTagName('w:body')[0].children];
          const text = node => [...node.getElementsByTagName('w:t')].map(item => item.textContent).join('');
          const start = children.findIndex(node => text(node) === '注脚'); if (start < 0) throw Error('Missing endnote heading');
          return { text: text(doc), notes: children.slice(start + 1).map(text).join('\n') };
        }, xml));
        assert.match(xml, /TOC .*\\h/);
        const targets = [...xml.matchAll(/PAGEREF (_Toc\d+) /g)].map(match => match[1]);
        const bookmarks = [...xml.matchAll(/w:name="(_Toc\d+)"/g)].map(match => match[1]);
        const anchors = new Set([...xml.matchAll(/w:anchor="(_Toc\d+)"/g)].map(match => match[1]));
        assert.ok(targets.length > 10, 'real manual has a multi-entry native TOC');
        assert.equal(new Set(targets).size, targets.length);
        for (const id of targets) {
          assert.ok(anchors.has(id), 'missing TOC link ' + id);
          assert.equal(bookmarks.filter(name => name === id).length, 1, 'expected one heading for ' + id);
        }
      }
      assert.match(compact(text), /SSL相关参数设置/); assert.doesNotMatch(compact(text), /SSL相应参数设置/);
      for (const command of expectedCommands) assert.ok(compact(text).includes(command), 'preserves ' + command);
      if (notes) {
        const names = notes.match(/\b(?:ML|MN|MR)\d+[A-Z0-9]*(?:-[A-Z0-9]+)*\b/g) || [];
        assert.ok(names.length); assert.ok(names.every(name => name === model), names.join(','));
        for (const note of expectedNotes) assert.ok(compact(notes).includes(compact(note)), 'retains the complete filtered note: ' + note.slice(0, 90));
      }
      if (['pdf', 'docx'].includes(format)) { assert.equal(record.template.sha256, imported.sha256); assert.equal(record.template.fields['manual.model'], model); }
      deliveries.push({ model, format, filename, bytes: bytes.length, sha256: record.outputSha256, notes: expectedNotes.length, commands: expectedCommands.length, templateSha256: record.template?.sha256 || null });
    });
  }
  await stage('the real English Map exports with DITAVAL and locates the unpaired Oxygen marker without it', async () => {
    const sourcePath = 'localization/1-projects/http_httpsusermanual_en/target/topics/r_at_mhttpcontent.dita';
    const original = originals.get(sourcePath).toString('utf8');
    assert.match(original, /<\?oxy_insert_start\b/);
    assert.doesNotMatch(original, /<\?oxy_insert_end\b/);
    await open(englishMap);
    await page.click('#exportMenuButton'); await page.locator('#exportModel:not(:disabled)').waitFor();
    await page.selectOption('#exportFilter', ''); await page.locator('#exportModel:not(:disabled)').waitFor();
    assert.match(await page.locator('#modelExportError').innerText(), /r_at_mhttpcontent\.dita.*Oxygen 修订起始标记没有对应终点/);
    assert.equal(await page.locator('[data-delivery-step=export]').isDisabled(), true);
    const marker = original.match(/<\?oxy_insert_start\b[^]*?\?>/)[0];
    const line = original.slice(0, original.indexOf(marker)).split(/\r\n?|\n/).length;
    await page.click('[data-delivery-step=check]');
    await page.locator('#deliveryChecks').getByRole('button', { name: '定位原文 · ' + sourcePath + ' · 第 ' + line + ' 行', exact: true }).click();
    await page.waitForFunction(marker => {
      const editor = document.getElementById('editor');
      return editor === document.activeElement && editor.value.slice(editor.selectionStart, editor.selectionEnd) === marker;
    }, marker);
    await open(englishMap);
    await page.click('#exportMenuButton'); await page.locator('#exportModel:not(:disabled)').waitFor();
    await page.selectOption('#exportFilter', 'filters/filter_tbd.ditaval'); await page.locator('#exportModel:not(:disabled)').waitFor();
    await page.selectOption('#exportModel', ''); await page.selectOption('#exportFormat', 'html');
    await page.click('#modelExportForm [value=check]'); await page.locator('[data-delivery-step=export]:not(:disabled)').waitFor();
    const pending = page.waitForEvent('download'); await page.click('#modelExportForm [value=download]');
    const artifact = await pending, bytes = await fs.readFile(await artifact.path());
    const html = bytes.toString('utf8');
    assert.match(html, /AT\+MHTTPCONTENT/);
    assert.doesNotMatch(html, /consecutive double quotation marks or commas in input|<\?oxy_insert_start/);
    await page.waitForFunction(filename => window.DitaApp.lastDeliveryRecord?.filename === filename, artifact.suggestedFilename());
    const record = await page.evaluate(() => window.DitaApp.lastDeliveryRecord);
    assert.equal(record.filterPath, 'filters/filter_tbd.ditaval');
    assert.equal(record.outputSha256, hash(bytes));
  });
  for (const [name, bytes] of originals) {
    assert.deepEqual(await fs.readFile(path.join(sourceRoot, name)), bytes, 'supplied manual remains unchanged: ' + name);
    assert.deepEqual(await fs.readFile(path.join(repo, name)), name === editedPath ? Buffer.from(expected) : bytes, 'only the accepted source edit is saved: ' + name);
  }
  assert.deepEqual(errors, []);
  await stage('long HTTP tables keep their real heading visible without changing source or pinning oversized headings', async () => {
    const topic = 'topics/r_at_mhttpcfg.dita';
    for (const path of [topic, mapPath]) {
      await open(path);
      const table = page.locator('#visualEditor table').filter({ has: page.locator('thead').filter({ hasText: 'AT+MHTTPCFG' }) }).first();
      const head = table.locator('thead').first();
      await head.waitFor();
      const before = await page.evaluate(topic => window.DitaApp.state.filesMap.get(topic).current, topic);
      // This real AT table has a full-width command heading and section breaks.
      // Drag only the normal syntax/response row; keep merged cells byte-for-byte.
      const first = table.locator('tbody tr').first().locator('td').first();
      await first.evaluate(cell => cell.scrollIntoView({block:'center'}));
      const box = await first.boundingBox();
      assert.ok(box);
      const x = box.x + box.width - 1, y = box.y + box.height / 2;
      await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+50,y,{steps:4});
      assert.ok(await page.locator('.column-guide').isVisible());
      await page.mouse.up();
      const changed = await page.evaluate(topic => window.DitaApp.state.filesMap.get(topic).current,topic);
      const widths = [...changed.matchAll(/colwidth="([\d.]+)\*"/g)].map(match => Number(match[1]));
      assert.ok(widths[0] > 3 && widths[1] < 7 && Math.abs(widths[0]+widths[1]-10) < 1e-6);
      assert.equal(changed,before.replace('colwidth="3*"','colwidth="' + widths[0] + '*"')
        .replace('colwidth="7*"','colwidth="' + widths[1] + '*"'));
      assert.equal(await head.locator('th').first().getAttribute('colspan'),'2');
      assert.equal(await page.locator('[data-context-action="col-after"]').isDisabled(),true);
      await page.click('#authorUndoButton');
      await head.waitFor();
      assert.equal(await page.evaluate(topic => window.DitaApp.state.filesMap.get(topic).current,topic),before);
      await table.evaluate(element => {
        const editor = document.getElementById('visualEditor');
        editor.scrollTop += element.getBoundingClientRect().top - editor.getBoundingClientRect().top + 450;
      });
      await page.waitForFunction(element => {
        const top = document.getElementById('visualEditor').getBoundingClientRect().top;
        return element.getBoundingClientRect().top < top - 200 && Math.abs(element.tHead.getBoundingClientRect().top - top) < 3;
      }, await table.elementHandle());
      assert.equal(await table.locator('thead').count(), 1);
      const ui = require('./browser-ui');
      await ui.openProperties(page);
      const row = table.locator('tbody tr').filter({ hasText: '通用报头设置，应用' }).first();
      await row.locator('td').first().click();
      const number = page.getByRole('spinbutton', { name: '表格正文行号' });
      const index = await number.inputValue();
      await page.getByRole('button', { name: '固定此行对照' }).click();
      const reference = page.getByRole('list', { name: '对照行内容' });
      assert.match(await reference.innerText(), /通用报头设置/);
      assert.equal(await reference.locator('dt').first().innerText(), 'header');
      await reference.evaluate(list => { list.scrollTop = 100; });
      await page.waitForFunction(() => document.querySelector('.table-reference ol')?.scrollTop >= 99);
      await number.fill('1'); await number.press('Enter');
      assert.equal(await number.inputValue(), '1');
      assert.ok(await reference.evaluate(list => list.scrollTop >= 99));
      assert.match(await reference.innerText(), /通用报头设置/);
      await page.getByRole('button', { name: '回到第 ' + index + ' 行' }).click();
      assert.equal(await number.inputValue(), index);
      await page.getByRole('button', { name: '取消固定' }).click();
      assert.equal(await reference.count(), 0);
      const sections = page.getByRole('navigation', { name: '表内定位' });
      assert.equal(await sections.getByRole('button').count(), 4);
      assert.match(await sections.locator('[aria-current]').innerText(), /参数描述/);
      assert.equal(await page.locator('[data-context-action="row-after"]').isDisabled(), true);
      await sections.getByRole('button', { name: /语法/ }).click();
      assert.match(await sections.locator('[aria-current]').innerText(), /语法/);
      assert.equal(await table.evaluate(el => el.tBodies[0].rows[0].cells[0].contains(getSelection().anchorNode)), true);
      assert.ok(await table.evaluate(el => el.tBodies[0].rows[0].getBoundingClientRect().top >= el.tHead.getBoundingClientRect().bottom - 1));
      await sections.getByRole('button', { name: /示例/ }).press('Enter');
      assert.match(await sections.locator('[aria-current]').innerText(), /示例/);
      await ui.closePanel(page);
      await head.evaluate(el => { el.style.height = '240px'; });
      await page.waitForFunction(el => getComputedStyle(el).position !== 'sticky', await head.elementHandle());
      await head.evaluate(el => { el.style.removeProperty('height'); });
      await page.waitForFunction(el => getComputedStyle(el).position === 'sticky', await head.elementHandle());
      assert.equal(await page.evaluate(topic => window.DitaApp.state.filesMap.get(topic).current, topic), before);
    }
  });
  await stage('the active document stays in the tab strip and the switcher filters by title or path', async () => {
    await open(mapPath);
    await page.locator('.map-topic-surface').first().waitFor();
    // Exercise overflow with intentionally opened tabs, independent of prefetch.
    await page.evaluate(async () => {
      const app = window.DitaApp;
      for (const path of [...app.state.mapAuthorPaths].slice(0, 10)) await app.openFile(path);
    });
    await open('topics/r_at_mhttpcfg.dita');
    await open(editedPath);
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForFunction(() => {
      const tabs = document.getElementById('tabs'), current = tabs.querySelector('.active');
      const box = tabs.getBoundingClientRect(), item = current.getBoundingClientRect();
      return tabs.scrollWidth > tabs.clientWidth && item.left >= box.left && item.right <= box.right;
    });
    await page.click('#switchDocument');
    await page.fill('#switchQuery', 'no-such-file');
    await page.keyboard.press('Enter');
    assert.ok(await page.locator('#switchDialog').isVisible());
    await page.fill('#switchQuery', '参数设置');
    assert.ok(await page.locator('#switchResults button').count() > 0);
    await page.fill('#switchQuery', 'R_AT_MHTTPCFG.DITA');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.DitaApp.state.activePath === 'topics/r_at_mhttpcfg.dita');
    await page.click('#switchDocument');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'switchDocument');
  });
  await stage('unsaved tabs belong to the active manual or individual edited chapters, including in the narrow switcher', async () => {
    await open(mapPath);
    await page.waitForFunction(path => window.DitaApp.state.mapAuthorPaths.has(path) && document.querySelector('.map-topic-surface'), editedPath);
    const edit = filePath => page.evaluate(filePath => {
      const app = window.DitaApp, file = app.state.filesMap.get(filePath);
      app.setFileContent(file, file.current + '\n');
      return file.current;
    }, filePath);
    const pending = await edit(editedPath);
    const marked = () => page.locator('#tabs .dirty:not([hidden])').evaluateAll(items => items.map(item => item.parentElement.dataset.path));
    await page.waitForSelector('#tabs .active .dirty:not([hidden])');
    assert.deepEqual(await marked(), [mapPath]);
    await open(editedPath);
    assert.deepEqual(await marked(), [editedPath]);
    const other = 'topics/r_at_mhttpcfg.dita';
    await open(other);
    await edit(other);
    assert.deepEqual((await marked()).sort(), [other, editedPath].sort());
    await page.evaluate(() => window.DitaTheme.set('dark'));
    await page.setViewportSize({ width: 390, height: 720 });
    await page.click('#switchDocument');
    const dialog = page.locator('#switchDialog'), query = page.locator('#switchQuery');
    assert.equal(await page.locator('#switchDirty').textContent(), '未保存 2');
    const before = await query.boundingBox();
    await page.click('#switchDirty');
    assert.equal((await query.boundingBox()).y, before.y);
    assert.equal(await page.locator('#switchResults button').count(), 2);
    assert.equal(await page.locator('#switchResults [aria-current]').getAttribute('data-path'), other);
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true);
    await query.fill('参数设置  MHTTPCFG');
    assert.equal(await page.locator('#switchResults button').count(), 1);
    await query.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
    assert.ok(await dialog.isVisible());
    await query.fill('HTTPS_example');
    await query.press('Enter');
    await page.waitForFunction(path => window.DitaApp.state.activePath === path, editedPath);
    assert.equal(await page.evaluate(path => window.DitaApp.state.filesMap.get(path).current, editedPath), pending);
    await page.click('#switchDocument');
    assert.equal(await query.inputValue(), '');
    assert.equal(await page.locator('#switchAll').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await fs.readFile(path.join(repo, editedPath), 'utf8'), expected);
    assert.deepEqual(await fs.readFile(path.join(repo, other)), originals.get(other));
    assert.deepEqual(errors, []);
  });
  if (output) await fs.writeFile(path.join(output, 'acceptance.json'), JSON.stringify({ sourceMap: mapPath, sourceFiles: chineseOriginals.size, topics: [...chineseOriginals.keys()].filter(name => name.endsWith('.dita')).length, edit: { path: editedPath, before: 'SSL相应参数设置', after: 'SSL相关参数设置', diskBefore: hash(original), diskAfter: hash(expected) }, deliveries, realModelExecuted: false, wordWpsExecuted: false }, null, 2) + '\n');
});
