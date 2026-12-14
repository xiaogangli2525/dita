'use strict';
/* global window, document -- callbacks evaluated in the workbench page */
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const net = require('node:net'), { fork, execFile } = require('node:child_process');
const { once } = require('node:events'), { promisify } = require('node:util');
const { chromium } = require('playwright-core'), { unzipSync, strFromU8 } = require('fflate');
const { normalizePlan } = require('../public/knowledge/knowledge-plan');
const run = promisify(execFile), timeout = 30 * 60 * 1000;

async function processTreeKiB(roots) {
  const windows = process.platform === 'win32';
  const command = windows ? 'powershell.exe' : 'ps';
  const args = windows ? ['-NoProfile', '-NonInteractive', '-Command',
    'Get-CimInstance Win32_Process | ForEach-Object { "{0} {1} {2}" -f $_.ProcessId,$_.ParentProcessId,([math]::Ceiling($_.WorkingSetSize / 1024)) }'] :
    ['-A', '-o', 'pid=,ppid=,rss='];
  const { stdout } = await run(command, args, { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 });
  const children = new Map(), sizes = new Map();
  for (const row of stdout.trim().split(/\r?\n/)) {
    const [pid, parent, kib] = row.trim().split(/\s+/).map(Number);
    if (!Number.isFinite(kib)) continue;
    sizes.set(pid, kib);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(pid);
  }
  if (!roots.every(pid => sizes.has(pid))) throw Error('无法读取工作台或浏览器的进程内存');
  const seen = new Set(), pending = [...roots]; let total = 0;
  while (pending.length) {
    const pid = pending.pop(); if (seen.has(pid)) continue;
    seen.add(pid); total += sizes.get(pid); pending.push(...(children.get(pid) || []));
  }
  return total;
}

async function measure(page, roots, plan, file, zip) {
  await page.waitForFunction(() => window.DitaApp?.state.root);
  await page.click('#knowledgeButton');
  await page.locator('#knowledgeDialog[open]').waitFor();
  await page.setInputFiles('#knowledgePlanImport', file);
  await page.waitForFunction(n => document.getElementById('knowledgeError').textContent ||
    (document.querySelectorAll('.knowledge-part').length === n && !document.getElementById('knowledgeBatchCheck').disabled), plan.sources.length);
  const importError = await page.locator('#knowledgeError').textContent();
  if (importError) throw Error(importError);
  let peak = 0, sampling, memoryError;
  async function sample() {
    try { peak = Math.max(peak, await processTreeKiB(roots)); }
    catch (cause) { memoryError = cause.message; }
  }
  await sample();
  const timer = setInterval(() => { if (!sampling) sampling = sample().finally(() => { sampling = null; }); }, 1000);
  try {
    const tasks = await page.evaluateHandle(() => {
      const durations = [];
      const observer = new window.PerformanceObserver(list => {
        for (const entry of list.getEntries()) durations.push(entry.duration);
      });
      observer.observe({ type: 'longtask' });
      return { durations, observer };
    });
    const start = performance.now();
    await page.click('#knowledgeBatchCheck');
    await page.waitForFunction(() => document.getElementById('knowledgeStatus').textContent.startsWith('核对完成'), null, { timeout });
    const checked = performance.now();
    if (await page.isDisabled('#knowledgeDownload')) {
      const errors = await page.locator('.knowledge-part[data-source-state="error"], #knowledgeError').allTextContents();
      throw Error(errors.filter(Boolean).join('\n') || await page.locator('#knowledgeStatus').innerText());
    }
    const downloaded = page.waitForEvent('download', { timeout });
    const failed = page.locator('#knowledgeError').filter({ hasText: /\S/ }).waitFor({ state: 'visible', timeout })
      .then(async () => { throw Error(await page.locator('#knowledgeError').innerText()); });
    const [download] = await Promise.all([Promise.race([downloaded, failed]), page.click('#knowledgeDownload')]);
    await download.saveAs(zip);
    const finished = performance.now();
    const mainThread = await tasks.evaluate(({ durations, observer }) => {
      for (const entry of observer.takeRecords()) durations.push(entry.duration);
      observer.disconnect();
      return { longTasks: durations.length, longestTaskMs: Math.round(Math.max(0, ...durations)),
        blockingMs: Math.round(durations.reduce((sum, ms) => sum + Math.max(0, ms - 50), 0)) };
    });
    await tasks.dispose();
    await sample();
    const archive = await fs.readFile(zip);
    const files = unzipSync(archive, { filter: entry => entry.name === 'docs/manifest.json' });
    const manifest = JSON.parse(strFromU8(files['docs/manifest.json']));
    if (manifest.manuals.length !== plan.sources.length || !!manifest.semantic !== !!plan.semantic) throw Error('导出手册数量或语义索引与方案不符');
    return { ...mainThread, manuals: manifest.manuals.length, chapters: manifest.manuals.reduce((sum, item) => sum + item.chapters, 0),
      chunks: manifest.semantic?.chunks || 0, zipBytes: archive.length, verifyMs: Math.round(checked - start),
      exportMs: Math.round(finished - checked), totalMs: Math.round(finished - start), peakRssMiB: peak ? Math.round(peak / 1024) : null,
      ...(memoryError ? { memoryWarning: memoryError } : {}), ...(plan.semantic ? { vectors: await page.locator('#knowledgeVectorStatus').innerText() } : {}) };
  } finally { clearInterval(timer); await sampling; }
}

