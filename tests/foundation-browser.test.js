'use strict';
const { openWorkspaceTools } = require('./browser-ui');
const ui = require('./browser-ui');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { execFileSync, spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright-core');
test('foundation browser workflows', async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-foundation-')), repo = path.join(temporary, 'docs');
  await fs.cp(path.join(__dirname, 'fixtures/manual'), repo, { recursive: true });
  const other = '<topic id="other"><title>Other</title><body><p>OTHER</p></body></topic>';
  await fs.writeFile(path.join(repo, 'other.dita'), other);
  const originalConnect = await fs.readFile(path.join(repo, 'topics/connect.dita'), 'utf8');
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  git('init'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'add', '.'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture');
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const port = await new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  const server = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, DOCS_ROOT: repo, REPOSITORIES_ROOT: temporary, DITA_SAVE_JOURNAL_DIR: path.join(temporary, 'save-journal'), PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser;
  t.after(async () => { await browser?.close(); if (server.exitCode == null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); } await fs.rm(temporary, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('Server timeout')), 10000); server.stdout.once('data', () => { clearTimeout(timer); resolve(); }); server.once('error', reject); });
  browser = await chromium.launch({ headless: true, ...(process.env.DITA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DITA_CHROMIUM_EXECUTABLE } : {}), args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } }); page.setDefaultTimeout(7000);
  const errors = []; page.on('pageerror', error => errors.push(error.message)); const promptAnswers = []; page.on('dialog', dialog => dialog.accept(promptAnswers.length ? promptAnswers.shift() : undefined));
  const base = 'http://127.0.0.1:' + port;
  const ready = async () => { await page.waitForFunction(() => window.DitaApp?.state.root && window.DitaApp.project.expectedContent !== undefined); };
  await page.goto(base); await ready();
  const open = async file => { await page.click('[data-view="search"]'); await page.fill('#workspaceSearchInput', file); await page.locator('.workspace-result').filter({ hasText: file }).click(); await page.waitForFunction(file => window.DitaApp.state.activePath === file, file); };
  const source = async content => { if (!await page.locator('#sourceButton').isVisible()) await page.click('.editing-tools summary'); await page.click('#sourceButton'); if (await page.locator('.editing-tools[open]').count()) await page.click('.editing-tools summary'); if (content !== undefined) await page.fill('#editor', content); };
  const current = () => page.evaluate(() => { const A = window.DitaApp; return A.state.filesMap.get(A.state.activePath).current; });
  const delivery = async () => { await page.click('#exportMenuButton'); await page.locator('#exportModel:not(:disabled)').waitFor(); };
  let failed = false;
  async function scenario(name, action) {
    await t.test(name, { skip: failed }, async () => {
      try { await action(); }
      catch (error) { failed = true; console.error('Workflow failure:', name, error.message); console.error(await page.locator('body').innerText()); throw error; }
      finally { await page.locator('dialog[open]').evaluateAll(dialogs => dialogs.forEach(dialog => dialog.close())); if (await page.locator('#htmlPreviewPane.active').count()) await page.click('#closeHtmlPreviewButton'); }
    });
  }
  await scenario('published note scope, inherited conditions and dependency save confirmation agree', async () => {
    await open('main.ditamap'); await ui.openNotes(page); await page.selectOption('#footnoteModel', 'M100');
    await page.waitForFunction(() => document.querySelectorAll('.footnote-card').length === 4);
    assert.doesNotMatch(await page.locator('#footnoteList').innerText(), /INHERITED_B|ANCESTOR_EXCLUDED|C_ONLY/);
    await page.locator('.footnote-card').filter({ hasText: 'A_CONREF' }).getByRole('button', { name: '编辑引用源' }).click(); await page.locator('#footnoteEditDialog').waitFor();
    assert.match(await page.locator('#footnoteSourceHint').innerText(), /公共引用源/);
    await page.fill('#footnoteContent', 'A_EDITED'); await page.click('#footnoteEditForm button[type=submit]');
    assert.match(await current(), /A_EDITED/); assert.doesNotMatch(await fs.readFile(path.join(repo, 'shared/notes.dita'), 'utf8'), /A_EDITED/);
    await open('other.dita'); await source(other.replace('OTHER', 'OTHER_DIRTY'));
    await open('main.ditamap');
    const mapName = path.join(repo, 'main.ditamap'), noteName = path.join(repo, 'shared/notes.dita');
    const originalMap = await current(), originalNote = await fs.readFile(noteName, 'utf8');
    const editedMap = originalMap + '<!--BATCH-->';
    await source(editedMap);
    const openScope = async () => { await page.click('#saveButton'); await page.locator('#saveScopeDialog').waitFor(); };
    await openScope();
    assert.match(await page.locator('#saveScopeList').innerText(), /main\.ditamap/);
    assert.match(await page.locator('#saveScopeList').innerText(), /shared\/notes.dita/); assert.doesNotMatch(await page.locator('#saveScopeList').innerText(), /other.dita/);
    const externalNote = originalNote + '<!--EXTERNAL-->';
    await fs.writeFile(noteName, externalNote);
    await page.click('#saveScopeConfirm');
    await page.waitForFunction(() => /shared\/notes\.dita.*已在磁盘上变化/.test(document.getElementById('status').textContent));
    assert.equal(await page.locator('#saveScopeDialog').isVisible(), true);
    assert.match(await page.locator('#saveScopeError').innerText(), /main\.ditamap：未写入/);
    assert.match(await page.locator('#saveScopeError').innerText(), /shared\/notes\.dita.*已在磁盘上变化/);
    assert.equal(await fs.readFile(mapName, 'utf8'), originalMap);
    assert.equal(await fs.readFile(noteName, 'utf8'), externalNote);
    assert.equal(await page.evaluate(() => ['main.ditamap', 'shared/notes.dita'].every(name => window.DitaApp.state.filesMap.get(name).dirty)), true);
    await fs.writeFile(noteName, originalNote);
    await page.route('**/api/file/batch', async route => {
      const response = await route.fetch();
      await page.evaluate(() => {
        const app = window.DitaApp, map = app.state.filesMap.get('main.ditamap');
        app.setFileContent(map, map.current + '<!--LATER-->');
      });
      await route.fulfill({ response });
    }, { times: 1 });
    await page.click('#saveScopeConfirm'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('shared/notes.dita').dirty);
    assert.match(await fs.readFile(noteName, 'utf8'), /A_EDITED/);
    assert.equal(await fs.readFile(mapName, 'utf8'), editedMap);
    assert.equal(await current(), editedMap + '<!--LATER-->');
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('main.ditamap').dirty), true);
    await source(editedMap);
    assert.equal(await fs.readFile(path.join(repo, 'other.dita'), 'utf8'), other);
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('other.dita').dirty), true);
    await open('other.dita'); await source(other);
  });
  await scenario('project registry validates edits and confirmed common applicability is explicit', async () => {
    await openWorkspaceTools(page); await page.click('#projectButton'); await page.fill('#projectModels', 'M100\nM200\nM300'); await page.click('#projectForm button[type=submit]');
    await page.waitForFunction(() => !document.getElementById('projectDialog').open);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(repo, '.dita-project.json'), 'utf8')).models, ['M100', 'M200', 'M300']);
    await open('topics/connect.dita'); await ui.openNotes(page); await page.selectOption('#footnoteModel', '');
    await page.locator('.footnote-card').filter({ hasText: 'UNMARKED' }).getByRole('button', { name: '编辑注脚' }).click();
    await page.check('#footnoteCommon'); await page.click('#footnoteEditForm button[type=submit]');
    assert.match(await current(), /otherprops="applicability\(common\)"/);
    await page.waitForFunction(() => document.getElementById('footnoteUnassigned').textContent === '0');
    await page.locator('.footnote-card').filter({ hasText: 'A_EDITED' }).getByRole('button', { name: '编辑引用源' }).click(); await page.locator('#footnoteEditDialog').waitFor();
    const before = await current(); assert.equal(await page.locator('#footnoteProducts').isVisible(), false);
    assert.deepEqual(await page.locator('#footnoteModels input').evaluateAll(inputs => inputs.map(input => input.value)), ['M100', 'M200', 'M300']);
    assert.equal(await current(), before); await page.click('#footnoteCancel');
  });
  let working;
  await scenario('repository full-text search includes unsaved buffers and locates across inline XML', async () => {
    await open('topics/connect.dita'); working = (await current()).replace('</body>', '<p>临时搜索词 TCP <b>connection</b> &amp; MQTT</p></body>'); await source(working);
    await page.click('[data-view="search"]'); await page.selectOption('#contentSearchScope', 'repository'); await page.fill('#contentSearchInput', 'TCP connection'); await page.click('#contentSearchButton');
    const result = page.locator('.content-search-result').filter({ hasText: 'topics/connect.dita' }); await result.waitFor(); await result.click();
    assert.equal(await page.evaluate(() => getSelection().toString()), 'TCP connection');
    assert.equal(await page.evaluate(() => window.DitaApp.state.mode), 'visual');
    assert.doesNotMatch(await fs.readFile(path.join(repo, 'topics/connect.dita'), 'utf8'), /临时搜索词/);
  });
  await scenario('refresh recovery is undoable and refuses an externally changed disk base', async () => {
    await page.evaluate(() => window.DitaApp.drafts.flush()); await page.reload(); await ready(); await open('topics/connect.dita');
    assert.doesNotMatch(await current(), /临时搜索词/);
    const draftKey = await page.evaluate(() => window.DitaDraftStore.createDraftStore(localStorage).list({ root: window.DitaApp.state.root, branch: window.DitaApp.state.currentBranch }).find(draft => draft.path === 'topics/connect.dita').id);
    const backup = await page.evaluate(key => localStorage.getItem(key), draftKey);
    assert.ok(backup);
    await open('other.dita'); await page.locator('.tab[data-path="topics/connect.dita"] .close').click();
    assert.equal(await page.evaluate(key => localStorage.getItem(key), draftKey), backup, 'closing the clean disk version preserves the previous unsaved draft');
    await open('topics/connect.dita');
    const saved = page.waitForResponse(response => response.url().endsWith('/api/file') && response.request().method() === 'PUT');
    await page.click('#saveButton'); await saved;
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('已保存 1 个文档'));
    await page.evaluate(() => window.DitaApp.drafts.flush());
    assert.equal(await page.evaluate(key => localStorage.getItem(key), draftKey), backup, 'saving an unchanged disk version does not discard an older recovery draft');
    await openWorkspaceTools(page); await page.click('#draftsButton'); await page.locator('#draftList article').filter({ hasText: 'topics/connect.dita' }).getByRole('button', { name: '恢复到编辑区' }).click();
    await page.waitForFunction(() => window.DitaApp.state.filesMap.get('topics/connect.dita').current.includes('临时搜索词'));
    assert.equal(await current(), working);
    await page.evaluate(() => window.DitaApp.drafts.flush());
    await source(); await page.focus('#editor'); await page.keyboard.press('Control+z'); assert.equal(await current(), originalConnect);
    await page.evaluate(() => window.DitaApp.drafts.flush());
    assert.equal(await page.evaluate(key => localStorage.getItem(key), draftKey), backup, 'undo preserves the older session snapshot');
    assert.equal(await page.evaluate(() => window.DitaDraftStore.createDraftStore(localStorage).list({ root: window.DitaApp.state.root, branch: window.DitaApp.state.currentBranch }).filter(draft => draft.path === 'topics/connect.dita').length), 1, 'undo clears only the restoring page backup');
    await page.keyboard.press('Control+y'); assert.equal(await current(), working); await page.evaluate(() => window.DitaApp.drafts.flush());
    const external = originalConnect.replace('正文始终保留', 'EXTERNAL_BODY'); await fs.writeFile(path.join(repo, 'topics/connect.dita'), external);
    // Recovery must re-read disk even while the original file remains cached in this tab.
    await openWorkspaceTools(page); await page.click('#draftsButton'); await page.locator('#draftList article').filter({ hasText: 'topics/connect.dita' }).first().getByRole('button', { name: '恢复到编辑区' }).click();
    await page.waitForFunction(() => document.getElementById('draftError').textContent.includes('磁盘或编辑内容已变化'));
    assert.match(await page.locator('#draftError').innerText(), /磁盘或编辑内容已变化/); assert.equal(await current(), working); await page.click('#draftClose');
    await page.reload(); await ready(); await open('topics/connect.dita'); await openWorkspaceTools(page); await page.click('#draftsButton');
    const row = page.locator('#draftList article').filter({ hasText: 'topics/connect.dita' }).first(); await row.getByRole('button', { name: '恢复到编辑区' }).click();
    await page.waitForFunction(() => document.getElementById('draftError').textContent.includes('磁盘或编辑内容已变化'));
    assert.match(await page.locator('#draftError').innerText(), /磁盘或编辑内容已变化/); assert.equal(await current(), external);
    const downloadPromise = page.waitForEvent('download'); await row.getByRole('button', { name: '下载草稿' }).click();
    const download = await downloadPromise; assert.match(await fs.readFile(await download.path(), 'utf8'), /临时搜索词/);
    assert.equal(await fs.readFile(path.join(repo, 'topics/connect.dita'), 'utf8'), external);
  });
  await scenario('only a confirmed dirty close discards the current backup, including pending writes', async () => {
    await open('other.dita'); await source(other.replace('OTHER', 'CLOSE_BACKUP'));
    await page.waitForFunction(() => {
      const a = window.DitaApp;
      return window.DitaDraftStore.createDraftStore(localStorage).list({ root: a.state.root, branch: a.state.currentBranch }).some(draft => draft.path === 'other.dita' && draft.current.includes('CLOSE_BACKUP'));
    });
    const key = await page.evaluate(() => window.DitaDraftStore.createDraftStore(localStorage).list({ root: window.DitaApp.state.root, branch: window.DitaApp.state.currentBranch }).find(draft => draft.path === 'other.dita').id);
    await source(other.replace('OTHER', 'CLOSE_PENDING'));
    // The suite accepts the native unsaved-change confirmation.
    await page.locator('.tab[data-path="other.dita"] .close').click();
    await page.evaluate(() => window.DitaApp.drafts.flush());
    assert.equal(await page.evaluate(key => localStorage.getItem(key), key), null);
    assert.equal(await fs.readFile(path.join(repo, 'other.dita'), 'utf8'), other);
  });
  async function picker(kind) {
    if (!await page.locator('#insertElementSelect').isVisible()) await page.click('.editing-tools summary'); await page.selectOption('#insertElementSelect', kind === 'image' ? 'image' : 'xref'); await page.click('#insertElementButton');
    await page.waitForFunction(() => document.getElementById('resourceTarget').options.length > 0);
  }
  await scenario('image and Topic-link pickers insert correct relative paths and upload without overwriting', async () => {
    await open('topics/publish.dita'); await source(); const before = await current();
    await picker('image');
    await page.fill('#resourceFilter', 'not-in-this-list');
    assert.equal(await page.locator('#resourceTarget option').count(), 0);
    assert.equal(await page.isVisible('#resourcePreview'), false);
    await page.click('#resourceApply');
    assert.equal(await current(), before);
    assert.match(await page.innerText('#resourceError'), /请先选择图片/);
    await page.fill('#resourceFilter', 'network');
    await page.fill('#resourceLabel', '网络图'); await page.click('#resourceForm button[type=submit]');
    assert.match(await current(), /href="\.\.\/assets\/network.svg" alt="网络图"/);
    await source(); await page.focus('#editor'); await page.keyboard.press('Control+z'); assert.equal(await current(), before);
    await picker('image');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    await page.setInputFiles('#resourceUpload', { name: 'upload.png', mimeType: 'image/png', buffer: png });
    await page.waitForFunction(() => document.getElementById('resourceMessage').textContent.includes('图片已添加'));
    await page.fill('#resourceLabel', '上传示例'); await page.click('#resourceForm button[type=submit]');
    assert.deepEqual(await fs.readFile(path.join(repo, 'assets/upload.png')), png);
    assert.match(await current(), /href="\.\.\/assets\/upload.png"/);
    await picker('link'); const options = await page.locator('#resourceTarget option').allTextContents();
    await page.fill('#resourceFilter', 'not-in-this-list');
    assert.equal(await page.inputValue('#resourceHref'), '');
    await page.fill('#resourceFilter', '');
    await page.selectOption('#resourceTarget', String(options.findIndex(text => text.includes('topics/connect.dita'))));
    await page.fill('#resourceLabel', '连接命令'); await page.click('#resourceForm button[type=submit]'); assert.match(await current(), /href="connect.dita#connect">连接命令/);
  });
  await scenario('a late upload cannot modify the next resource dialog', async () => {
    await source();
    const before = await current();
    await picker('image');
    let release, started;
    const wait = new Promise(resolve => { release = resolve; });
    const sending = new Promise(resolve => { started = resolve; });
    const intercept = async route => {
      if (route.request().method() !== 'POST') return route.continue();
      started(); await wait;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({error:'旧请求失败'}) });
    };
    await page.route('**/api/assets', intercept);
    try {
      await page.setInputFiles('#resourceUpload', { name: 'late.png', mimeType: 'image/png',
        buffer: await fs.readFile(path.join(repo, 'assets/upload.png')) });
      await sending;
      assert.equal(await page.isDisabled('#resourceApply'), true);
      await page.click('#resourceClose');
      await picker('link');
      const address = await page.inputValue('#resourceHref');
      const done = page.waitForResponse(r => r.url().endsWith('/api/assets') && r.request().method() === 'POST');
      release(); await (await done).finished();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.innerText('#resourceError'), '');
      assert.equal(await page.inputValue('#resourceHref'), address);
      assert.equal(await page.isEnabled('#resourceApply'), true);
      await page.click('#resourceClose');
      assert.equal(await current(), before);
    } finally { release(); await page.unroute('**/api/assets', intercept); }
  });
  await scenario('document creation, GBK save-as and UTF-8 XML downloads retain text and declared encodings', async () => {
    await ui.newDocument(page); await page.selectOption('#newDocumentTemplate', 'topic'); await page.fill('#newDocumentPath', 'new-topic.dita'); await page.fill('#newDocumentTitle', '新建基础文档'); await page.click('#newDocumentSubmit');
    await page.waitForFunction(() => window.DitaApp.state.activePath === 'new-topic.dita');
    const content = '<?xml version="1.0" encoding="GBK"?><topic id="new"><title>中文文档</title><body><p>编码下载</p></body></topic>';
    await source(content); await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('new-topic.dita').dirty);
    assert.equal(require('iconv-lite').decode(await fs.readFile(path.join(repo, 'new-topic.dita')), 'gbk'), content);
    await page.click('button[data-menu=file]'); const downloadPromise = page.waitForEvent('download'); await page.locator('#menuPopup').getByRole('menuitem', { name: '下载', exact: true }).click();
    const xml = await fs.readFile(await (await downloadPromise).path(), 'utf8'); assert.match(xml, /encoding="UTF-8"/); assert.match(xml, /编码下载/); assert.equal(await current(), content);
    promptAnswers.push('copy-topic.dita'); await page.click('button[data-menu=file]'); await page.locator('#menuPopup').getByRole('menuitem', { name: '另存为', exact: true }).click();
    await page.waitForFunction(() => window.DitaApp.state.activePath === 'copy-topic.dita');
    assert.equal(require('iconv-lite').decode(await fs.readFile(path.join(repo, 'copy-topic.dita')), 'gbk'), content);
  });
  await scenario('cancelling an in-flight delivery never starts a download', async () => {
    await open('main.ditamap'); await delivery(); await page.selectOption('#exportModel', 'M100'); await page.selectOption('#exportFormat', 'html');
    let release, intercepted, downloaded = false;
    const held = new Promise(resolve => { release = resolve; }), seen = new Promise(resolve => { intercepted = resolve; });
    const listener = () => { downloaded = true; }; page.on('download', listener);
    await page.route('**/api/asset?**', async route => { intercepted(); await held; await route.continue().catch(() => {}); });
    try {
      await page.click('#modelExportForm button[value=download]'); await seen;
      assert.equal(await page.locator('#exportModel').isDisabled(), true); await page.click('#modelExportCancel'); release();
      await page.waitForFunction(() => !document.getElementById('loadingOverlay').classList.contains('active'));
      assert.equal(downloaded, false); assert.equal(await page.locator('#htmlPreviewPane.active').count(), 0);
    } finally { release(); await page.unroute('**/api/asset?**'); page.off('download', listener); }
  });
  await scenario('unified delivery checks, preview and download records bind the actual output to its source snapshot', async () => {
    await open('main.ditamap'); await delivery(); await page.selectOption('#exportModel', 'M100'); await page.selectOption('#exportFormat', 'html'); await page.fill('#exportVersion', 'V2.1');
    await page.click('#modelExportForm button[value=check]'); await page.waitForFunction(() => document.getElementById('deliveryCheckStatus').textContent.includes('检查通过'));
    await page.click('#modelExportForm button[value=preview]'); const frame = page.frameLocator('#htmlPreviewFrame'); await frame.locator('.export-footnotes').waitFor();
    assert.match(await frame.locator('body').innerText(), /文档版本：V2.1/); assert.equal(await frame.locator('img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)), true); await page.click('#closeHtmlPreviewButton');
    await delivery(); await page.selectOption('#exportModel', 'M100'); await page.selectOption('#exportFormat', 'md');
    const downloadPromise = page.waitForEvent('download'); await page.click('#modelExportForm button[value=download]'); const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), 'main-M100-V2-1.md'); const output = await fs.readFile(await download.path(), 'utf8');
    await page.waitForFunction(() => window.DitaApp.lastDeliveryRecord?.state === 'download-initiated');
    const record = await page.evaluate(() => window.DitaApp.lastDeliveryRecord);
    assert.equal(record.version, 'V2.1'); assert.equal(record.source.commit, commit); assert.equal(record.source.dirty, true);
    assert.ok(record.unsavedPaths.includes('topics/publish.dita')); assert.equal(record.outputSha256, createHash('sha256').update(output).digest('hex'));
    assert.ok(record.documents.some(file => file.path === 'shared/notes.dita' && /^[a-f0-9]{64}$/.test(file.sha256)));
    await openWorkspaceTools(page); await page.click('#releasesButton'); const row = page.locator('#releaseList article').first(); assert.match(await row.innerText(), /main-M100-V2-1.md/);
    const recordDownload = page.waitForEvent('download'); await row.getByRole('button', { name: '下载记录 JSON' }).click();
    assert.equal(JSON.parse(await fs.readFile(await (await recordDownload).path(), 'utf8')).outputSha256, record.outputSha256);
  });
  await scenario('unavailable provenance and damaged recovery storage show explicit problems without deleting data', async () => {
    const denied = route => route.fulfill({status:503,contentType:'application/json',body:'{"error":"unavailable"}'});
    await page.route('**/api/provenance',denied);await open('main.ditamap');await delivery();
    assert.match(await page.locator('#deliveryChecks').innerText(),/来源信息读取失败/);await page.click('#modelExportCancel');await page.unroute('**/api/provenance',denied);
    const stored=await page.evaluate(()=>{const key='dita.releases.v1:'+JSON.stringify(window.DitaApp.state.root);const previous=localStorage.getItem(key);localStorage.setItem(key,'{broken');localStorage.setItem('dita.draft.v1:corrupt','{broken');return{key,previous};});
    await openWorkspaceTools(page); await page.click('#releasesButton');assert.match(await page.locator('#releaseList').innerText(),/读取失败/);assert.doesNotMatch(await page.locator('#releaseList').innerText(),/没有.*记录/);await page.click('#releaseClose');
    await openWorkspaceTools(page); await page.click('#draftsButton');assert.match(await page.locator('#draftError').innerText(),/草稿无法读取/);await page.click('#draftClose');
    await page.evaluate(key=>localStorage.setItem(key,JSON.stringify([{schema:1,manualPath:'legacy.ditamap'}])),stored.key);await openWorkspaceTools(page); await page.click('#releasesButton');assert.match(await page.locator('#releaseList').innerText(),/字段不完整/);await page.click('#releaseClose');await page.evaluate(key=>localStorage.setItem(key,'{broken'),stored.key);
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),stored.key),'{broken');
    await page.evaluate(({key,previous})=>{previous===null?localStorage.removeItem(key):localStorage.setItem(key,previous);localStorage.removeItem('dita.draft.v1:corrupt');},stored);
  });
  await scenario('publication problems are visible and navigate back to their source', async () => {
    await open('topics/connect.dita'); const previous = await current(); await source(previous.replace('</body>', '<p><xref href="missing.dita#t">Missing</xref></p></body>'));
    await open('main.ditamap'); await delivery(); await page.click('#modelExportForm button[value=check]');
    await page.waitForFunction(() => document.getElementById('modelExportError').textContent.includes('链接目标'));
    await page.locator('#deliveryChecks button').filter({ hasText: 'topics/connect.dita' }).click(); await page.waitForFunction(() => window.DitaApp.state.activePath === 'topics/connect.dita');
    assert.equal(await page.locator('#modelExportDialog').isVisible(), false); assert.match(await current(), /missing.dita/); await source(previous);
    await page.setViewportSize({ width: 390, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  });
  await scenario('reference checks show several problems and select the exact CRLF source tag', async () => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    const file = 'topics/connect.dita';
    const previous = await page.evaluate(file => window.DitaApp.state.filesMap.get(file).current, file);
    const missing = '<ph conref="../shared/notes.dita#notes/absent"/>', invalid = '<ph conref="../../escape.dita#x/absent"/>';
    const changed = previous.replace('</body>', '\n<p>' + missing + '</p>\n<p>' + invalid + '</p>\n</body>').replace(/\r?\n/g, '\r\n');
    const set = content => page.evaluate(({ file, content }) => {
      const app = window.DitaApp; app.setFileContent(app.state.filesMap.get(file), content);
    }, { file, content });
    await set(changed);
    await open('main.ditamap'); await delivery();
    // The configuration preview already has diagnostics, before rendering an export.
    await page.click('[data-delivery-step=check]');
    const missingRow = page.locator('#deliveryChecks li').filter({ hasText: '内容引用目标不存在' });
    const invalidRow = page.locator('#deliveryChecks li').filter({ hasText: '引用超出工作区' });
    await missingRow.waitFor(); await invalidRow.waitFor();
    const line = changed.slice(0, changed.indexOf(invalid)).split('\r\n').length;
    await invalidRow.getByRole('button', { name: '定位原文 · ' + file + ' · 第 ' + line + ' 行', exact: true }).click();
    const selection = () => page.locator('#editor').evaluate(node => node.value.slice(node.selectionStart, node.selectionEnd));
    await page.waitForFunction(tag => {
      const editor = document.getElementById('editor');
      return editor === document.activeElement && editor.value.slice(editor.selectionStart, editor.selectionEnd) === tag;
    }, invalid);
    assert.equal(await selection(), invalid);
    await open('main.ditamap'); await delivery(); await page.click('[data-delivery-step=check]');
    await missingRow.waitFor();
    await set(changed + '<!--content changed while the report was open-->');
    await missingRow.getByRole('button').click();
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('原文已变化'));
    assert.notEqual(await selection(), missing);
    await set(previous);
  });
  await scenario('the workbench commits selected saved DITA and updates the review base without staging other changes', async () => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    await open('other.dita');
    const next = other.replace('OTHER', 'SAVED_FOR_GIT');
    await source(next);
    await page.click('#saveButton');
    await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('other.dita').dirty);
    const depth = await page.evaluate(() => window.DitaApp.state.filesMap.get('other.dita').history.undo.length);
    await fs.writeFile(path.join(repo, 'local-note.txt'), 'leave staged');
    git('add', 'local-note.txt');
    await openWorkspaceTools(page); await page.click('#gitCommitButton');
    await page.locator('#gitCommitList input[value="other.dita"]').check();
    await page.fill('#gitCommitMessage', 'Update one checked document');
    await page.click('#gitCommitSubmit');
    await page.waitForFunction(() => document.getElementById('gitCommitStatus').textContent.includes('提交 '), null, { timeout: 20000 });
    const gitRead = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    assert.equal(gitRead('show', 'HEAD:other.dita'), next);
    assert.equal(gitRead('diff', '--name-only', 'HEAD^', 'HEAD'), 'other.dita');
    assert.equal(gitRead('diff', '--cached', '--name-only'), 'local-note.txt');
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('other.dita').history.undo.length), depth);
  });
  await scenario('the workbench labels and commits new and deleted DITA without taking other changes', async () => {
    const added = '<topic id="fresh"><title>Fresh</title><body><p>New topic</p></body></topic>';
    await fs.writeFile(path.join(repo, 'fresh.dita'), added);
    await fs.writeFile(path.join(repo, 'unselected.dita'), added);
    await fs.rm(path.join(repo, 'other.dita'));
    await openWorkspaceTools(page); await page.click('#gitCommitButton');
    const add = page.getByLabel('新增 · fresh.dita'), remove = page.getByLabel('删除 · other.dita');
    await add.check(); await remove.check();
    assert.equal(await page.getByLabel('新增 · unselected.dita').isChecked(), false);
    await page.fill('#gitCommitMessage', 'Add fresh and remove other');
    await page.click('#gitCommitSubmit');
    await page.waitForFunction(() => document.getElementById('gitCommitStatus').textContent.includes('提交 '), null, { timeout: 20000 });
    const gitRead = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    assert.equal(gitRead('diff', '--name-status', 'HEAD^', 'HEAD'), 'A\tfresh.dita\nD\tother.dita');
    assert.equal(gitRead('show', 'HEAD:fresh.dita'), added);
    assert.equal(gitRead('diff', '--cached', '--name-only'), 'local-note.txt');
    assert.deepEqual(await page.evaluate(() => {
      const state = window.DitaApp.state, files = state.files.map(file => file.path);
      return { open: state.filesMap.has('other.dita'), removed: !files.includes('other.dita'), added: files.includes('fresh.dita') };
    }), { open: false, removed: true, added: true });
  });
  assert.deepEqual(errors, []);
});
