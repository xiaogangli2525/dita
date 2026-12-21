'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os'), http = require('node:http'), net = require('node:net');
const { spawn } = require('node:child_process'), { chromium } = require('playwright-core');

const highlightedQuote = page => page.evaluate(() => Array.from(CSS.highlights.get('dita-evidence') || [], range => range.toString()));

test('AI authoring runs through the local provider, review and shared document history', async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-ai-ui-'));
  const original = '<?xml version="1.0"?><topic id="http"><title>HTTP 请求</title><body><p id="request">发送请求，然后检查返回值。</p><p>ML307R: 支持范围 1~120 秒。</p><p>MN318: 保持其他型号说明。</p></body></topic>';
  const second = '<topic id="b"><title>SSL 配置</title><body><p>配置证书后发送请求。</p></body></topic>';
  await fs.writeFile(path.join(temporary, 'a.dita'), original); await fs.writeFile(path.join(temporary, 'b.dita'), second);
  await fs.writeFile(path.join(temporary, 'main.ditamap'), '<map><title>HTTP 手册</title><topicref href="a.dita"/><topicref href="b.dita"/></map>');
  const realHttpsPath = path.join(__dirname, '../examples/http_httpsusermanual/topics/r_https_example.dita');
  const realHttps = await fs.readFile(realHttpsPath, 'utf8');
  await fs.writeFile(path.join(temporary, 'real-https.dita'), realHttps);
  const received = [], timers = new Set();
  let recoveredScan = false;
  const provider = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks)), input = JSON.parse(body.messages[1].content); received.push(input);
    if (input.task === 'scan') {
      if (input.evidence.some(item => item.text.startsWith('拆批测试'))) {
        const large = input.evidence.length >= 8, failed = input.evidence.some(item => item.text.includes('拆批测试 9'));
        const content = large ? '{"findings":[' : failed && !recoveredScan ? '模型未使用 JSON' : '{"findings":[]}';
        res.end(JSON.stringify({ choices: [{ finish_reason: large ? 'length' : 'stop', message: { content } }] }));
        return;
      }
      const first = input.evidence.find(item => item.text.includes('超时单位为秒'));
      const second = input.evidence.find(item => item.text.includes('示例使用毫秒'));
      const wording = input.evidence.find(item => item.text.includes('发送请求'));
      const independent = input.evidence.find(item => item.path === 'b.dita' && item.text.includes('配置证书后发送请求'));
      const findings = [];
      if (input.phase === 'cross' && first && second) findings.push({ category: 'technical', summary: '超时单位写法不一致', suggestion: '以研发核实的单位为准',
        evidence: [{ id: first.id, quote: '超时单位为秒' }, { id: second.id, quote: '示例使用毫秒' }] });
      if (input.phase === 'section' && wording) findings.push({ category: 'wording', summary: '统一请求表述', suggestion: '将发送请求统一为发起请求',
        evidence: [{ id: wording.id, quote: '发送请求' }] }, { category: 'wording', summary: '虚构建议', suggestion: '无效', evidence: [{ id: wording.id, quote: '原文不存在' }] });
      if (input.phase === 'section' && independent) findings.push({ category: 'wording', summary: '核对证书步骤表述', suggestion: '统一证书步骤写法',
        evidence: [{ id: independent.id, quote: '配置证书后发送请求' }] });
      if (input.phase === 'section' && second) findings.push({ category: 'missing', summary: '补充示例前置条件', suggestion: '确认执行条件',
        evidence: [{ id: second.id, quote: '示例使用毫秒' }] });
      res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ findings }) } }] }));
      return;
    }
    if (input.instruction === '重试润色' && received.filter(item => item.instruction === input.instruction).length === 1) {
      res.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{"edits":[' } }] }));
      return;
    }
    const first = input.document.parts.find(part => part.text.includes(input.instruction.includes('HTTP验收') ? 'SSL相应参数设置' : '发送')) || input.document.parts[0];
    const previous = input.conversation?.previousResult?.edits?.[0]?.after || first.text;
    const result = input.instruction.includes('HTTP验收') ? { summary: '统一 SSL 提示用词', questions: [], edits: [{ id: first.id, before: first.text, after: first.text.replace('SSL相应参数设置', 'SSL相关参数设置') }] } :
      input.instruction.includes('方案') ? {summary:'方案：保留技术含义，将发送请求改为发起请求，其他内容不变。',questions:[],edits:[]} : input.instruction.includes('待确认') ? { summary: '缺少正确参数', questions: ['请提供已经核实的值。'], edits: [] } :
      input.instruction.includes('以参数表为准') ? { summary: '按核实口径修订示例', questions: [], edits: [{ id: first.id, before: first.text, after: first.text.replace('毫秒', '秒') }] } :
      input.instruction.includes('60 秒') ? { summary: '已根据补充信息修改', questions: [], edits: [{ id: first.id, before: first.text, after: '发起请求（超时 60 秒）' }] } :
      input.instruction.includes('简短') ? { summary: '继续精简，保留先前润色', questions: [], edits: [{ id: first.id, before: first.text, after: previous.replace('然后', '') }] } :
      input.instruction.includes('先润色') ? { summary: '已润色可确定的部分', questions: ['尚未提供超时值。'], edits: [{ id: first.id, before: first.text, after: first.text.replace('发送', '发起') }] } :
      { summary: input.instruction.includes('恶意') ? '<img src=x onerror=alert(1)>' : '使描述更清晰', questions: [], edits: [{ id: input.instruction.includes('非法') ? 'outside' : first.id, before: first.text, after: first.text.replace('发送', '发起') }] };
    if (input.instruction === '替换型号尾字母') result.edits = [{ id: first.id, before: first.text, after: 'G' }];
    if (['混合提案', '批量核对'].includes(input.instruction)) {
      const part = input.document.parts.find(item => item.text.includes('120'));
      result.edits.push({ id: part.id, before: part.text, after: part.text.replace('120','60') });
    }
    if (input.instruction === '批量核对') {
      const part = input.document.parts.find(item => item.text.includes('MN318'));
      result.edits.push({ id: part.id, before: part.text, after: part.text.replace('MN318', 'MN319') });
    }
    const send = () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: input.instruction.includes('HTTP验收') ? '\x60\x60\x60json\n' + JSON.stringify(result) + '\n\x60\x60\x60' : JSON.stringify(result) } }] })); };
    if (input.instruction.includes('慢速')) { const timer = setTimeout(() => { timers.delete(timer); send(); }, 1200); timers.add(timer); } else send();
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const port = await new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  const server = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), DOCS_ROOT: temporary, REPOSITORIES_ROOT: temporary, DITA_AI_CONFIG_FILE: path.join(temporary, 'private-ai.json'), DITA_DEMO_MODE: '0', DITA_AI_BASE_URL: 'http://127.0.0.1:' + provider.address().port + '/v1', DITA_AI_MODEL: 'test-model', DITA_AI_API_KEY: 'browser-test-secret' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser;
  t.after(async () => { for (const timer of timers) clearTimeout(timer); await browser?.close(); if (server.exitCode == null) { server.kill(); await new Promise(resolve => server.once('exit', resolve)); } provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve)); await fs.rm(temporary, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('server timeout')), 10000); server.stdout.once('data', () => { clearTimeout(timer); resolve(); }); server.once('error', reject); });
  browser = await chromium.launch({ headless: true, ...(process.env.DITA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DITA_CHROMIUM_EXECUTABLE } : {}) });
  const errors = [], base = 'http://127.0.0.1:' + port;
  async function fresh(st) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); st.after(() => page.close()); page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message)); await page.goto(base); await page.waitForFunction(() => window.DitaApp?.state.root);
    await page.evaluate(() => window.DitaApp.openFile('a.dita')); return page;
  }
  async function select(page, text = '发送请求') {
    await page.evaluate(() => window.DitaApp.setMode('editor'));
    await page.locator('#editor').evaluate((node, text) => { node.focus(); const i = node.value.indexOf(text); node.setSelectionRange(i, i + text.length); }, text);
    await page.click('#aiButton'); await page.waitForFunction(() => document.getElementById('aiProvider').textContent.includes('test-model'));
    assert.equal(await page.locator('#aiScope').inputValue(), 'selection');
  }
  async function reloadTask(page, target = 'a.dita') {
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root);
    await page.evaluate(target => window.DitaApp.openFile(target), target);
    if (/\.ditamap$/.test(target)) await page.locator('.map-topic-surface').first().waitFor();
    await page.click('#aiButton'); await page.waitForFunction(() => document.getElementById('aiProvider').textContent.includes('test-model'));
  }
  async function proposeManual(page) {
    await page.evaluate(() => window.DitaApp.openFile('main.ditamap')); await page.locator('.map-topic-surface').first().waitFor();
    await page.click('#aiButton'); await page.fill('#aiReply', '将发送请求改为发起请求'); await page.click('#aiSend');
    await page.waitForFunction(() => document.querySelector('.ai-candidate,.ai-change'));
    const candidate = page.locator('.ai-candidate').filter({ hasText: 'a.dita' });
    if (await candidate.count()) await candidate.first().click();
    await page.locator('#aiApply:enabled').waitFor();
  }
  await t.test('choosing a chapter only sends the submitted turn and preserves a later draft', async st => {
    const page = await fresh(st);
    await page.evaluate(() => window.DitaApp.openFile('main.ditamap'));
    await page.locator('.map-topic-surface').first().waitFor();
    await page.click('#aiButton');
    await page.fill('#aiReply', '润色发送请求');
    const before = received.length;
    await page.click('#aiSend');
    const candidate = page.locator('.ai-candidate').filter({ hasText: 'b.dita' }).first();
    await candidate.waitFor();
    assert.equal(received.length, before);
    await page.fill('#aiReply', '下一轮草稿，不发送');
    await candidate.click();
    await page.waitForSelector('.ai-change', { state: 'attached' });
    assert.equal(received.length, before + 1);
    assert.equal(received.at(-1).instruction, '润色发送请求');
    assert.ok(received.at(-1).document.parts.some(part => part.text === '配置证书后发送请求。'));
    assert.equal(await page.inputValue('#aiReply'), '下一轮草稿，不发送');
  });
  await t.test('manual chat keeps chapters beyond the first eight reachable without contacting the model', async st => {
    const files = Array.from({ length: 10 }, (_, i) => 'candidate-' + i + '.dita');
    const map = 'candidates.ditamap';
    st.after(() => Promise.all([...files, map].map(name => fs.rm(path.join(temporary, name), { force: true }))));
    for (const file of files) {
      await fs.writeFile(path.join(temporary, file), '<topic><title>' + file + '</title><body><p>发送请求。</p></body></topic>');
    }
    await fs.writeFile(path.join(temporary, map), '<map><title>手册</title>' + files.map(file => '<topicref href="' + file + '"/>').join('') + '</map>');
    const page = await fresh(st);
    await page.evaluate(map => window.DitaApp.openFile(map), map);
    await page.locator('.map-topic-surface').first().waitFor();
    const before = received.length;
    await page.click('#aiButton');
    await page.fill('#aiReply', '润色发送请求');
    await page.click('#aiSend');
    const more = page.getByRole('button', { name: /显示更多章节/ });
    await more.waitFor();
    assert.equal(await page.locator('.ai-candidate').count(), 8);
    await more.click();
    assert.equal(await page.locator('.ai-candidate').count(), 10);
    assert.equal(received.length, before);
    await page.locator('.ai-candidate').filter({ hasText: files[9] }).click();
    await page.waitForSelector('.ai-change', { state: 'attached' });
    assert.match(await page.locator('#aiContextLabel').innerText(), /candidate-9/);
    assert.equal(received.length, before + 1);
  });
  await t.test('choosing a passage after editing the draft waits for explicit submission', async st => {
    const page = await fresh(st);
    await page.click('#aiButton');
    await page.fill('#aiReply', '润色');
    await page.locator('#aiTask > summary').click();
    await page.fill('#aiSearch', '发送请求');
    await page.click('#aiLocate');
    const candidate = page.locator('.ai-candidate').first();
    await candidate.waitFor();
    const before = received.length;
    await page.fill('#aiReply', '草稿仍在编辑');
    await candidate.click();
    assert.equal(await page.locator('#aiDialog').getAttribute('aria-busy'), 'false');
    assert.equal(await page.locator('.ai-candidate').count(), 0);
    assert.equal(await page.inputValue('#aiReply'), '草稿仍在编辑');
    assert.equal(received.length, before);
    await page.click('#aiSend');
    await page.waitForSelector('.ai-change', { state: 'attached' });
    assert.equal(received.at(-1).instruction, '草稿仍在编辑');
  });
  await t.test('selection proposal preserves XML, applies without saving, and uses undo/redo', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend');
    await page.waitForSelector('.ai-change', {state:'attached'}); assert.equal(await page.locator('.ai-after pre').textContent(), '发起请求');
    assert.equal(await page.locator('#aiApply').isDisabled(), false);
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
    await page.click('#aiApply'); await page.waitForFunction(() => document.getElementById('aiReplyStatus').textContent.includes('已应用'));
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original.replace('发送请求', '发起请求'));
    assert.equal(await fs.readFile(path.join(temporary, 'a.dita'), 'utf8'), original);
    await page.click('#aiClose'); await page.click('#reviewButton');
    assert.equal(await page.locator('#visualEditor [data-review-text="old"]').textContent(), '送');
    assert.equal(await page.locator('#visualEditor [data-review-text="new"]').textContent(), '起');
    assert.match(await page.locator('#visualEditor p[data-review-change]').innerText(), /发送起请求/);
    await page.click('#sourceButton'); await page.locator('#editor').focus(); await page.keyboard.press('Control+z'); assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
    await page.keyboard.press('Control+y'); assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original.replace('发送请求', '发起请求'));
    assert.equal(received.at(-1).document.parts[0].text, '发送请求'); assert.doesNotMatch(JSON.stringify(received.at(-1)), /MN318/);
  });
  await t.test('real HTTP note edits retain commands and surrounding source through review and explicit save', async st => {
    const page = await fresh(st);
    await page.evaluate(() => window.DitaApp.openFile('real-https.dita'));
    await page.evaluate(() => window.DitaApp.setMode('editor'));
    await page.locator('#editor').evaluate(node => {
      const start = node.value.indexOf('<note id="note_u4x_2gq_qsb"'), end = node.value.indexOf('</note>', start) + '</note>'.length;
      node.focus(); node.setSelectionRange(start, end);
    });
    await page.click('#aiButton');
    await page.fill('#aiReply', 'HTTP验收：仅将SSL相应参数设置改为SSL相关参数设置，保留全部命令及其他内容'); await page.click('#aiSend');
    await page.locator('#aiApply:enabled').waitFor(); await page.click('#aiApply');
    const expected = realHttps.replace('SSL相应参数设置', 'SSL相关参数设置');
    await page.waitForFunction(expected => window.DitaApp.state.filesMap.get('real-https.dita').current === expected, expected);
    assert.equal(await fs.readFile(path.join(temporary, 'real-https.dita'), 'utf8'), realHttps);
    await page.click('#aiClose'); await page.click('#reviewButton');
    assert.equal(await page.locator('#visualEditor [data-review-text="old"]').textContent(), '应');
    assert.equal(await page.locator('#visualEditor [data-review-text="new"]').textContent(), '关');
    await page.locator('#diff').getByRole('button', { name: '接受此块', exact: true }).click();
    assert.equal(await page.locator('#visualEditor [data-review-text]').count(), 0);
    await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('real-https.dita').dirty);
    assert.equal(await fs.readFile(path.join(temporary, 'real-https.dita'), 'utf8'), expected);
    assert.equal(await fs.readFile(realHttpsPath, 'utf8'), realHttps, 'the supplied manual itself stays unchanged');
  });
  await t.test('reload restores dialogue, pending proposal and unsent input without sending or applying', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.locator('#aiApply:enabled').waitFor();
    await page.fill('#aiReply', '继续保留这条未发送的要求'); const requests = received.length;
    await reloadTask(page);
    assert.equal(await page.locator('.ai-turn').count(), 2);
    assert.equal(await page.locator('#aiReply').inputValue(), '继续保留这条未发送的要求');
    assert.equal(await page.locator('#aiApply').isEnabled(), true); assert.match(await page.locator('#aiRecoveryStatus').innerText(), /已恢复/);
    assert.equal(received.length, requests); assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /browser-test-secret/);
    const previous = await page.locator('#aiChanges .ai-change').first().elementHandle();
    await page.fill('#aiReply', '继续简短'); await page.click('#aiSend'); await page.locator('#aiApply:enabled').waitFor();
    await previous.evaluate(row => {
      if (row.isConnected) throw Error('Expected the previous review to be detached');
      const input = row.querySelector('input');
      input.disabled = false;
      input.checked = false;
      input.dispatchEvent(new Event('change'));
      const jump = row.querySelector('button');
      jump.disabled = false;
      jump.click();
    });
    assert.equal(await page.locator('#aiApply').isEnabled(), true);
    assert.equal(await page.locator('#aiDialog.ai-peek').count(), 0);
    await previous.dispose();
    assert.deepEqual(received.at(-1).conversation.instructions, ['润色']);
    assert.ok(received.at(-1).conversation.previousResult.edits.some(edit => edit.after.includes('发起')));
  });
  await t.test('an unsent task draft survives reload before its first model call', async st => {
    const page = await fresh(st); const requests = received.length;
    await page.click('#aiButton'); await page.fill('#aiReply', '只核对 HTTP 表述，暂不修改');
    await reloadTask(page);
    assert.equal(await page.locator('#aiReply').inputValue(), '只核对 HTTP 表述，暂不修改');
    assert.equal(await page.locator('.ai-turn').count(), 0); assert.equal(received.length, requests); assert.equal(await page.locator('#aiApply').isDisabled(), true);
  });
  await t.test('applied and explicitly saved edits restore their conversation without resurrecting a proposal', async st => {
    const page = await fresh(st); st.after(() => fs.writeFile(path.join(temporary, 'a.dita'), original));
    await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.locator('#aiApply:enabled').waitFor();
    await page.click('#aiApply'); await page.waitForFunction(() => document.getElementById('aiReplyStatus').textContent.includes('已应用'));
    await page.click('#aiClose'); await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('a.dita').dirty);
    const requests = received.length; await reloadTask(page);
    assert.equal(await page.locator('.ai-applied').count(), 1); assert.equal(await page.locator('.ai-turn').count(), 2);
    assert.equal(await page.locator('#aiApply').isDisabled(), true); assert.equal(await page.locator('#aiReview').isVisible(), false);
    assert.equal(received.length, requests); assert.equal(await fs.readFile(path.join(temporary, 'a.dita'), 'utf8'), original.replace('发送', '发起'));
  });
  await t.test('changed disk source restores a read-only proposal and a new task uses the latest text', async st => {
    const page = await fresh(st); st.after(() => fs.writeFile(path.join(temporary, 'a.dita'), original));
    await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.locator('#aiApply:enabled').waitFor();
    await page.fill('#aiReply', '保留新的待办要求'); await page.click('#aiClose');
    const newer = original.replace('然后检查返回值', '先核实状态再检查返回值'); await fs.writeFile(path.join(temporary, 'a.dita'), newer);
    await reloadTask(page);
    assert.match(await page.locator('#aiRecoveryStatus').innerText(), /原文已变化/); assert.equal(await page.locator('#aiApply').isDisabled(), true);
    assert.equal(await page.locator('#aiReply').inputValue(), '保留新的待办要求'); assert.equal(await page.locator('.ai-turn').count(), 2);
    await page.locator('#aiApply').evaluate(button => button.dispatchEvent(new Event('click')));
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), newer);
    await page.click('#aiNewTask'); assert.equal(await page.locator('.ai-turn').count(), 0);
    assert.equal(await page.locator('#aiReply').inputValue(), '保留新的待办要求'); assert.equal(await page.locator('#aiScope').inputValue(), 'topic');
  });
  await t.test('a docked response leaves focus in the editor and preserves a retyped draft', async st => {
    const page = await fresh(st); await select(page); await page.click('#aiPin');
    await page.fill('#aiReply', '慢速润色'); await page.click('#aiSend');
    await page.fill('#aiReply', '下一条'); await page.fill('#aiReply', '慢速润色');
    await page.focus('#editor');
    await page.locator('#aiApply:enabled').waitFor();
    assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.querySelector('#aiReply').value]), ['editor', '慢速润色']);
  });
  await t.test('in-flight generation is not restarted automatically after reload', async st => {
    const page = await fresh(st); await select(page);
    const sent = page.waitForRequest(request => request.url().endsWith('/api/ai/propose'));
    await page.fill('#aiReply', '慢速润色'); await page.click('#aiSend'); await sent; const requests = received.length;
    await reloadTask(page);
    assert.equal(await page.locator('#aiReply').inputValue(), '慢速润色'); assert.equal(await page.locator('#aiApply').isDisabled(), true);
    assert.equal(await page.locator('.ai-turn').count(), 0); assert.ok(received.length <= requests + 1, 'only the original in-flight request may have reached the provider');
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
  });
  await t.test('a manual task restores its child proposal without navigating away from the manual', async st => {
    const page = await fresh(st); await proposeManual(page); const requests = received.length;
    await reloadTask(page, 'main.ditamap');
    assert.equal(await page.evaluate(() => window.DitaApp.state.activePath), 'main.ditamap'); assert.equal(await page.locator('#aiApply').isEnabled(), true);
    assert.equal(received.length, requests); await page.click('#aiApply');
    await page.waitForFunction(() => window.DitaApp.state.filesMap.get('a.dita').current.includes('发起请求'));
    assert.equal(await fs.readFile(path.join(temporary, 'a.dita'), 'utf8'), original);
  });
  await t.test('changed related manual content prevents replay even if the edited Topic is unchanged', async st => {
    const page = await fresh(st); st.after(() => fs.writeFile(path.join(temporary, 'b.dita'), second));
    await proposeManual(page); await page.click('#aiClose');
    await fs.writeFile(path.join(temporary, 'b.dita'), second.replace('配置证书', '重新配置证书'));
    await reloadTask(page, 'main.ditamap');
    assert.match(await page.locator('#aiRecoveryStatus').innerText(), /关联手册/); assert.equal(await page.locator('#aiApply').isDisabled(), true);
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
  });
  await t.test('AI Source selections keep raw CRLF offsets through the request, apply and undo', async st => {
    const page = await fresh(st);
    const source = original.replace('<body>', '<body>\r\n\r\n').replace('发送请求', '先确认后发送请求');
    await page.evaluate(source => { const app = window.DitaApp; app.setFileContent(app.state.filesMap.get('a.dita'), source); }, source);
    await select(page);
    assert.equal(await page.locator('#aiOriginal').textContent(), '发送请求');
    await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.click('#aiApply');
    const current = () => page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current);
    assert.equal(await current(), source.replace('发送请求', '发起请求'));
    await page.click('#aiClose'); await page.keyboard.press('Control+z');
    assert.equal(await current(), source);
  });

  await t.test('repeated Author text targets the selected occurrence and highlights it in the proposal', async st => {
    const page = await fresh(st);
    const source = original.replace('发送请求，然后检查返回值。', '发送请求 &amp; <b>发送请求，发送请求</b>。');
    await page.evaluate(source => { const app = window.DitaApp; app.setFileContent(app.state.filesMap.get('a.dita'), source); }, source);
    await page.locator('#visualEditor p [data-dita-source=b]').first().evaluate(node => {
      const text = node.firstChild;
      getSelection().setBaseAndExtent(text, 5, text, 9);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await page.click('#aiButton'); await page.locator('#aiDialog[open]').waitFor();
    assert.equal(await page.locator('#aiScope').inputValue(), 'selection');
    assert.equal(await page.locator('#aiOriginal').textContent(), '发送请求');
    await page.fill('#aiReply', '润色'); await page.click('#aiSend');
    await page.locator('.ai-change').waitFor({ state: 'attached' });
    await page.locator('#aiDiff').evaluate(node => { node.open = true; });
    await page.locator('.ai-change').getByRole('button', { name: '定位原文' }).click();
    await page.waitForFunction(() => CSS.highlights.has('dita-evidence'));
    assert.deepEqual(await page.evaluate(() => {
      const [hit] = CSS.highlights.get('dita-evidence');
      return [hit.startContainer.data, hit.startOffset, hit.endOffset];
    }), ['发送请求，发送请求', 5, 9]);
    await page.click('.ai-return'); await page.click('#aiApply');
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current),
      source.replace('，发送请求', '，发起请求'));
  });

  await t.test('an ineligible XML selection cannot silently resume a previous proposal or send the chapter', async st => {
    const page = await fresh(st);
    await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend');
    await page.locator('#aiApply:enabled').waitFor(); await page.click('#aiClose');
    const calls = received.length;
    await select(page, 'id="request"');
    assert.equal(await page.locator('.ai-change').count(), 0);
    assert.equal(await page.locator('#aiTask').evaluate(el => el.open), true);
    await page.fill('#aiReply', '再次润色'); assert.equal(await page.isDisabled('#aiSend'), true);
    assert.equal(received.length, calls);
    await page.selectOption('#aiScope', 'topic');
    assert.equal(await page.isEnabled('#aiSend'), true);
  });

  await t.test('visual selection maps exactly to source and preserves the rest of its paragraph', async st => {
    const page = await fresh(st);
    await page.locator('#visualEditor p').first().evaluate(node => { const text = node.firstChild, range = document.createRange(); range.setStart(text, 0); range.setEnd(text, 4); node.closest('[contenteditable]').focus(); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); });
    // A fresh browser may still be fetching the controller after the toolbar
    // click. Hold that response to exercise the actual first-open boundary.
    let resume;
    const gate = new Promise(resolve => { resume = resolve; });
    const script = '**/ai/ai-authoring.js';
    await page.route(script, async route => { await gate; await route.continue(); });
    try {
      await Promise.all([page.waitForRequest(script), page.click('#aiButton')]);
      assert.equal(await page.locator('#aiDialog').evaluate(dialog => dialog.open), false);
      assert.equal(await page.evaluate(() => window.getSelection().toString()), '发送请求');
    } finally { resume(); }
    await page.locator('#aiDialog[open]').waitFor();
    assert.equal(await page.locator('#aiScope').inputValue(), 'selection');
    assert.equal(await page.locator('#aiOriginal').textContent(), '发送请求');
  });
  for (const mode of ['visual', 'preview', 'review']) await t.test('AI child edits refresh the manual in ' + mode + ' mode', async st => {
    const page = await fresh(st);
    await page.evaluate(() => window.DitaApp.openFile('main.ditamap'));
    const surface = page.locator('.map-topic-surface[data-map-topic-path="a.dita"]');
    await surface.waitFor();
    await page.click('#' + (mode === 'visual' ? 'visual' : mode === 'preview' ? 'preview' : 'review') + 'Button');
    await surface.waitFor();
    await page.evaluate(() => { window.unchangedTopic = document.querySelector('.map-topic-surface[data-map-topic-path="b.dita"]'); });
    await page.click('#aiButton'); await page.fill('#aiReply', '将发送请求改为发起请求'); await page.click('#aiSend');
    const candidate = page.locator('.ai-candidate').filter({ hasText: 'a.dita' });
    await page.waitForFunction(() => document.querySelector('.ai-candidate,.ai-change'));
    if (await candidate.count()) await candidate.first().click();
    await page.waitForSelector('.ai-change', { state: 'attached' });
    await page.click('#aiApply');
    await page.waitForFunction(() => window.DitaApp.state.filesMap.get('a.dita').current.includes('发起请求'));
    await page.click('#aiClose');
    await page.waitForFunction(() => {
      const surface = document.querySelector('.map-topic-surface[data-map-topic-path="a.dita"]');
      return surface?.ditaSourceContent === window.DitaApp.state.filesMap.get('a.dita').current;
    });
    assert.equal(await surface.getAttribute('contenteditable'), mode === 'visual' ? 'true' : 'false');
    assert.equal(await page.evaluate(() => window.unchangedTopic === document.querySelector('.map-topic-surface[data-map-topic-path="b.dita"]')), true);
    if (mode === 'review') {
      assert.equal(await surface.locator('[data-review-text="old"]').textContent(), '送');
      assert.equal(await surface.locator('[data-review-text="new"]').textContent(), '起');
      assert.match(await page.locator('#reviewMeta').innerText(), /1 个 topic 有变更/);
    } else assert.match(await surface.innerText(), /发起请求/);
    await page.locator('#aiButton').focus(); await page.keyboard.press('Control+z');
    await page.waitForFunction(() => document.querySelector('.map-topic-surface[data-map-topic-path="a.dita"]')?.ditaSourceContent === window.DitaApp.state.filesMap.get('a.dita').current && !window.DitaApp.state.filesMap.get('a.dita').current.includes('发起请求'));
    assert.match(await surface.innerText(), /发送请求/);
    if (mode === 'review') assert.equal(await surface.locator('[data-review-text]').count(), 0);
    await page.keyboard.press('Control+y');
    await page.waitForFunction(() => document.querySelector('.map-topic-surface[data-map-topic-path="a.dita"]')?.ditaSourceContent === window.DitaApp.state.filesMap.get('a.dita').current && window.DitaApp.state.filesMap.get('a.dita').current.includes('发起请求'));
    if (mode === 'review') assert.equal(await surface.locator('[data-review-text="new"]').textContent(), '起');
    else assert.match(await surface.innerText(), /发起请求/);
    assert.equal(await fs.readFile(path.join(temporary, 'a.dita'), 'utf8'), original);
  });
  await t.test('scan decisions apply only to selected findings, survive reload and never edit or send', async st => {
    const page = await fresh(st);
    await page.evaluate(() => window.DitaApp.openFile('main.ditamap'));
    await page.locator('.map-topic-surface').first().waitFor();
    await page.click('#aiButton'); await page.click('#aiScanButton'); await page.click('#aiScanStart');
    const panel = page.locator('#aiScanPanel'), boxes = panel.locator('.ai-scan-card input[type=checkbox]');
    const action = name => panel.getByRole('button', { name, exact: true }).click();
    await boxes.first().waitFor();
    const total = await boxes.count(), before = received.length;
    assert.ok(total > 1);
    await action('全选已显示');
    assert.equal(await panel.locator('input:checked').count(), total);
    await page.selectOption('#aiScanState', 'pending');
    assert.equal(await panel.locator('input:checked').count(), 0);
    await page.fill('#aiScanQuery', '配置证书后');
    await page.waitForFunction(() => document.querySelectorAll('.ai-scan-card').length === 1);
    await boxes.first().check();
    await action('忽略');
    assert.equal(await boxes.count(), 0);
    await page.fill('#aiScanQuery', '');
    await boxes.first().waitFor();
    assert.equal(await boxes.count(), total - 1);
    await action('全选已显示');
    await page.setViewportSize({ width: 390, height: 780 });
    assert.ok(await panel.locator('.ai-scan-batch').evaluate(bar => bar.scrollWidth <= bar.clientWidth + 1));
    await action('标为已核对');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await reloadTask(page, 'main.ditamap'); await page.click('#aiScanButton');
    await panel.locator('.ai-scan-badge').first().waitFor();
    await page.selectOption('#aiScanState', 'verified');
    assert.equal(await boxes.count(), total - 1);
    await page.selectOption('#aiScanState', 'ignored');
    assert.equal(await boxes.count(), 1);
    await action('全选已显示'); await action('恢复待核对');
    await page.selectOption('#aiScanState', 'pending');
    assert.equal(await boxes.count(), 1);
    assert.match(await panel.locator('.ai-scan-card').innerText(), /配置证书后/);
    await boxes.first().check();
    await page.evaluate(() => {
      const app = window.DitaApp, file = app.state.filesMap.get('b.dita');
      app.setFileContent(file, file.current.replace('配置证书后', '已移除'));
      document.querySelector('.ai-scan-batch button').click();
    });
    await page.selectOption('#aiScanState', 'stale');
    assert.equal(await boxes.count(), 0);
    assert.ok(await panel.locator('.ai-scan-card').count() >= 1);
    assert.equal(received.length, before);
    assert.equal(await fs.readFile(path.join(temporary, 'a.dita'), 'utf8'), original);
    assert.equal(await fs.readFile(path.join(temporary, 'b.dita'), 'utf8'), second);
  });
  await t.test('manual scan compares commands, validates evidence and hands a chosen passage to review', async st => {
    const page = await fresh(st);
    await page.evaluate(async () => {
      const a = window.DitaApp;
      await a.openFile('b.dita'); await a.openFile('main.ditamap');
      for (const [path, text] of [['a.dita', 'AT+MHTTPREQUEST 超时单位为秒'], ['b.dita', 'AT+MHTTPREQUEST 示例使用毫秒']]) {
        const file = a.state.filesMap.get(path);
        a.setFileContent(file, file.current.replace('</body>', '<p>' + text + '</p></body>'));
      }
    });
    await page.click('#aiButton'); await page.click('#aiScanButton');
    assert.equal(await page.locator('#aiScanScope').inputValue(), 'manual');
    await page.click('#aiScanStart');
    const conflict = page.locator('.ai-scan-card').filter({ hasText: '超时单位写法不一致' });
    const dependent = page.locator('.ai-scan-card').filter({ hasText: '补充示例前置条件' });
    const independent = page.locator('.ai-scan-card').filter({ hasText: '核对证书步骤表述' });
    await conflict.waitFor();
    assert.equal(await conflict.locator('.ai-scan-evidence').count(), 2);
    assert.match(await page.locator('#aiScanStatus').innerText(), /完成 3\/3 批/);
    assert.equal(await page.getByText('虚构建议', { exact: true }).count(), 0);
    await page.selectOption('#aiScanCategory', 'technical');
    assert.equal(await page.locator('.ai-scan-card').count(), 1);
    assert.equal(await conflict.locator('code').textContent(), 'AT+MHTTPREQUEST');
    assert.deepEqual(await conflict.locator('mark').allTextContents(), ['秒', '毫秒']);
    assert.deepEqual(await conflict.locator('pre').allTextContents(), ['超时单位为秒', '示例使用毫秒']);
    // An older debounce and independent report refresh must ignore uncommitted IME candidates.
    await page.locator('#aiScanQuery').evaluate(input => {
      input.value = 'at'; input.dispatchEvent(new InputEvent('input'));
      input.dispatchEvent(new CompositionEvent('compositionstart'));
      input.value = 'no-such-command'; input.dispatchEvent(new InputEvent('input', { isComposing: true }));
    });
    await page.waitForTimeout(240);
    assert.equal(await conflict.count(), 1);
    await page.selectOption('#aiScanState', 'pending');
    assert.equal(await conflict.count(), 1);
    await page.dispatchEvent('#aiScanQuery', 'compositionend');
    await page.getByRole('button', { name: '显示全部建议' }).waitFor();
    await page.selectOption('#aiScanState', 'all');
    await page.fill('#aiScanQuery', 'at+mhttprequest');
    await page.waitForFunction(() => document.querySelector('.ai-scan-summary').textContent.includes('匹配 1 条'));
    await page.setViewportSize({ width: 390, height: 780 });
    assert.ok(await page.locator('#aiScanPanel').evaluate(panel => {
      const results = panel.querySelector('#aiScanResults');
      return [panel, results, panel.querySelector('#aiScanFilters')].every(el => el.scrollWidth <= el.clientWidth + 1) &&
        results.querySelector('h4').getBoundingClientRect().bottom <= results.getBoundingClientRect().bottom;
    }));
    await page.setViewportSize({ width: 1440, height: 1000 });
    const exportCsv = async () => {
      const ready = page.waitForEvent('download');
      await page.getByRole('button', { name: '导出 1 条 CSV' }).click();
      const download = await ready;
      assert.equal(download.suggestedFilename(), 'main.ditamap-扫描核对表.csv');
      return fs.readFile(await download.path(), 'utf8');
    };
    const csv = await exportCsv();
    assert.equal(csv.trimEnd().split('\r\n').length, 3);
    assert.match(csv, /"待核对".*"AT\+MHTTPREQUEST".*"a.dita".*"超时单位为秒"/);
    assert.match(csv, /"待核对".*"b.dita".*"示例使用毫秒"/);
    assert.doesNotMatch(csv, /核对证书步骤表述|虚构建议/);
    await page.fill('#aiScanQuery', 'cm_unrelated');
    await page.getByRole('button', { name: '显示全部建议' }).click();
    assert.equal(await page.inputValue('#aiScanCategory'), 'all');
    await page.fill('#aiScanQuery', 'at+mhttprequest');
    await page.waitForFunction(() => document.querySelectorAll('.ai-scan-card').length === 2);
    await page.fill('#aiScanQuery', '');
    await independent.waitFor();
    await conflict.locator('.ai-scan-evidence').filter({ hasText: 'b.dita' }).getByRole('button', { name: '定位原文' }).click();
    await page.locator('#visualEditor .footnote-located').filter({ hasText: '示例使用毫秒' }).waitFor();
    assert.deepEqual(await highlightedQuote(page), ['示例使用毫秒']);
    const located = conflict.locator('.ai-scan-evidence[aria-current="location"]');
    assert.equal(await located.locator('pre').textContent(), '示例使用毫秒');
    await page.selectOption('#aiScanCategory', 'technical');
    assert.equal(await located.locator('pre').textContent(), '示例使用毫秒');
    await page.selectOption('#aiScanCategory', 'all');
    await page.click('#returnWritingPosition');
    assert.deepEqual(await highlightedQuote(page), []);
    assert.equal(await page.locator('#visualEditor .footnote-located').count(), 0);
    assert.equal(await page.locator('#aiScanPanel').isVisible(), true);
    assert.equal(await page.locator('#aiDialog').isVisible(), false);
    await conflict.locator('.ai-scan-evidence').filter({ hasText: 'b.dita' }).getByRole('button', { name: '核对后修改此处' }).click();
    assert.equal(await page.locator('#aiDialog').isVisible(), true);
    assert.equal(await page.locator('#aiSend').isDisabled(), true);
    await page.fill('#aiReply', '以参数表为准，示例用秒'); await page.click('#aiSend');
    await page.locator('.ai-change input').check();
    assert.match(await page.locator('#aiTechnicalReview').innerText(), /单位变化/);
    await page.click('#aiApply');
    await page.waitForFunction(() => window.DitaApp.state.filesMap.get('b.dita').current.includes('示例使用秒'));
    assert.equal(await fs.readFile(path.join(temporary, 'b.dita'), 'utf8'), second);
    assert.equal(await page.locator('#aiDialog').isVisible(), false);
    assert.equal(await page.locator('#aiScanPanel').isVisible(), true);
    assert.equal(await conflict.getByText('已处理', { exact: true }).count(), 1);
    assert.equal(await located.count(), 0);
    assert.equal(await dependent.getByText('证据已变化 · 需重扫', { exact: true }).count(), 1);
    assert.equal(await conflict.getByRole('button', { name: '定位原文' }).first().isDisabled(), true);
    assert.equal(await independent.getByRole('button', { name: '定位原文' }).isEnabled(), true);
    const replaceIn = (path, from, to) => page.evaluate(({ path, from, to }) => {
      const app = window.DitaApp, file = app.state.filesMap.get(path);
      if (!file.current.includes(from)) throw Error('fixture text missing');
      app.setFileContent(file, file.current.replace(from, to), { record: false });
    }, { path, from, to });
    const badge = conflict.locator('.ai-scan-badge');
    await replaceIn('b.dita', '示例使用秒', '示例使用分钟');
    await badge.filter({ hasText: '需重扫' }).waitFor();
    await replaceIn('b.dita', '示例使用分钟', '示例使用秒');
    await badge.filter({ hasText: '已处理' }).waitFor();
    await replaceIn('a.dita', '超时单位为秒', '超时单位为分钟');
    await badge.filter({ hasText: '需重扫' }).waitFor();
    await replaceIn('a.dita', '超时单位为分钟', '超时单位为秒');
    await badge.filter({ hasText: '已处理' }).waitFor();
    await replaceIn('b.dita', '配置证书后发送请求', '证书已就绪');
    await independent.getByText('证据已变化 · 需重扫', { exact: true }).waitFor();
    assert.equal(await badge.innerText(), '已处理');
    await replaceIn('b.dita', '证书已就绪', '配置证书后发送请求');
    await independent.locator('.ai-scan-badge').waitFor({ state: 'detached' });
    const beforeFilter = received.length;
    await page.selectOption('#aiScanState', 'stale');
    assert.equal(await dependent.count(), 1);
    assert.equal(await independent.count(), 0);
    assert.match(await exportCsv(), /"需重扫".*"补充示例前置条件"/);
    await page.selectOption('#aiScanState', 'applied');
    assert.match(await exportCsv(), /"已处理".*"超时单位写法不一致"/);
    assert.equal(await conflict.count(), 1);
    await page.selectOption('#aiScanState', 'pending');
    await page.fill('#aiScanQuery', '配置证书后');
    await page.waitForFunction(() => document.querySelectorAll('.ai-scan-card').length === 1);
    assert.equal(await independent.count(), 1);
    await page.fill('#aiScanQuery', 'no-such-file');
    await page.getByRole('button', { name: '显示全部建议' }).click();
    assert.equal(await page.locator('#aiScanQuery').inputValue(), '');
    assert.equal(await page.locator('#aiScanState').inputValue(), 'all');
    assert.equal(received.length, beforeFilter);
    await independent.getByRole('button', { name: '定位原文' }).click();
    await page.locator('#visualEditor .footnote-located').filter({ hasText: '配置证书后发送请求' }).waitFor();
    await page.click('#authorUndoButton');
    await page.waitForFunction(() => !document.querySelector('.ai-scan-badge'));
    assert.equal(await conflict.getByRole('button', { name: '定位原文' }).first().isEnabled(), true);
    await page.setViewportSize({ width: 390, height: 844 });
    const body = await page.locator('#visualPane').boundingBox(), panel = await page.locator('#inspector').boundingBox();
    assert.ok(body.y + body.height <= panel.y + 1, 'scan results leave the document visible on narrow screens');
  });
  await t.test('scan highlights across inline tags without moving the caret or guessing between duplicate quotes', async st => {
    const page = await fresh(st);
    for (const [paragraph, expected] of [['请发送<b>请求</b>。', ['发送请求']], ['发送请求后，再发送请求。', []]]) {
      const xml = original.replace('发送请求，然后检查返回值。', paragraph);
      await page.evaluate(source => {
        const a = window.DitaApp;
        a.setFileContent(a.state.filesMap.get('a.dita'), source);
      }, xml);
      if (!await page.isVisible('#aiScanPanel')) { await page.click('#aiButton'); await page.click('#aiScanButton'); }
      await page.click('#aiScanStart');
      await page.locator('.ai-scan-card').filter({ hasText: '统一请求表述' }).getByRole('button', { name: '定位原文' }).click();
      await page.locator('#request.footnote-located').waitFor();
      assert.deepEqual(await highlightedQuote(page), expected);
      assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), xml);
      assert.equal(await page.locator('#request mark').count(), 0);
    }
  });
  await t.test('a scan reports concurrent source changes and refreshes the current source on demand', async st => {
    const page = await fresh(st);
    let release, entered;
    const held = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    st.after(() => release());
    let calls = 0;
    await page.route('**/api/ai/scan', async route => {
      if (++calls === 1) { entered(); await held; await route.fulfill({ status: 200, contentType: 'application/json', body: '{"findings":[]}' }); }
      else await route.continue();
    });
    await page.click('#aiButton'); await page.click('#aiScanButton'); await page.selectOption('#aiScanScope', 'topic'); await page.click('#aiScanStart');
    await started;
    await page.evaluate(() => { const a = window.DitaApp, file = a.state.filesMap.get('a.dita'); a.setFileContent(file, file.current.replace('发送请求', '发起请求')); });
    release();
    await page.waitForFunction(() => document.getElementById('aiScanCancel').hidden);
    await page.locator('.ai-scan-freshness').waitFor();
    assert.match(await page.locator('.ai-scan-freshness').innerText(), /原快照/);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.locator('#aiScanUpdate:enabled').click();
    await page.locator('#aiScanResume:visible').click();
    await page.waitForFunction(() => document.getElementById('aiScanCancel').hidden && !document.getElementById('aiScanStatus').textContent.includes('正在'));
    assert.equal(await page.locator('.ai-scan-freshness').count(), 0);
    assert.equal(await page.locator('#aiScanUpdate').isVisible(), false);
    assert.ok(received.filter(input => input.task === 'scan').at(-1).evidence.some(item => item.text.includes('发起请求')));
    assert.equal(await fs.readFile(path.join(temporary, 'a.dita'), 'utf8'), original);
  });
  await t.test('updating a manual scan reuses batches whose source files are unchanged', async st => {
    const page = await fresh(st), requests = [];
    await page.evaluate(async () => {
      const a = window.DitaApp; await a.openFile('main.ditamap');
      const file = a.state.filesMap.get('a.dita');
      a.setFileContent(file, file.current.replace('</body>', Array.from({ length: 60 }, (_, index) => '<p>独立片段 ' + index + '</p>').join('') + '</body>'));
    });
    await page.route('**/api/ai/scan', route => { requests.push(route.request().postDataJSON()); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"findings":[]}' }); });
    await page.click('#aiButton'); await page.click('#aiScanButton'); await page.selectOption('#aiScanScope', 'manual'); await page.click('#aiScanStart');
    await page.waitForFunction(() => document.getElementById('aiScanCancel').hidden && document.getElementById('aiScanStatus').textContent.includes('已完成 3/3'));
    assert.equal(requests.length, 3);
    assert.ok(requests[0].evidence.every(item => item.path === 'a.dita'));
    await page.evaluate(() => { const a = window.DitaApp, file = a.state.filesMap.get('b.dita'); a.setFileContent(file, file.current.replace('发送', '发起')); });
    await page.locator('#aiScanUpdate:visible').waitFor(); await page.click('#aiScanUpdate');
    await page.waitForFunction(() => document.getElementById('aiScanStatus').textContent.includes('已复用 2 批，待扫描 1 批'));
    assert.equal(requests.length, 3);
    await page.click('#aiScanResume');
    await page.waitForFunction(() => document.getElementById('aiScanCancel').hidden && document.getElementById('aiScanStatus').textContent.includes('已完成 3/3'));
    assert.equal(requests.length, 4, 'the already completed a.dita-only batch is not sent again');
    assert.ok(requests[3].evidence.some(item => item.path === 'b.dita' && item.text.includes('发起')));
    assert.equal(await page.locator('.ai-scan-freshness').count(), 0);
  });
  await t.test('partial scan recovery shows covered evidence without marking the whole batch complete', async st => {
    const page = await fresh(st);
    await page.evaluate(() => {
      const a = window.DitaApp, file = a.state.filesMap.get('a.dita');
      const paragraphs = Array.from({ length: 10 }, (_, index) => '<p>拆批测试 ' + index + '</p>').join('');
      a.setFileContent(file, file.current.replace('</body>', paragraphs + '</body>'));
    });
    await page.click('#aiButton'); await page.click('#aiScanButton'); await page.click('#aiScanStart');
    await page.waitForFunction(() => document.getElementById('aiScanStatus').textContent.includes('覆盖 7/14'));
    assert.match(await page.locator('#aiScanStatus').innerText(), /完成 0\/1 批/);
    assert.match(await page.locator('#aiScanResults').innerText(), /第 1 批部分完成/);
    const completedIds = await page.evaluate(() => {
      const key = Object.keys(localStorage).find(key => key.startsWith('dita.ai-scan.v1:'));
      return JSON.parse(localStorage.getItem(key)).outcomes[0].result.covered;
    });
    const beforeRetry = received.length; recoveredScan = true;
    await page.click('#aiScanRetry');
    await page.waitForFunction(() => document.getElementById('aiScanStatus').textContent.includes('已完成 1/1'));
    const retried = received.slice(beforeRetry).filter(input => input.task === 'scan');
    assert.ok(retried.length);
    assert.ok(retried.every(input => input.evidence.every(item => !completedIds.includes(item.id))));
    assert.match(await page.locator('#aiScanStatus').innerText(), /覆盖 14\/14/);
  });
  await t.test('stopped scans restore after reload and continue only unprocessed batches', async st => {
    const page = await fresh(st);
    let release = () => {};
    st.after(async () => { release(); await fs.writeFile(path.join(temporary, 'a.dita'), original); });
    const content = original.replace('</body>', Array.from({ length: 70 }, (_, index) => '<p>恢复扫描 ' + index + ' ' + '说明'.repeat(350) + '</p>').join('') + '</body>');
    await page.evaluate(content => { const a = window.DitaApp; a.setFileContent(a.state.filesMap.get('a.dita'), content); }, content);
    await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('a.dita').dirty);
    let calls = 0;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/ai/scan', async route => {
      calls++;
      if (calls === 2) { await held; await route.abort().catch(() => {}); }
      else await route.continue();
    });
    await page.click('#aiButton'); await page.click('#aiScanButton'); await page.click('#aiScanStart');
    await page.waitForFunction(() => !document.getElementById('aiScanCancel').hidden);
    await page.waitForFunction(() => Object.keys(localStorage).some(key => key.startsWith('dita.ai-scan.v1:') && JSON.parse(localStorage.getItem(key)).outcomes.length === 1));
    const first = received.filter(input => input.task === 'scan').at(-1);
    await page.click('#aiScanCancel'); release();
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root);
    await page.evaluate(() => window.DitaApp.openFile('a.dita'));
    await page.click('#aiButton'); await page.click('#aiScanButton');
    await page.waitForFunction(() => document.getElementById('aiScanStatus').textContent.includes('已恢复扫描进度'));
    assert.match(await page.locator('#aiScanStatus').innerText(), /已完成 1\//);
    const beforeResume = received.length;
    await page.click('#aiScanResume');
    await page.waitForFunction(() => document.getElementById('aiScanCancel').hidden && !document.getElementById('aiScanStatus').textContent.includes('正在'));
    const resumed = received.slice(beforeResume).filter(input => input.task === 'scan');
    assert.ok(resumed.length);
    assert.ok(resumed.every(input => JSON.stringify(input.evidence) !== JSON.stringify(first.evidence)));
    assert.equal(await page.locator('#aiScanResume').isVisible(), false);
    assert.equal(await page.locator('#aiScanRetry').isVisible(), false);
    await page.evaluate(() => { const a = window.DitaApp; const file = a.state.filesMap.get('a.dita'); a.setFileContent(file, file.current.replace('恢复扫描 1 ', '修订扫描 1 ')); });
    await page.click('#saveButton'); await page.waitForFunction(() => !window.DitaApp.state.filesMap.get('a.dita').dirty);
    await page.reload(); await page.waitForFunction(() => window.DitaApp?.state.root);
    await page.evaluate(() => window.DitaApp.openFile('a.dita'));
    await page.click('#aiButton'); await page.click('#aiScanButton');
    await page.waitForFunction(() => document.getElementById('aiScanStatus').textContent.includes('已恢复扫描进度'));
    assert.match(await page.locator('#aiScanStatus').innerText(), /已完成 0\//);
    assert.match(await page.locator('#aiScanResults').innerText(), /原文或配置已变化/);
    await fs.writeFile(path.join(temporary, 'a.dita'), original);
  });
  await t.test('manual search requires an explicit candidate and applies to the selected topic', async st => {
    const page = await fresh(st); await page.click('#aiButton'); await page.fill('#aiReply', '润色发送请求的描述'); await page.locator('#aiTask > summary').click(); await page.selectOption('#aiScope', 'manual'); await page.fill('#aiSearch', '发送请求'); await page.click('#aiLocate');
    await page.waitForSelector('.ai-candidate'); assert.equal(await page.locator('.ai-candidate').filter({ hasText: '发送请求' }).count(), 2); assert.equal(await page.locator('#aiSend').isEnabled(), true);
    await page.locator('.ai-candidate').filter({ hasText: 'b.dita' }).click(); await page.waitForSelector('.ai-change', {state:'attached'}); await page.click('#aiApply');
    await page.waitForFunction(() => document.getElementById('aiStatus').textContent.includes('已应用'));
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('b.dita').current), second.replace('发送', '发起'));
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
  });
  await t.test('missing technical facts produce questions without an applicable proposal', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '参数值待确认'); await page.click('#aiSend'); await page.waitForSelector('#aiQuestions li');
    assert.equal(await page.locator('#aiApply').isVisible(), false); assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').dirty), false);
  });
  await t.test('malformed model edits are rejected and error text remains actionable', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '非法输出'); await page.click('#aiSend'); await page.waitForSelector('#aiReplyStatus.is-error');
    assert.match(await page.locator('#aiStatus').textContent(), /越界/); assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').dirty), false);
  });
  await t.test('retrying a truncated turn keeps the following draft and cannot implicitly apply a previous proposal', async st => {
    const page = await fresh(st); await select(page);
    await page.fill('#aiReply', '第一版'); await page.click('#aiSend');
    await page.waitForSelector('#aiApply:enabled');
    const before = received.length;
    await page.route('**/api/ai/propose', async route => {
      await page.fill('#aiReply', '下一条草稿');
      await route.continue();
    }, { times: 1 });
    await page.fill('#aiReply', '重试润色'); await page.click('#aiSend');
    await page.waitForSelector('#aiReplyStatus.is-error');
    assert.match(await page.innerText('#aiReplyStatus'), /截断/);
    assert.match(await page.innerText('#aiReviewTitle'), /上一轮/);
    assert.equal(await page.inputValue('#aiReply'), '下一条草稿');
    assert.equal(await page.textContent('#aiFailedInstruction'), '重试润色');
    assert.equal(received.length, before + 1);
    await page.fill('#aiReply', '按这个改'); await page.click('#aiSend');
    assert.match(await page.innerText('#aiReplyStatus'), /上一轮/);
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
    await page.fill('#aiReply', '下一条草稿');
    await page.setViewportSize({ width: 390, height: 740 });
    await page.click('#aiFailedTurn summary');
    assert.equal(await page.innerText('#aiFailedInstruction'), '重试润色');
    assert.ok(await page.locator('#aiComposer').evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await page.click('#aiRetryTurn');
    await page.locator('#aiRetryTurn').waitFor({ state: 'hidden' });
    assert.equal(await page.inputValue('#aiReply'), '下一条草稿');
    assert.equal(await page.innerText('#aiReviewTitle'), '修改提案 · 1 处');
    assert.deepEqual(received.slice(before).map(item => item.instruction), ['重试润色', '重试润色']);
    assert.deepEqual(received[before], received[before + 1]);
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
  });
  await t.test('changing the source disables retry and starting a new task clears the failed turn', async st => {
    const page = await fresh(st); await select(page);
    await page.fill('#aiReply', '非法输出'); await page.click('#aiSend');
    await page.waitForSelector('#aiRetryTurn:enabled');
    const count = received.length;
    await page.evaluate(() => {
      const a = window.DitaApp, file = a.state.filesMap.get('a.dita');
      a.setFileContent(file, file.current.replace('检查', '核对'));
    });
    assert.ok(await page.isDisabled('#aiRetryTurn'));
    await page.click('#aiNewTask');
    assert.equal(await page.isVisible('#aiRetryTurn'), false);
    assert.equal(await page.textContent('#aiFailedInstruction'), '');
    assert.equal(received.length, count);
  });
  await t.test('cancellation discards delayed responses and keeps the user instruction', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '慢速润色'); await page.click('#aiSend'); await page.click('#aiCancel');
    assert.match(await page.locator('#aiStatus').textContent(), /已取消/); await page.waitForTimeout(1400);
    assert.equal(await page.locator('#aiReview').isVisible(), false); assert.equal(await page.locator('#aiReply').inputValue(), '慢速润色');
  });
  await t.test('new working edits invalidate a pending model response', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '慢速润色'); await page.click('#aiSend');
    await page.evaluate(() => { const A = window.DitaApp, file = A.state.filesMap.get('a.dita'); A.setFileContent(file, file.current.replace('检查', '人工核对')); });
    await page.waitForTimeout(1400); assert.equal(await page.locator('#aiReview').isVisible(), false); assert.match(await page.locator('#aiStatus').textContent(), /变化/);
    assert.match(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), /人工核对/);
  });
  await t.test('review treats model text as text and remains usable across skins and narrow screens', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '恶意摘要润色'); await page.click('#aiSend'); await page.waitForSelector('.ai-change', {state:'attached'});
    assert.equal(await page.locator('.ai-turn-assistant img').count(), 0); assert.match(await page.locator('.ai-turn-assistant p').last().textContent(), /<img/);
    for (const theme of ['forest', 'blue', 'paper', 'dark']) {
      await page.evaluate(theme => window.DitaTheme.set(theme), theme);
      await page.setViewportSize({ width: 390, height: 844 });
      const size = await page.locator('#aiDialog').evaluate(node => ({ width: node.getBoundingClientRect().width, scroll: node.scrollWidth, client: node.clientWidth }));
      assert.ok(size.width <= 390); assert.ok(size.scroll <= size.client + 1);
    }
    await page.screenshot({ path: '/tmp/dita-ai-mobile.png' });
    await page.setViewportSize({ width: 1440, height: 1000 }); await page.evaluate(() => window.DitaTheme.set('forest')); await page.screenshot({ path: '/tmp/dita-ai-review.png' });
  });
  await t.test('AI routes enforce workspace/origin guards and do not block saving during generation', async () => {
    const workspace = await (await fetch(base + '/api/workspace')).json(), token = workspace.workspaceToken;
    const request = (route, body, headers = {}) => fetch(base + route, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-workspace-token': token, ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal((await request('/api/ai/config', null, { 'x-workspace-token': 'stale' })).status, 409);
    assert.equal((await request('/api/ai/config', null, { origin: 'https://evil.test' })).status, 403);
    assert.doesNotMatch(await (await request('/api/ai/config')).text(), /browser-test-secret/);
    const pending = request('/api/ai/propose', { source: original, start: original.indexOf('发送'), end: original.indexOf('发送') + 4, instruction: '慢速润色' });
    let resolved = false; pending.then(() => { resolved = true; });
    const saved = await fetch(base + '/api/file', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-workspace-token': token }, body: JSON.stringify({ path: 'a.dita', content: original, expectedContent: original }) });
    assert.equal(saved.status, 200); assert.equal(resolved, false); assert.equal((await pending).status, 200);
  });
  await t.test('connection UI updates server settings without returning or storing a secret', async st => {
    const page = await fresh(st); await select(page); await page.click('#aiSettingsButton'); await page.waitForFunction(() => !document.getElementById('aiConnectionFields').disabled);
    await page.fill('#aiKey', 'replaced-test-key'); await page.click('#aiConnectionSave');
    await page.waitForFunction(() => document.getElementById('aiConnectionHint').textContent.includes('已保存'));
    assert.equal(await page.locator('#aiKey').inputValue(), '');
    assert.match(await page.locator('#aiKey').getAttribute('placeholder'), /已配置/);
    assert.doesNotMatch(await page.locator('#aiDialog').textContent(), /replaced-test-key/);
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('replaced-test-key')), false);
    await page.click('#aiConnectionClose'); await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.waitForSelector('.ai-change', {state:'attached'});
  });
  await t.test('answering a question continues the same task and produces an applicable modification', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '参数值待确认'); await page.click('#aiSend'); await page.waitForSelector('#aiQuestions li');
    await page.fill('#aiReply', '已核实，60 秒'); await page.click('#aiSend');
    await page.waitForFunction(() => document.querySelector('.ai-after pre')?.textContent.includes('60 秒'));
    assert.equal(await page.locator('.ai-turn-user').count(), 2); assert.equal(await page.locator('#aiReply').inputValue(), '');
    assert.deepEqual(received.at(-1).conversation.instructions, ['参数值待确认']); assert.deepEqual(received.at(-1).conversation.previousResult.questions, ['请提供已经核实的值。']);
    assert.equal(await page.locator('#aiApply').isDisabled(), true); await page.locator('.ai-change input').check(); await page.click('#aiApply');
    await page.waitForFunction(() => window.DitaApp.state.filesMap.get('a.dita').current.includes('60 秒'));
    assert.equal(await fs.readFile(path.join(temporary, 'a.dita'), 'utf8'), original);
  });
  await t.test('continuous revision keeps previous changes and applies one cumulative proposal', async st => {
    const page = await fresh(st); await select(page, '发送请求，然后检查返回值。'); await page.fill('#aiReply', '润色并保留技术术语'); await page.click('#aiSend'); await page.waitForSelector('.ai-change', {state:'attached'});
    await page.fill('#aiReply', '再简短些'); await page.locator('#aiReply').press('Control+Enter');
    await page.waitForFunction(() => document.querySelector('.ai-after pre')?.textContent === '发起请求，检查返回值。');
    assert.deepEqual(await page.locator('.ai-before mark').allTextContents(), ['送', '然后']);
    assert.deepEqual(await page.locator('.ai-after mark').allTextContents(), ['起']);
    assert.equal(await page.locator('.ai-before pre').textContent(), '发送请求，然后检查返回值。');
    assert.deepEqual(received.at(-1).conversation.instructions, ['润色并保留技术术语']);
    assert.equal(received.at(-1).conversation.previousResult.edits[0].after, '发起请求，然后检查返回值。');
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
    await page.click('#aiApply'); await page.waitForFunction(() => window.DitaApp.state.filesMap.get('a.dita').current.includes('发起请求，检查返回值。'));
    await page.click('#aiClose'); await page.locator('#editor').focus(); await page.keyboard.press('Control+z');
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
  });
  await t.test('partial known work is applicable while missing facts remain available for followup', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '先润色并确认参数'); await page.click('#aiSend'); await page.waitForSelector('#aiQuestions li');
    assert.equal(await page.locator('#aiApply').isEnabled(), true); assert.equal(await page.locator('.ai-after pre').textContent(), '发起请求');
    await page.click('#aiApply'); await page.waitForFunction(() => document.getElementById('aiReplyStatus').textContent.includes('已应用'));
    await page.fill('#aiReply', '已核实，60 秒'); await page.click('#aiSend'); await page.waitForSelector('.ai-change', {state:'attached'});
    assert.equal(received.at(-1).document.parts[0].text, '发起请求'); assert.deepEqual(received.at(-1).conversation.previousResult.edits, []);
    assert.deepEqual(received.at(-1).conversation.previousResult.questions, ['尚未提供超时值。']);
  });
  await t.test('closing and reopening preserves the same conversation and an unsent reply', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.waitForSelector('.ai-change', {state:'attached'});
    await page.fill('#aiReply', '还需要补充的要求'); await page.click('#aiClose'); await page.click('#aiButton');
    assert.equal(await page.locator('.ai-turn-user').count(), 1); assert.equal(await page.locator('#aiReply').inputValue(), '还需要补充的要求');
    assert.equal(await page.locator('#aiApply').isEnabled(), true);
  });
  await t.test('a cancelled followup preserves the last proposal, prior turns and reply for retry', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.waitForSelector('.ai-change', {state:'attached'});
    await page.fill('#aiReply', '慢速修改'); await page.click('#aiSend'); await page.click('#aiCancel'); await page.waitForTimeout(1400);
    assert.equal(await page.locator('.ai-after pre').textContent(), '发起请求'); assert.equal(await page.locator('.ai-turn-user').count(), 1);
    assert.equal(await page.locator('#aiReply').inputValue(), '慢速修改'); assert.equal(await page.locator('#aiApply').isEnabled(), true);
  });
  await t.test('a user can draft the next message during generation without having it cleared by the response', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.waitForSelector('.ai-change', {state:'attached'});
    await page.fill('#aiReply', '慢速修改'); await page.click('#aiSend'); await page.fill('#aiReply', '下一条补充，先不要发送');
    await page.waitForFunction(() => document.querySelectorAll('.ai-turn-user').length === 2);
    assert.equal(await page.locator('#aiReply').inputValue(), '下一条补充，先不要发送');
    assert.equal(received.at(-1).instruction, '慢速修改');
  });
  await t.test('changing document starts a fresh task and model settings are outside the conversation', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.waitForSelector('.ai-change', {state:'attached'});
    assert.equal(await page.locator('#aiDialog #aiKey').count(), 0);
    await page.click('#aiClose'); await page.evaluate(() => window.DitaApp.openFile('b.dita')); await page.click('#aiButton');
    assert.equal(await page.locator('.ai-turn').count(), 0); assert.equal(await page.locator('#aiReply').inputValue(), '');
  });
  await t.test('an explicit conversational apply command applies the displayed proposal without asking the model again', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.waitForSelector('.ai-change', {state:'attached'});
    const requests = received.length; await page.fill('#aiReply', '按这个改'); await page.click('#aiSend');
    await page.waitForFunction(() => window.DitaApp.state.filesMap.get('a.dita').current.includes('发起请求'));
    assert.equal(received.length, requests); assert.equal(await page.locator('#aiReply').inputValue(), '');
    assert.equal(await fs.readFile(path.join(temporary, 'a.dita'), 'utf8'), original);
  });
  await t.test('an apply command without a proposal explains the missing work without repeating model calls', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '参数值待确认'); await page.click('#aiSend'); await page.waitForSelector('#aiQuestions li');
    const requests = received.length; await page.fill('#aiReply', '应用这版'); await page.click('#aiSend');
    assert.match(await page.locator('#aiReplyStatus').textContent(), /没有可应用/); assert.equal(received.length, requests);
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
  });
  await t.test('a negated apply phrase stays a revision request and does not modify the document', async st => {
    const page = await fresh(st); await select(page); await page.fill('#aiReply', '润色'); await page.click('#aiSend'); await page.waitForSelector('.ai-change', {state:'attached'});
    await page.fill('#aiReply', '不要按这个改'); await page.click('#aiSend'); await page.waitForFunction(() => document.querySelectorAll('.ai-turn-user').length === 2);
    assert.equal(received.at(-1).instruction, '不要按这个改');
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original);
  });
  await t.test('opening AI starts with a focused chat composer and automatically uses the current document', async st => {
    const page = await fresh(st); await page.evaluate(()=>{window.DitaApp.setMode('editor');const e=document.getElementById('editor');e.focus();e.setSelectionRange(0,0);});
    await page.click('#aiButton'); await page.waitForFunction(()=>document.getElementById('aiProvider').textContent.includes('test-model'));
    assert.equal(await page.locator('#aiTask').evaluate(n=>n.open),false); assert.equal(await page.locator('#aiReply').evaluate(n=>n===document.activeElement),true);
    await page.fill('#aiReply','先给我修改方案');await page.click('#aiSend');await page.waitForFunction(()=>document.querySelectorAll('.ai-turn-assistant').length===1);
    assert.equal(await page.locator('#aiReview').isVisible(),false);assert.equal(await page.evaluate(()=>window.DitaApp.state.filesMap.get('a.dita').current),original);
    assert.ok(received.at(-1).document.parts.length>1);assert.deepEqual(received.at(-1).conversation.instructions,[]);
    await page.fill('#aiReply','按这个改');await page.click('#aiSend');await page.waitForFunction(()=>window.DitaApp.state.filesMap.get('a.dita').current.includes('发起请求'));
    assert.deepEqual(received.at(-1).conversation.instructions,['先给我修改方案']);
  });
  await t.test('a one-letter model change shows the complete model and requires explicit review', async st => {
    const page = await fresh(st); await select(page, 'R');
    await page.fill('#aiReply', '替换型号尾字母'); await page.click('#aiSend');
    await page.locator('.ai-change').waitFor({ state: 'attached' });
    assert.equal(received.at(-1).document.parts[0].text, 'R');
    assert.equal(await page.locator('.ai-change input').isChecked(), false);
    assert.equal(await page.isDisabled('#aiApply'), true);
    assert.match(await page.innerText('#aiTechnicalReview'), /型号名称变化/);
    assert.match(await page.innerText('.ai-before pre'), /ML307R/);
    assert.match(await page.innerText('.ai-after pre'), /ML307G/);
    assert.equal(await page.innerText('.ai-after mark'), 'G');
    await page.locator('.ai-change input').check(); await page.click('#aiApply');
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original.replace('ML307R', 'ML307G'));
  });
  await t.test('numeric changes are highlighted with exact source locations for review', async st => {
    const page = await fresh(st);await select(page);await page.fill('#aiReply','已核实，60 秒');await page.click('#aiSend');await page.waitForSelector('#aiTechnicalReview');
    assert.match(await page.locator('#aiTechnicalReview').textContent(),/数值或范围变化/);await page.locator('#aiDiff > summary').click();
    assert.match(await page.locator('.ai-change-location').first().textContent(),/第 \d+ 行/);assert.equal(await page.evaluate(()=>window.DitaApp.state.filesMap.get('a.dita').current),original);
  });
  await t.test('optional manual scope is honored when sending chat directly without pressing Locate', async st => {
    const page=await fresh(st);await page.click('#aiButton');await page.waitForFunction(()=>document.getElementById('aiProvider').textContent.includes('test-model'));
    await page.locator('#aiTask > summary').click();await page.selectOption('#aiScope','manual');await page.fill('#aiReply','润色配置证书后的操作说明');await page.click('#aiSend');
    await page.waitForFunction(()=>document.getElementById('aiContextLabel').textContent.includes('b.dita'));await page.waitForSelector('.ai-change',{state:'attached'});
    assert.equal(await page.evaluate(()=>window.DitaApp.state.filesMap.get('a.dita').current),original);
    assert.ok(received.at(-1).document.parts.some(part=>part.text==='配置证书后发送请求。'));
  });
  await t.test('bulk review never confirms technical edits and navigates only unchecked changes', async st => {
    const page = await fresh(st);
    await page.click('#aiButton'); await page.fill('#aiReply', '批量核对'); await page.click('#aiSend');
    const progress = page.locator('#aiReviewCount'), inputs = page.locator('.ai-change input');
    await progress.waitFor();
    const requests = received.length;
    const checks = () => inputs.evaluateAll(nodes => nodes.map(node => node.checked));
    const jump = async index => {
      await page.click('#aiNextTechnical');
      assert.ok(await inputs.nth(index).evaluate(node => node === document.activeElement));
    };
    assert.equal(await progress.innerText(), '已选 1/3 · 待核对 2');
    await page.click('#aiClearSelection');
    assert.deepEqual(await checks(), [false, false, false]);
    assert.ok(await page.locator('#aiApply').isDisabled());
    await jump(1);
    await page.keyboard.press('ArrowUp');
    assert.ok(await inputs.nth(2).evaluate(node => node === document.activeElement));
    await page.keyboard.press('ArrowDown');
    assert.ok(await inputs.nth(1).evaluate(node => node === document.activeElement));
    assert.deepEqual(await checks(), [false, false, false]);
    await page.keyboard.press('Space');
    await page.click('#aiSelectOrdinary');
    assert.deepEqual(await checks(), [true, true, false]);
    await jump(2); await page.keyboard.press('Space');
    assert.ok(await page.locator('#aiNextTechnical').isDisabled());
    await page.click('#aiClearSelection');
    await page.click('#aiSelectOrdinary');
    assert.deepEqual(await checks(), [true, false, false]);
    await page.setViewportSize({ width: 1280, height: 768 });
    await page.click('#aiPin');
    assert.ok(await page.locator('#aiBatchReview').evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.click('#aiApply');
    await page.waitForFunction(() => document.querySelectorAll('.ai-change').length === 2);
    assert.equal(await progress.innerText(), '已选 0/2 · 待核对 2');
    assert.ok(await page.locator('#aiSelectOrdinary').isHidden());
    await jump(0);
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original.replace('发送','发起'));
    assert.equal(await fs.readFile(path.join(temporary, 'a.dita'), 'utf8'), original);
    assert.equal(received.length, requests);
  });
  await t.test('apply one never includes another checked edit, then keeps the conversation open', async st => {
    const page = await fresh(st);
    await page.click('#aiButton'); await page.fill('#aiReply', '混合提案'); await page.click('#aiSend');
    const technical = page.locator('.ai-change').filter({ hasText: '120' });
    const only = technical.getByRole('button', { name: '只应用此处' });
    await only.waitFor();
    assert.equal(await only.isDisabled(), true);
    await technical.locator('input').check();
    assert.equal(await page.locator('.ai-change input:checked').count(), 2);
    const before = received.length;
    await only.click();
    await page.waitForFunction(() => document.querySelectorAll('.ai-change').length === 1);
    const current = () => page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current);
    assert.equal(await current(), original.replace('120', '60'));
    assert.equal(await page.locator('#aiApply').isDisabled(), true);
    await page.locator('.ai-change input').check(); await page.click('#aiApply');
    await page.waitForFunction(() => document.getElementById('aiReview').hidden);
    assert.equal(await current(), original.replace('120', '60').replace('发送', '发起'));
    assert.equal(received.length, before);
    await page.fill('#aiReply', '简短'); await page.click('#aiSend');
    await page.waitForFunction(() => document.getElementById('aiDialog').getAttribute('aria-busy') === 'false');
    assert.ok(received.at(-1).conversation.instructions.includes('混合提案'));
    assert.equal(await fs.readFile(path.join(temporary, 'a.dita'), 'utf8'), original);
  });
  await t.test('partial acceptance retains risky edits and chat cannot bypass unchecked items', async st => {
    const page = await fresh(st);
    await page.click('#aiButton'); await page.fill('#aiReply', '混合提案'); await page.click('#aiSend');
    await page.locator('.ai-change input').last().waitFor();
    assert.equal(await page.locator('.ai-change input:checked').count(), 1);
    await page.locator('.ai-change button').first().click();
    await page.locator('.footnote-located').first().waitFor();
    assert.equal((await highlightedQuote(page)).length, 1);
    await page.getByRole('button', {name:'返回 AI 提案'}).click();
    assert.deepEqual(await highlightedQuote(page), []);
    assert.equal(await page.locator('.ai-change button').first().evaluate(button => document.activeElement === button), true);
    assert.ok(await page.locator('#aiDialog').isVisible());
    await page.click('#aiApply');
    await page.waitForFunction(() => document.querySelectorAll('.ai-change').length === 1);
    assert.equal(await page.locator('#aiApply').isDisabled(), true);
    await page.fill('#aiReply', '按这个改'); await page.click('#aiSend');
    assert.equal(await page.evaluate(() => window.DitaApp.state.filesMap.get('a.dita').current), original.replace('发送','发起'));
    await page.locator('.ai-change input').check(); await page.click('#aiApply');
    await page.waitForFunction(() => window.DitaApp.state.filesMap.get('a.dita').current.includes('1~60'));
    assert.equal(await fs.readFile(path.join(temporary, 'a.dita'),'utf8'),original);
  });
  await t.test('fixed AI side panel preserves proposal across navigation and blocks stale edits', async st => {
    const page = await fresh(st);
    await select(page); await page.fill('#aiReply','润色'); await page.click('#aiSend');
    await page.locator('#aiApply:enabled').waitFor();
    await page.setViewportSize({width:1280,height:768}); await page.click('#aiPin');
    await page.locator('#aiDock #aiDialog[open]').waitFor();
    assert.equal(await page.locator('#aiDialog').evaluate(node=>node.matches(':modal')),false);
    assert.equal(await page.locator('#aiApply').isEnabled(),true);
    const body=await page.locator('.content').boundingBox(), panel=await page.locator('#inspector').boundingBox();
    assert.ok(body.x+body.width<=panel.x+1);
    await page.evaluate(()=>window.DitaApp.openFile('b.dita'));
    assert.ok(await page.locator('#aiUseCurrent').isVisible());
    await page.click('#aiApply');
    await page.waitForFunction(()=>window.DitaApp.state.filesMap.get('a.dita').current.includes('发起请求'));
    assert.equal(await page.evaluate(()=>window.DitaApp.state.filesMap.get('b.dita').current),second);
    await page.click('#aiUseCurrent'); await page.waitForFunction(()=>document.getElementById('aiContextLabel').textContent.includes('b.dita'));
    await page.fill('#aiReply','润色'); await page.click('#aiSend'); await page.locator('#aiApply:enabled').waitFor();
    await page.click('#sourceButton'); await page.fill('#editor',second.replace('配置证书','检查证书'));
    await page.waitForFunction(()=>document.getElementById('aiApply').disabled);
    await page.click('#aiPin'); assert.equal(await page.locator('#aiDialog').evaluate(node=>node.matches(':modal')),true);
    assert.equal(await page.locator('#aiApply').isDisabled(),true);
    await page.click('#aiClose'); assert.equal(await page.locator('#inspector').isVisible(),false);
  });
  await t.test('switching from AI dock to review keeps the task and allows author editing', async st => {
    const page=await fresh(st);
    await select(page); await page.fill('#aiReply','润色'); await page.click('#aiSend');await page.locator('#aiApply:enabled').waitFor();
    await page.click('#aiPin'); await page.locator('#aiDock #aiDialog').waitFor();
    await page.click('#reviewButton');
    assert.equal(await page.locator('#aiDialog').isVisible(),false); assert.equal(await page.locator('#reviewPane').isVisible(),true);
    await page.click('#inspectorCloseButton'); await page.click('#aiButton');
    await page.locator('#aiApply:enabled').waitFor(); assert.match(await page.locator('.ai-after pre').textContent(),/发起/);
  });
  assert.deepEqual(errors, []);
});