async function benchmark(file, plan, cache, repositoriesRoot) {
  const socket = net.createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
  const docRoot = plan.sources[0].repositoryRoot;
  const server = fork(__filename, ['--serve'], { silent: true, env: { ...process.env, HOST: '127.0.0.1', PORT: String(port),
    DOCS_ROOT: docRoot, REPOSITORIES_ROOT: repositoriesRoot || process.env.REPOSITORIES_ROOT || path.dirname(docRoot),
    DITA_SEMANTIC_CACHE_DIR: cache, PUBLIC_ORIGIN: '', DITA_DEMO_MODE: '0' } });
  server.stderr.pipe(process.stderr); server.stdout.resume();
  const closed = once(server, 'exit'); let launcher;
  try {
    await Promise.race([once(server, 'message'), closed.then(([code]) => { throw Error('工作台已退出：' + code); })]);
    launcher = await chromium.launchServer({ headless: true, executablePath: process.env.DITA_CHROMIUM_EXECUTABLE || undefined });
    const browser = await chromium.connect(launcher.wsEndpoint());
    const page = await browser.newPage({ acceptDownloads: true });
    await page.goto('http://127.0.0.1:' + port);
    return await measure(page, [server.pid, launcher.process().pid], plan, file, path.join(cache, 'benchmark.zip'));
  } finally {
    try { await launcher?.close(); }
    finally { if (server.exitCode == null && server.signalCode == null) server.kill(); await closed; }
  }
}
async function runPlan(file, { changeFixture, repositoriesRoot } = {}) {
  const plan = normalizePlan(JSON.parse(await fs.readFile(file, 'utf8')));
  if (!plan.sources.length) throw Error('发布方案没有手册来源');
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-plan-benchmark-'));
  try {
    const passes = plan.semantic ? ['cold', 'warm'] : ['cold'];
    if (changeFixture) passes.push('changed');
    for (const pass of passes) {
      if (pass === 'changed') await changeFixture();
      const stats = await benchmark(path.resolve(file), plan, cache, repositoriesRoot);
      console.log(JSON.stringify({ pass, model: plan.model, sdkVersion: plan.sdkVersion, platform: process.platform, ...stats }));
    }
  } finally { await fs.rm(cache, { recursive: true, force: true }); }
}
async function main() {
  if (process.argv.length !== 3) throw Error('用法：node scripts/benchmark-knowledge-plan.js <本机知识库发布方案.json>');
  await runPlan(process.argv[2]);
}

if (require.main !== module) module.exports = { runPlan };
else if (process.argv[2] === '--serve' && process.send) {
  const { server } = require('../server');
  process.once('disconnect', () => { server.close(); server.closeAllConnections(); });
  server.listen(Number(process.env.PORT), '127.0.0.1', () => process.send('ready'));
} else main().catch(cause => { console.error(cause.message); process.exitCode = 1; });
