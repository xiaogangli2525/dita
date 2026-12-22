'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');

test('workspace shell preserves editing state across panels and delivery steps', async t => {
  const port = await new Promise(resolve => {
    const socket = net.createServer();
    socket.listen(0, '127.0.0.1', () => { const value = socket.address().port; socket.close(() => resolve(value)); });
  });
  const server = spawn(process.execPath, ['scripts/dev-server.js', '--docs', 'tests/fixtures/writing-demo', '--port', String(port)], {
    cwd: path.join(__dirname, '..'), env: process.env, stdio: ['ignore', 'pipe', 'pipe']
  });
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server.exitCode === null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); }
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Demo server timeout')), 10000);
    server.stdout.once('data', () => { clearTimeout(timer); resolve(); });
    server.once('error', error => { clearTimeout(timer); reject(error); });
  });
  browser = await chromium.launch({ headless: true, ...(process.env.DITA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DITA_CHROMIUM_EXECUTABLE } : {}) });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(8000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + port);
  await page.waitForFunction(() => window.DitaApp?.state.root);

  await t.test('the start page reflects the selected manual and brings file search into view on mobile', async () => {
    assert.ok(await page.locator('#copyDocumentPath').isHidden());
    assert.match(await page.locator('#welcomeTitle').innerText(), /MQTT 应用指南/);
    assert.equal(await page.locator('#welcomePath').innerText(), await page.locator('#mapSelect').inputValue());
    await page.setViewportSize({ width: 390, height: 720 });
    await page.click('#welcomeFind');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'workspaceSearchInput');
    assert.ok(await page.locator('#workspaceSearchInput').isVisible());
    await page.click('[data-view=map]');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1366, height: 768 });
  });
  await t.test('compact shell keeps titles readable and source mode directly reachable', async () => {
    assert.equal(await page.locator('#inspector').isVisible(), false);
    await page.click('[data-menu=dita]');
    await page.getByRole('menuitem', { name: '审阅变更' }).click();
    await page.locator('#reviewPane').waitFor();
    assert.match(await page.locator('#diff').innerText(), /请先从左侧打开/);
    await page.click('#inspectorCloseButton');
    await page.click('#welcomeOpen'); await page.waitForSelector('.map-topic-surface');
    assert.match(await page.locator('#documentTitle').innerText(), /MQTT 应用指南/);
    assert.match(await page.locator('#tree').innerText(), /MQTT 功能概述/);
    assert.ok((await page.locator('#visualEditor').boundingBox()).height >= 560);
    assert.equal(await page.locator('#tabs').isVisible(), false);
    await page.click('#sourceButton'); assert.equal(await page.locator('#editor').isVisible(), true);
    await page.click('#visualButton'); await page.waitForSelector('.map-topic-surface');
  });
  await t.test('the heading keeps the filename visible and offers a keyboard fallback when clipboard access fails', async () => {
    const copy = page.locator('#copyDocumentPath'), field = page.locator('#manualCopyPath');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async value => { window.copiedPath = value; }
      } });
    });
    try {
      await copy.press('Enter');
      assert.equal(await page.evaluate(() => window.copiedPath), 'main.ditamap');
      await page.evaluate(() => window.DitaApp.openFile('topics/mqtt-overview.dita'));
      await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw Error('denied'); }; });
      await copy.click();
      assert.equal(await field.inputValue(), 'topics/mqtt-overview.dita');
      assert.ok(await field.evaluate(el => el === document.activeElement && el.selectionStart === 0 && el.selectionEnd === el.value.length));
      await field.press('Escape');
      assert.ok(await field.isHidden());
      assert.ok(await copy.evaluate(el => el === document.activeElement));
      for (const width of [1024, 390]) {
        await page.setViewportSize({ width, height: 720 });
        const layout = await page.evaluate(() => {
          const dir = document.querySelector('#documentFolder'), file = document.querySelector('#documentFilename');
          const folder = dir.textContent;
          dir.textContent = 'long-folder/'.repeat(20);
          const result = [dir.scrollWidth > dir.clientWidth, file.scrollWidth <= file.clientWidth,
            file.getBoundingClientRect().right <= document.querySelector('#copyDocumentPath').getBoundingClientRect().left];
          dir.textContent = folder;
          return result;
        });
        assert.deepEqual(layout, [true, true, true]);
      }
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.evaluate(() => { navigator.clipboard.writeText = () => new Promise((_, reject) => { window.denyCopy = reject; }); });
      await copy.click();
      await page.evaluate(() => window.DitaApp.openFile('main.ditamap'));
      await page.waitForSelector('.map-topic-surface');
      await page.evaluate(() => window.denyCopy(Error('denied')));
      assert.ok(await field.isHidden());
      assert.equal(await page.locator('#documentLocation').textContent(), 'main.ditamap');
    } finally {
      await page.evaluate(() => { delete navigator.clipboard; delete window.copiedPath; delete window.denyCopy; });
    }
  });
  await t.test('commands respect composition and modal scope, focus mode restores the same workflow and buffer', async () => {
    const dialog = page.locator('#commandPalette'), input = page.locator('#commandSearch');
    const before = await page.evaluate(() => window.DitaApp.state.filesMap.get(window.DitaApp.state.activePath).current);
    await page.click('#footnotesButton');
    await page.keyboard.press('Control+Shift+p'); await dialog.waitFor();
    await input.fill('没有这个命令');
    assert.equal(await page.locator('#commandOptions [role=option]').count(), 0);
    await input.fill('专注');
    await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    assert.ok(await dialog.isVisible());
    await input.press('Enter');
    await page.locator('.layout.writing-focus').waitFor();
    for (const selector of ['#inspector', '#workspaceSidebar', '.panel-rail']) assert.ok(await page.locator(selector).isHidden());
    assert.ok((await page.locator('.content').boundingBox()).width >= 1360);
    await page.keyboard.press('Control+Shift+p');
    await input.fill('Ctrl+'); await input.press('ArrowDown');
    assert.equal(await input.getAttribute('aria-activedescendant'), 'command-1');
    await input.press('Escape');
    assert.equal(await page.locator('#focusButton').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#footnotesPanel').isVisible());
    await page.click('#inspectorCloseButton');
    await page.keyboard.press('Alt+Shift+f');
    await page.click('#focusButton');
    assert.ok(await page.locator('#workspaceSidebar').isVisible());
    await page.setViewportSize({ width: 390, height: 720 });
    await page.click('[data-menu=view]'); await page.getByRole('menuitem', { name: '命令面板' }).click();
    await input.fill('快捷键'); await input.press('Enter');
    await page.locator('#shortcutHelpDialog[open]').waitFor();
    await page.keyboard.press('Control+Shift+p'); assert.ok(await dialog.isHidden());
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1366, height: 768 });
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get(window.DitaApp.state.activePath).current), before);
  });
  await t.test('panels share one state, resize by keyboard and leave buffers intact', async () => {
    const contents = () => page.evaluate(() => [...window.DitaApp.state.filesMap].map(([path, file]) => [path, file.current]));
    const before = await contents();
    await page.click('#footnotesButton'); await page.waitForSelector('.footnote-card');
    assert.equal(await page.locator('#footnotesButton').getAttribute('aria-expanded'), 'true');
    await page.click('#propertiesTab');
    assert.equal(await page.locator('#footnotesPanel').isVisible(), false);
    const width = (await page.locator('#inspector').boundingBox()).width;
    await page.locator('#inspectorResize').focus(); await page.keyboard.press('ArrowLeft');
    assert.equal((await page.locator('#inspector').boundingBox()).width, width + 16);
    await page.locator('#inspectorResize').focus(); await page.keyboard.press('End');
    await page.setViewportSize({ width: 1101, height: 768 });
    await page.waitForFunction(() => document.querySelector('.layout').classList.contains('nav-collapsed'));
    const panel = await page.locator('#inspector').boundingBox();
    const pane = await page.locator('#visualPane').boundingBox();
    const action = await page.locator('#newFootnoteButton').boundingBox();
    assert.ok(pane.x + pane.width <= panel.x + 1, 'the panel must not cover the editor after resizing');
    assert.ok(action.x + action.width <= pane.x + pane.width, 'resizing must keep writing actions reachable');
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.click('#inspectorCloseButton');
    assert.equal(await page.locator('#inspectorToggleButton').getAttribute('aria-expanded'), 'false');
    await page.click('#reviewButton');
    assert.equal(await page.locator('#reviewPane').isVisible(), true);
    assert.equal(await page.locator('#visualEditor').getAttribute('contenteditable'), 'false');
    await page.click('#inspectorCloseButton');
    assert.equal(await page.evaluate(() => window.DitaApp.state.mode), 'visual');
    assert.equal(await page.locator('#inspector').isVisible(), false);
    assert.deepEqual(await contents(), before);
  });
  await t.test('current document save status excludes unrelated dirty buffers', async () => {
    await page.evaluate(async () => {
      const a = window.DitaApp;
      await a.openFile('topics/mqtt-overview.dita');
      const other = a.state.filesMap.get('topics/mqtt-publish.dita');
      a.setFileContent(other, other.current + '<!--pending-->');
    });
    assert.equal(await page.locator('#documentSaveState').getAttribute('data-state'), 'saved');
    await page.evaluate(() => window.DitaApp.openFile('main.ditamap'));
    await page.waitForSelector('.map-topic-surface');
    assert.equal(await page.locator('#documentSaveState').getAttribute('data-state'), 'dirty');
    await page.evaluate(() => { const a = window.DitaApp, file = a.state.filesMap.get('topics/mqtt-publish.dita'); a.setFileContent(file, file.disk); });
  });
  await t.test('delivery preflight enables export and changing configuration invalidates it', async () => {
    await page.click('#exportMenuButton'); await page.locator('#exportModel:not(:disabled)').waitFor();
    assert.equal(await page.locator('[data-delivery-step="export"]').isDisabled(), true);
    await page.click('#modelExportForm [value=check]');
    await page.waitForFunction(() => document.getElementById('deliveryCheckStatus').textContent.includes('检查通过'));
    assert.equal(await page.locator('#deliveryReady').isVisible(), true);
    await page.click('[data-delivery-step="configure"]'); await page.fill('#exportVersion', 'V2');
    assert.equal(await page.locator('[data-delivery-step="export"]').isDisabled(), true);
    assert.doesNotMatch(await page.locator('#deliveryCheckStatus').textContent(), /检查通过/);
    await page.click('#modelExportForm [value=check]');
    await page.waitForFunction(() => document.getElementById('deliveryCheckStatus').textContent.includes('检查通过'));
    await page.evaluate(() => {
      const a = window.DitaApp, file = a.state.filesMap.get('topics/mqtt-publish.dita');
      a.setFileContent(file, file.current + '<!--new revision-->');
    });
    await page.click('#modelExportForm [value=preview]');
    assert.match(await page.locator('#modelExportError').innerText(), /内容已变化/);
    assert.equal(await page.locator('#deliveryReady').isVisible(), false);
    await page.click('#modelExportCancel');
    await page.evaluate(() => { const a = window.DitaApp, file = a.state.filesMap.get('topics/mqtt-publish.dita'); a.setFileContent(file, file.disk); });
  });
  await t.test('Escape inside a dialog preserves the underlying notes panel', async () => {
    await page.click('#footnotesButton'); await page.waitForSelector('.footnote-card');
    await page.click('#exportMenuButton'); await page.locator('#exportModel:not(:disabled)').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#modelExportDialog').isVisible(), false);
    assert.equal(await page.locator('#footnotesPanel').isVisible(), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#inspector').isVisible(), false);
  });
  await t.test('narrow viewport keeps navigation and panels reachable without horizontal overflow', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok((await page.locator('.app-header').boundingBox()).height <= 110, 'narrow header should fit two compact rows');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const pane = await page.locator('#visualPane').boundingBox();
    const insert = await page.locator('#newFootnoteButton').boundingBox();
    assert.ok(insert.x + insert.width <= pane.x + pane.width, 'writing actions must not be clipped by the pane');
    await page.click('#sidebarToggleButton');
    assert.equal(await page.locator('#repositorySelect').isVisible(), true);
    await page.click('#tree button[data-path="topics/mqtt-overview.dita"]');
    assert.equal(await page.locator('#workspaceSidebar').isVisible(), false);
    await page.click('#footnotesButton');
    assert.ok((await page.locator('#inspector').boundingBox()).width <= 340);
    await page.click('#inspectorCloseButton');
    assert.equal(await page.locator('#footnotesButton').getAttribute('aria-expanded'), 'false');
  });
  await t.test('inspector width persists, respects the document area and resets independently', async () => {
    const nav = await browser.newPage({ viewport: { width: 1540, height: 840 } });
    try {
      nav.on('pageerror', error => errors.push(error.message));
      await nav.goto('http://127.0.0.1:' + port);
      await nav.waitForFunction(() => window.DitaApp?.state.root);
      await nav.click('#footnotesButton');
      const handle = nav.locator('#inspectorResize');
      const width = async () => (await nav.locator('#inspector').boundingBox()).width;
      const initial = await width();
      await nav.click('#propertiesTab');
      assert.ok(await width() < initial);
      await handle.press('Home');
      assert.equal(await width(), 280);
      await nav.click('#footnotesTab');
      assert.equal(await width(), initial);
      await nav.locator('#sidebarResize').press('End');
      await handle.press('End');
      assert.equal(await width(), 480);
      await nav.setViewportSize({ width: 1300, height: 840 });
      await nav.waitForFunction(() => Number(document.getElementById('inspectorResize').getAttribute('aria-valuemax')) < 480);
      assert.ok((await nav.locator('.content').boundingBox()).width >= 520);
      assert.equal(await width(), Number(await handle.getAttribute('aria-valuenow')));
      await nav.setViewportSize({ width: 1540, height: 840 });
      await nav.reload(); await nav.waitForFunction(() => window.DitaApp?.state.root);
      await nav.click('#footnotesButton');
      assert.equal(await width(), 480);
      const box = await handle.boundingBox();
      await nav.mouse.move(box.x + box.width / 2, box.y + 60);
      await nav.mouse.down(); await nav.mouse.move(box.x + box.width / 2 + 32, box.y + 60); await nav.mouse.up();
      assert.equal(await width(), 448);
      await nav.click('#propertiesTab');
      assert.equal(await width(), 280);
      await nav.click('#footnotesTab');
      assert.equal(await width(), 448);
      await handle.dblclick();
      assert.equal(await width(), initial);
      assert.equal(await nav.locator('#sidebarResize').getAttribute('aria-valuenow'), '400');
    } finally { await nav.close(); }
  });
  await t.test('compact directory and title wrapping persist independently without narrowing the document', async () => {
    const nav = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    try {
      await nav.goto('http://127.0.0.1:' + port);
      const item = nav.locator('#tree .map-node').first();
      await item.waitFor();
      const normal = await item.boundingBox(), width = (await nav.locator('.content').boundingBox()).width;
      await nav.check('#mapCompact');
      assert.ok((await item.boundingBox()).height < normal.height);
      await nav.check('#mapWrap');
      await nav.reload(); await item.waitFor();
      assert.ok(await nav.isChecked('#mapWrap'));
      assert.ok(await nav.isChecked('#mapCompact'));
      assert.equal((await nav.locator('.content').boundingBox()).width, width);
      await nav.locator('#sidebarResize').press('Home');
      assert.ok(await nav.locator('.map-tree-display').evaluate(el =>
        el.getBoundingClientRect().left > el.nextElementSibling.querySelector('summary').getBoundingClientRect().left + 100));
      await nav.uncheck('#mapCompact');
      assert.ok(await nav.isChecked('#mapWrap'));
    } finally { await nav.close(); }
  });
  await t.test('navigation width supports dragging and keyboard adjustment, persists and adapts to the viewport', async () => {
    const nav = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    try {
      nav.on('pageerror', error => errors.push(error.message));
      await nav.goto('http://127.0.0.1:' + port); await nav.waitForFunction(() => window.DitaApp?.state.root);
      const handle = nav.locator('#sidebarResize'), width = async () => (await nav.locator('#workspaceSidebar').boundingBox()).width;
      const initial = await width(); assert.ok(initial >= 280, 'default navigation should have room for document titles');
      await handle.focus(); await nav.keyboard.press('ArrowRight'); assert.equal(await width(), initial + 16);
      const box = await handle.boundingBox(); await nav.mouse.move(box.x + box.width / 2, box.y + 70); await nav.mouse.down(); await nav.mouse.move(box.x + box.width / 2 + 32, box.y + 70); await nav.mouse.up();
      const preferred = await width(); assert.equal(preferred, initial + 48);
      assert.equal(await nav.locator('body').evaluate(node => node.classList.contains('resizing-navigation')), false);
      await nav.reload(); await nav.waitForFunction(() => window.DitaApp?.state.root); assert.equal(await width(), preferred);
      await nav.setViewportSize({ width: 760, height: 768 }); await nav.waitForFunction(() => Number(document.getElementById('sidebarResize').getAttribute('aria-valuenow')) <= Math.floor(innerWidth * .42)); assert.ok(await width() <= Math.floor(760 * .42));
      assert.ok((await nav.locator('.content').boundingBox()).width >= 380);
      await nav.setViewportSize({ width: 1366, height: 768 }); await nav.waitForFunction(value => Number(document.getElementById('sidebarResize').getAttribute('aria-valuenow')) === value, preferred); assert.equal(await width(), preferred, 'restore the preferred width after a temporary small viewport');
      await handle.focus(); await nav.keyboard.press('Home'); assert.equal(await width(), Number(await handle.getAttribute('aria-valuemin')));
      await nav.keyboard.press('End'); assert.equal(await width(), Number(await handle.getAttribute('aria-valuemax')));
      await handle.dblclick(); assert.equal(await width(), initial);
      await nav.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage is disabled'); } }); });
      await nav.reload(); await nav.waitForFunction(() => window.DitaApp?.state.root);
      await handle.focus(); await nav.keyboard.press('ArrowRight'); assert.equal(await width(), initial + 16, 'resizing should work when preference storage is unavailable');
    } finally { await nav.close(); }
  });
  await t.test('long nested document titles truncate visually but retain full title and filter matches', async () => {
    await page.setViewportSize({ width: 1366, height: 768 });
    const original = await page.evaluate(() => window.DitaApp.state.maps.find(map => map.path === window.DitaApp.state.selectedMap).children);
    try {
      await page.evaluate(() => {
        const a = window.DitaApp, title = '通信模组 MQTT 建立安全连接与多型号固件兼容性说明 '.repeat(4);
        let node = { type: 'file', title, path: 'topics/long-title-compatibility.dita', sourcePath: 'test.leaf' };
        for (let i = 0; i < 6; i++) node = { type: 'container', title: '功能分组 ' + i, sourcePath: 'test.' + i, children: [node] };
        a.session.upsertMap({ ...a.state.maps.find(map => map.path === a.state.selectedMap), children: [node] }); a.maps.updateTree();
      });
      const label = page.locator('#tree .map-node-label').last();
      await label.waitFor({ state: 'visible' });
      assert.ok((await label.boundingBox()).height < 30, 'long titles should fit a single line');
      const title = await label.textContent();
      assert.equal(await label.locator('..').getAttribute('title'), title + '\ntopics/long-title-compatibility.dita');
      assert.equal(await page.locator('#tree').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      await page.check('#mapWrap');
      assert.ok((await label.boundingBox()).height > 50);
      assert.equal(await page.locator('#tree').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      await page.uncheck('#mapWrap');
      const disclosure = page.locator('#tree .map-disclosure').first();
      const state = () => page.evaluate(() => {
        const { activePath, selectedMapSourcePath } = window.DitaApp.state;
        return { activePath, selectedMapSourcePath };
      });
      const before = await state();
      await disclosure.click();
      assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
      assert.equal(await label.isVisible(), false);
      assert.deepEqual(await state(), before);
      await page.fill('#search', 'no_such_manual_ui_audit'); assert.match(await page.locator('#tree [role=status]').innerText(), /没有匹配/);
      await page.fill('#search', '兼容性'); assert.equal(await label.isVisible(), true);
      assert.equal(await label.locator('mark').textContent(), '兼容性');
      assert.ok((await label.boundingBox()).height > 50);
      await page.fill('#search', '');
      assert.equal(await label.isVisible(), false, 'filtering must preserve the original fold');
      await disclosure.press('ArrowRight');
      assert.equal(await label.isVisible(), true);
      await disclosure.press('ArrowRight');
      const activePath = () => page.evaluate(() => document.activeElement.dataset.sourcePath);
      assert.equal(await activePath(), 'test.4');
      await page.keyboard.press('ArrowUp');
      assert.equal(await activePath(), 'test.5');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowLeft');
      assert.equal(await label.isVisible(), false);
      await page.keyboard.press('ArrowLeft');
      assert.equal(await activePath(), 'test.5');
      assert.deepEqual(await state(), before);
      assert.equal(await page.locator('#mapSelect').getAttribute('title'), await page.locator('#mapSelect option:checked').innerText());
    } finally {
      await page.uncheck('#mapWrap');
      await page.evaluate(children => { const a = window.DitaApp; a.session.upsertMap({ ...a.state.maps.find(map => map.path === a.state.selectedMap), children }); a.maps.updateTree(''); }, original);
      await page.fill('#search', '');
    }
  });
  await t.test('short windows keep tree, file search and workspace controls reachable', async () => {
    await page.setViewportSize({ width: 1100, height: 520 });
    await page.click('.map-structure-tools summary');
    await page.locator('#tree button').last().scrollIntoViewIfNeeded();
    const tree = await page.locator('#tree button').last().boundingBox(), view = await page.locator('#mapView').boundingBox();
    assert.ok(tree.y + tree.height <= view.y + view.height + 1, 'scroll the navigation rather than clipping its last row');
    const settings = await page.locator('.workspace-settings').boundingBox(), aside = await page.locator('#workspaceSidebar').boundingBox();
    assert.ok(settings.y >= aside.y && settings.y + settings.height <= aside.y + aside.height + 1);
    assert.ok((await page.locator('#repositorySelect').boundingBox()).width >= 180, 'workspace names use a full row');
    await page.getByRole('tab', { name: '文件查找', exact: true }).click();
    await page.fill('#contentSearchInput', 'MQTT'); await page.click('#contentSearchButton');
    await page.waitForFunction(() => /个结果/.test(document.getElementById('contentSearchMeta').textContent));
    assert.ok(await page.locator('.content-search-result').count() > 0);
    assert.equal(await page.locator('#searchView').evaluate(node => node.scrollHeight > node.clientHeight), true);
    await page.locator('#contentSearchMeta').scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole('tab', { name: '文档', exact: true }).click(); await page.click('.map-structure-tools summary');
  });
  await t.test('mobile navigation has an explicit close control, backdrop and contained keyboard focus', async () => {
    await page.setViewportSize({ width: 390, height: 600 });
    await page.click('#sidebarToggleButton');
    assert.equal(await page.locator('#sidebarCloseButton').isVisible(), true);
    assert.equal(await page.locator('#sidebarResize').isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'sidebarCloseButton');
    await page.locator('#newDocumentButton').focus(); await page.keyboard.press('Shift+Tab'); assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');
    await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.id), 'newDocumentButton');
    await page.click('#sidebarCloseButton'); assert.equal(await page.evaluate(() => document.activeElement.id), 'sidebarToggleButton');
    assert.equal(await page.locator('#workspaceSidebar').isVisible(), false);
    await page.click('#sidebarToggleButton'); const box = await page.locator('#workspaceSidebar').boundingBox();
    await page.mouse.click(box.x + box.width + 10, box.y + 70); assert.equal(await page.locator('#workspaceSidebar').isVisible(), false);
    await page.click('#sidebarToggleButton'); await page.keyboard.press('Escape'); assert.equal(await page.locator('#sidebarToggleButton').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('#sidebarBackdrop').isVisible(), false);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.locator('#workspaceSidebar').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#workspaceSidebar').isVisible(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  });
  await t.test('settings and footnotes share one header without covering save or writing controls on laptops', async () => {
    for (const width of [1000, 1280, 1366]) {
      await page.setViewportSize({ width, height: 720 });
      await page.waitForFunction(() => !document.querySelector('.layout').classList.contains('nav-collapsed'));
      const picker = await page.locator('#mapSelect').boundingBox();
      const open = await page.locator('.map-open-author').boundingBox();
      assert.ok(Math.abs(picker.y - open.y) < 6 && picker.x + picker.width <= open.x);
      await page.click('#inspectorToggleButton');
      for (const tab of ['propertiesTab', 'footnotesTab']) {
        await page.click('#' + tab);
        const panel = await page.locator('#inspector').boundingBox();
        const body = await page.locator('.content').boundingBox();
        assert.ok(body.x + body.width <= panel.x + 1 && body.width >= 520);
        assert.equal(await page.locator('#workspaceSidebar').isVisible(), width > 1280);
        assert.ok(await page.locator('#inspectorTitle').isHidden());
        assert.ok(await page.locator('.inspector-header').evaluate(el => el.scrollWidth <= el.clientWidth));
        await page.locator('#saveButton').click({ trial: true });
      }
      if (width <= 1280) {
        await page.click('#sidebarToggleButton');
        await page.click('#sidebarCloseButton');
        assert.ok(await page.locator('#footnotesPanel').isVisible());
      }
      await page.click('#inspectorCloseButton');
      assert.ok(await page.locator('#workspaceSidebar').isVisible());
    }
  });
  await t.test('laptop workflow restores navigation and switches placement without losing edits', async () => {
    await page.setViewportSize({width:1280,height:768});
    await page.evaluate(async()=>{const A=window.DitaApp; await A.openFile('topics/mqtt-overview.dita'); A.setMode('visual');});
    assert.equal(await page.locator('#workspaceTools').evaluate(node=>node.open),false);
    await page.evaluate(()=>{const A=window.DitaApp,f=A.state.filesMap.get(A.state.activePath);A.setFileContent(f, f.current.replace('<title>','<title product="M100">').replace('</title>',' 修改</title>'));});
    assert.match(await page.locator('#workspaceDirty').textContent(),/待保存/);
    const initial=await page.locator('#visualPane').boundingBox();
    await page.click('#reviewButton');
    const body=await page.locator('#visualPane').boundingBox(), side=await page.locator('#inspector').boundingBox();
    assert.equal(await page.locator('#workspaceSidebar').isVisible(),false);
    assert.ok(body.x+body.width<=side.x+1 && body.height>=initial.height-20);
    assert.match(await page.locator('.diff-conditions').first().textContent(),/product=M100/);
    await page.click('#reviewFind');
    await page.fill('#reviewQuery', 'm100');
    assert.match(await page.locator('#reviewPosition').textContent(), /匹配 [1-9]/);
    assert.ok(await page.locator('#reviewPane .review-toolbar').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.click('#reviewFindClose');
    const context=page.locator('.diff-context').first();
    await context.waitFor(); assert.equal(await context.evaluate(node=>node.open),false);
    await context.locator('summary').click(); assert.ok(await context.locator('pre').isVisible());
    await page.click('#sidebarToggleButton'); assert.ok(await page.locator('#workspaceSidebar').isVisible());
    await page.click('#sidebarCloseButton'); assert.ok(await page.locator('#reviewPane').isVisible());
    await page.click('#panelPlacement');
    const bottom=await page.locator('#inspector').boundingBox(), short=await page.locator('#visualPane').boundingBox();
    assert.ok(short.y+short.height<=bottom.y+1);
    assert.ok(await page.locator('#reviewNext').isVisible());
    assert.ok((await page.locator('#diff').boundingBox()).height > 90);
    await page.click('#reviewMore');
    assert.ok(await page.locator('#reviewScope').isVisible());
    await page.click('#reviewMore');
    await page.click('#panelPlacement'); await page.click('#inspectorCloseButton');
    assert.ok(await page.locator('#workspaceSidebar').isVisible());
    await page.click('#sidebarToggleButton'); assert.equal(await page.locator('#workspaceSidebar').isVisible(),false);
    await page.click('#sidebarToggleButton'); assert.ok(await page.locator('#workspaceSidebar').isVisible());
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  });
  await t.test('closing a manual ignores preloaded chapters and preserves unsaved and explicitly opened tabs', async () => {
    const nav = await browser.newPage();
    nav.setDefaultTimeout(6000);
    const open = async () => { await nav.click('#welcomeOpen'); await nav.waitForSelector('.map-topic-surface'); };
    const close = async () => {
      await nav.click('[data-menu=file]');
      await nav.getByRole('menuitem', { name: '关闭当前文档' }).click();
    };
    const tabs = () => nav.locator('#tabs [role=tab]').evaluateAll(items => items.map(item => item.dataset.path));
    const active = () => nav.evaluate(() => window.DitaApp.state.activePath);
    const edited = 'topics/mqtt-overview.dita', previous = 'topics/mqtt-connect.dita';
    try {
      await nav.goto(page.url()); await open();
      await nav.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      await close(); await nav.waitForSelector('#welcomeOpen');
      assert.deepEqual(await tabs(), []);
      await nav.reload(); await nav.waitForSelector('#welcomeOpen');
      assert.ok(await nav.locator('#resumeDocument').isHidden());
      await nav.evaluate(path => window.DitaApp.openFile(path), previous);
      await nav.evaluate(() => window.DitaApp.openFile('main.ditamap'));
      const field = nav.locator(`section[data-map-topic-path="${edited}"] .map-topic-surface p`).first();
      await field.click(); await nav.keyboard.press('End'); await nav.keyboard.insertText('保留本次修改');
      await nav.waitForSelector('button.map-node.has-changes');
      let prompt = '';
      nav.once('dialog', dialog => { prompt = dialog.message(); return dialog.dismiss(); });
      await close();
      assert.match(prompt, /1 个章节尚未保存/);
      assert.equal(await active(), 'main.ditamap');
      nav.once('dialog', dialog => dialog.accept());
      await close();
      assert.deepEqual((await tabs()).sort(), [edited, previous].sort());
      assert.equal(await active(), edited);
      assert.match(await nav.locator('#visualEditor').innerText(), /保留本次修改/);
      await nav.click('#saveButton');
      await nav.waitForFunction(path => !window.DitaApp.state.filesMap.get(path).dirty, edited);
      await close(); assert.equal(await active(), previous);
    } finally { await nav.close(); }
  });

  await t.test('resume follows the visible chapter, remembers positions without text and respects explicit close', async () => {
    const nav = await browser.newPage({viewport:{width:1366,height:670}});
    nav.setDefaultTimeout(6000);
    nav.on('pageerror', error => errors.push(error.message));
    try {
      await nav.goto(page.url()); await nav.click('#welcomeOpen');
      const topic = nav.locator('section.map-topic[data-map-topic-path="topics/mqtt-connect.dita"]');
      await topic.locator('.map-topic-surface').waitFor();
      const current = nav.locator('button.map-node[aria-current="location"][data-path="topics/mqtt-connect.dita"]');
      await topic.locator('td').first().click();
      await current.waitFor();
      await topic.evaluate(node => node.scrollIntoView({block:'start'}));
      await current.waitFor();
      const top = await topic.evaluate(node => node.getBoundingClientRect().top);
      assert.equal(await nav.evaluate(() => window.DitaApp.state.selectedMapSourcePath), '');
      await nav.reload(); await nav.waitForSelector('#resumeDocument');
      assert.equal(await nav.evaluate(() => window.DitaApp.state.activePath), '');
      await nav.click('#resumeDocument'); await current.waitFor();
      assert.ok(Math.abs(await topic.evaluate(node => node.getBoundingClientRect().top) - top) < 4);
      await nav.click('#appearanceButton'); await nav.check('#resumeOnLaunch'); await nav.click('#appearanceClose');
      await current.click(); await nav.click('#sourceButton');
      await nav.locator('#editor').evaluate(el => { el.focus(); el.setSelectionRange(30,50); });
      await nav.reload(); await nav.waitForSelector('#editor');
      assert.deepEqual(await nav.locator('#editor').evaluate(el => [el.selectionStart, el.selectionEnd]), [30,50]);
      await nav.locator('#editor').press('End'); await nav.keyboard.insertText('private draft');
      await nav.waitForSelector('.map-node.has-changes[data-path="topics/mqtt-connect.dita"]');
      await nav.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      const saved = await nav.evaluate(() => Object.entries(localStorage).find(([name]) => name.startsWith('dita-lite:position:'))[1]);
      assert.doesNotMatch(saved, /private draft|MQTTOPEN|"start"/);
      await nav.keyboard.press('Control+z');
      await nav.waitForSelector('.map-node.has-changes', {state:'detached'});
      await nav.click('[data-menu=file]'); await nav.getByRole('menuitem', {name:'关闭当前文档'}).click();
      await nav.waitForSelector('#welcomeOpen'); await nav.reload(); await nav.waitForSelector('#welcomeOpen');
      assert.equal(await nav.locator('#resumeDocument').isHidden(), true);
      await nav.evaluate(() => {
        const {root,currentBranch} = window.DitaApp.state;
        localStorage.setItem('dita-lite:position:' + JSON.stringify([root,currentBranch]), JSON.stringify({path:'removed.dita',mode:'visual',top:0,left:0}));
      });
      await nav.reload(); await nav.waitForSelector('#welcomeOpen');
      assert.equal(await nav.locator('#resumeDocument').isHidden(), true);
    } finally { await nav.close(); }
  });

  await t.test('follow selection is optional, respects filters and never takes over a closed or busy panel', async () => {
    const nav = await browser.newPage({viewport:{width:1440,height:820}});
    nav.setDefaultTimeout(7000);
    nav.on('pageerror', error => errors.push(error.message));
    try {
      await nav.goto(page.url()); await nav.click('#welcomeOpen');
      const topic = nav.locator('section.map-topic[data-map-topic-path="topics/mqtt-connect.dita"]');
      const marker = topic.locator('.fn-ref').first(), cell = topic.locator('td').first();
      const toggle = nav.locator('#inspectorFollow'), selected = nav.locator('.footnote-card[aria-current="location"]');
      await cell.click(); await nav.click('#inspectorToggleButton');
      assert.equal(await toggle.getAttribute('aria-pressed'),'false');
      await toggle.click(); await marker.click(); await selected.waitFor();
      assert.match(await selected.innerText(), /最多支持 2 个 MQTT/);
      assert.ok(await nav.locator('#footnotePeek').isHidden());
      assert.ok(await nav.evaluate(()=> !document.getElementById('inspector').contains(document.activeElement)));
      await nav.fill('#footnoteSearch','错误码');
      await nav.waitForSelector('#footnoteFollowHint');
      await cell.click(); await nav.waitForSelector('.table-expand');
      assert.equal(await nav.locator('#inspectorElement').innerText(),'单元格');
      await marker.click(); await nav.waitForSelector('#footnoteFollowHint');
      assert.equal(await nav.inputValue('#footnoteSearch'),'错误码');
      await nav.click('#footnoteFilterClear'); await selected.waitFor();
      await topic.locator('.fn-ref').last().click();
      await selected.filter({hasText:'错误码'}).waitFor();
      assert.ok(await selected.evaluate(node => {
        const list = node.parentElement.getBoundingClientRect(), box = node.getBoundingClientRect();
        return box.bottom > list.top && box.top < list.bottom;
      }));
      await nav.click('#focusButton'); await cell.click(); await nav.keyboard.press('Escape');
      assert.ok(await nav.locator('#footnotesPanel').isVisible());
      await nav.click('#inspectorCloseButton'); await cell.click();
      assert.ok(await nav.locator('#inspector').isHidden());
      await nav.click('#reviewButton'); await nav.waitForSelector('#reviewPane');
      await cell.click(); assert.ok(await nav.locator('#reviewPane').isVisible());
      assert.ok(await toggle.isHidden());
      await nav.click('#inspectorCloseButton');
      await nav.click('#aiButton'); await nav.click('#aiPin'); await nav.waitForSelector('#aiDock');
      await cell.click(); assert.ok(await nav.locator('#aiDock').isVisible());
      assert.ok(await toggle.isHidden());
      assert.equal(await nav.evaluate(()=>[...window.DitaApp.state.filesMap.values()].some(f=>f.dirty)),false);
      await nav.reload(); await nav.click('#welcomeOpen'); await cell.click(); await nav.click('#inspectorToggleButton');
      assert.equal(await toggle.getAttribute('aria-pressed'),'true');
      await nav.locator('#inspectorResize').focus(); await nav.keyboard.press('Home');
      assert.ok(await nav.locator('.inspector-header').evaluate(el=>el.scrollWidth<=el.clientWidth));
      assert.ok(await nav.locator('#inspectorElement').evaluate(el=>el.scrollWidth<=el.clientWidth));
      await toggle.click(); await marker.click();
      await nav.waitForSelector('#footnotePeek:not([hidden])');
      assert.equal(await nav.locator('#propertiesTab').getAttribute('aria-selected'),'true');
    } finally { await nav.close(); }
  });

  assert.deepEqual(errors, []);
});
