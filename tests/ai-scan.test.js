'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const core = require('../public/ai/ai-scan-core');
const { createScanStore, mergeResult, findingKey, decisionKey } = require('../public/ai/ai-scan-store');
const { collectDemoFiles } = require('../scripts/demo-workspace');
const { decodeXmlBuffer } = require('../lib/document-files');
const file = (path, current) => ({ path, current });

function progressFixture() {
  const values = new Map();
  const storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) };
  const snapshot = { root: '/docs', branch: 'main', path: 'main.ditamap', content: '<map/>', project: { schema: 1, models: ['M100'] },
    projectContent: null, noteRules: { expectedContent: null }, files: new Map([['a.dita', file('a.dita', '<p>First</p>')], ['b.dita', file('b.dita', '<p>Second</p>')]]) };
  const batches = ['a.dita', 'b.dita'].map((path, index) => ({ phase: 'section', evidence: [{ id: 'e' + index, path, kind: 'p', conditions: [], text: index ? 'Second' : 'First' }] }));
  const result = mergeResult(batches[0], { findings: [{ category: 'wording', summary: 'Clarify first', suggestion: 'Review wording', evidence: [{ id: 'e0', quote: 'First' }] }] });
  const run = { snapshot, batches, profile: 'test-model', outcomes: new Map([[0, { status: 'done', result, error: '' }], [1, { status: 'failed', result: null, error: 'Timeout' }]]) };
  return { storage, run };
}

test('scan progress restores successful and failed batches with validated evidence', () => {
  const { storage, run } = progressFixture();
  createScanStore(storage).save(run);
  const restored = createScanStore(storage).load(run.snapshot, run.batches, run.profile);
  assert.equal(restored.restored, true);
  assert.equal(restored.outcomes.get(0).status, 'done');
  assert.equal(restored.outcomes.get(0).result.findings[0].summary, 'Clarify first');
  assert.equal(restored.outcomes.get(1).status, 'failed');
});

test('scan progress isolates roots, branches, manuals, model settings and conditions', () => {
  const { storage, run } = progressFixture();
  createScanStore(storage).save(run);
  const store = createScanStore(storage);
  for (const changed of [{ root: '/other' }, { branch: 'release' }, { path: 'other.ditamap' },
    { project: { schema: 1, models: ['M200'] } }, { content: '<map product="M100"/>' }, { noteRules: { expectedContent: 'new' } }]) {
    assert.equal(store.load({ ...run.snapshot, ...changed }, run.batches, run.profile).outcomes.size, 0);
  }
  assert.equal(store.load(run.snapshot, run.batches, 'other-model').outcomes.size, 0);
});

test('changed XML invalidates its batches while unchanged files keep their progress', () => {
  const { storage, run } = progressFixture(); createScanStore(storage).save(run);
  const changed = { ...run.snapshot, files: new Map(run.snapshot.files) };
  changed.files.set('a.dita', file('a.dita', '<p outputclass="changed">First</p>'));
  const next = createScanStore(storage).load(changed, run.batches, run.profile);
  assert.equal(next.outcomes.has(0), false);
  assert.equal(next.outcomes.has(1), true);
  assert.equal(next.discarded, 1);
});

test('partial retry unions coverage and never completes an uncovered fragment', () => {
  const batch = { phase: 'section', evidence: ['One', 'Two'].map((text, index) => ({ id: 'e' + index, path: 'a.dita', kind: 'p', conditions: [], text })) };
  const partial = mergeResult(batch, { findings: [], covered: ['e0'], failures: ['Timeout'] });
  assert.equal(partial.failures.length, 1);
  const finished = mergeResult(batch, { findings: [], covered: ['e1'] }, partial);
  assert.deepEqual(finished.covered, ['e0', 'e1']);
  assert.deepEqual(finished.failures, []);
  assert.ok(mergeResult(batch, { findings: [], covered: ['e0'] }).failures.length);
  assert.throws(() => mergeResult(batch, { findings: [], covered: ['foreign'] }), /覆盖/);
});

test('recovered scan batches retain more than one model response of valid findings', () => {
  const evidence = Array.from({ length: 14 }, (_, index) => ({ id: 'e' + index, path: 'a.dita', kind: 'p', conditions: [], text: 'Text ' + index }));
  const result = mergeResult({ phase: 'section', evidence }, { findings: evidence.map(item => ({ category: 'wording', summary: item.text,
    suggestion: 'Review wording', evidence: [{ id: item.id, quote: item.text }] })) });
  assert.equal(result.findings.length, 14);
});

test('distinct issues on shared evidence survive retries and cached progress', () => {
  const { storage, run } = progressFixture();
  const batch = { phase: 'cross', command: 'AT+TEST', evidence: [
    { id: 'e0', path: 'a.dita', kind: 'p', conditions: [], text: '超时单位为秒，默认值为30。' },
    { id: 'e1', path: 'b.dita', kind: 'p', conditions: [], text: '超时单位为毫秒，默认值为60。' }
  ] };
  const findings = [
    { category: 'technical', summary: '超时单位冲突', suggestion: '核对单位', evidence: [{ id: 'e0', quote: '超时单位为秒' }, { id: 'e1', quote: '超时单位为毫秒' }] },
    { category: 'technical', summary: '默认值冲突', suggestion: '核对默认值', evidence: [{ id: 'e0', quote: '默认值为30' }, { id: 'e1', quote: '默认值为60' }] }
  ];
  const result = mergeResult(batch, { findings });
  assert.equal(result.findings.length, 2);
  const retry = { ...findings[0], suggestion: '请研发核实单位', evidence: [...findings[0].evidence].reverse() };
  const combined = mergeResult(batch, { findings: [retry] }, result);
  assert.equal(combined.findings.length, 2, 'reordered evidence and revised advice still identify the same issue');
  assert.equal(combined.findings[0].suggestion, retry.suggestion);
  const another = { ...findings[0], summary: '单位适用型号未说明' };
  assert.notEqual(findingKey(another), findingKey(findings[0]), 'different problems with identical quotes remain independent');
  assert.notEqual(findingKey({ ...findings[0], evidence: findings[1].evidence }), findingKey(findings[0]), 'different quotes remain independent even with identical summaries');
  run.batches = [batch]; run.outcomes = new Map([[0, { status: 'done', result: combined, error: '' }]]);
  createScanStore(storage).save(run);
  const restored = createScanStore(storage).load(run.snapshot, run.batches, run.profile);
  assert.deepEqual(restored.outcomes.get(0).result.findings, combined.findings);
});

test('scan storage failure keeps current-page progress and exposes a warning', t => {
  t.mock.method(console, 'warn', () => {});
  const { run } = progressFixture();
  const store = createScanStore({ getItem() { return null; }, setItem() { throw Error('Quota exceeded'); } });
  store.save(run);
  assert.match(store.warning, /仅保存在本页/);
  assert.equal(store.load(run.snapshot, run.batches, run.profile).outcomes.get(0).status, 'done');
  const corrupt = createScanStore({ getItem() { return '{'; } });
  assert.equal(corrupt.load(run.snapshot, run.batches, run.profile).outcomes.size, 0);
  assert.match(corrupt.warning, /仅保存在本页/);
});

test('a resumable plan retains batches beyond the per-run request budget', () => {
  const records = Array.from({ length: 700 }, (_, index) => ({ commands: [], input: { id: 'e' + index, path: 'a.dita', kind: 'p', conditions: [], text: 'x'.repeat(1500) } }));
  const limited = core.plan(records, false), complete = core.plan(records, false, { all: true });
  assert.ok(limited.skipped > 0);
  assert.equal(complete.skipped, 0);
  assert.deepEqual(complete.batches.slice(0, core.limits.sections), limited.batches);
  assert.equal(complete.batches.length, limited.batches.length + limited.skipped);
});

test('scan evidence retains source identity, inline wording and model conditions', () => {
  const source = '<topic><title>AT+MHTTPREQUEST</title><body><p>单位为<b>秒</b>。</p><p>参数<fn product="ML307R"><div>ML307R：单位为毫秒。</div></fn>说明。</p></body></topic>';
  const map = { source: '<map><topicgroup product="ML307R"><topicref href="a.dita"/></topicgroup><topicref href="a.dita"/></map>', children: [
    { type: 'container', children: [{ type: 'file', path: 'a.dita', sourcePath: '0.0' }] },
    { type: 'file', path: 'a.dita', sourcePath: '1' }
  ] };
  const { records, warnings } = core.collect([file('a.dita', source)], map);
  assert.deepEqual(warnings, []);
  const body = records.find(record => record.input.text === '单位为秒。');
  const footnote = records.find(record => record.input.kind === 'fn');
  assert.equal(body.xmlPath, '1/0');
  assert.match(source.slice(body.start, body.end), /<b>秒<\/b>/);
  assert.deepEqual(footnote.input.conditions, ['Map 引用（任选其一）=product=ML307R | 无条件', 'product=ML307R']);
  assert.match(footnote.input.text, /^ML307R/);
});

test('real HTTP chapters produce bounded batches and shared-command comparison evidence', () => {
  const files = collectDemoFiles(path.join(__dirname, '../examples/http_httpsusermanual'), 'http_httpsusermanual.ditamap');
  const input = [...files].filter(([name]) => /\.dita$/i.test(name)).map(([name, bytes]) => file(name, decodeXmlBuffer(bytes)));
  const { records } = core.collect(input), { batches, skipped } = core.plan(records, true);
  assert.equal(skipped, 0);
  assert.equal(batches.filter(batch => batch.phase === 'section').flatMap(batch => batch.evidence).length, records.length);
  assert.ok(records.some(record => record.input.kind === 'fn'));
  for (const batch of batches) core.validateBatch(batch);
  const parameters = batches.filter(batch => batch.phase === 'parameter' && batch.command === 'AT+MHTTPCFG');
  const group = option => parameters.find(batch => batch.evidence.some(item => item.text.startsWith('AT+MHTTPCFG="' + option + '"'))).evidence;
  const timeout = group('timeout'), header = group('header');
  for (const name of ['conn_timeout', 'rsp_timeout', 'input_timeout']) {
    assert.ok(timeout.some(item => item.text.startsWith('<' + name + '>') && item.text.includes('默认值')));
  }
  assert.ok(timeout.some(item => item.kind === 'fn' && item.text.includes('不支持<input_timeout>')));
  assert.ok(header.some(item => item.text.startsWith('<header_len>通用报头长度')));
  assert.ok(header.some(item => item.text.includes('Connection: close')));
  assert.ok(header.every(item => !/conn_timeout|chunked_mode|cache_length/.test(item.text)));
  const matching = batches.filter(batch => batch.phase === 'cross' && batch.command === 'AT+MHTTPCFG');
  const expected = records.filter(record => record.commands.includes('AT+MHTTPCFG')).map(record => record.input.id);
  assert.ok(expected.length > core.limits.items);
  const about = records.filter(record => record.input.path.endsWith('/g_about_the_document.dita') && record.commands.includes('AT+MHTTPCFG'));
  assert.ok(about.length && about.every(record => record.input.text.includes('AT+MHTTPCFG')));
  assert.ok(records.some(record => record.input.path.endsWith('/r_at_mhttpcfg.dita') &&
    record.input.text.includes('设置命令（超时时间设置）') && record.commands.includes('AT+MHTTPCFG')));
  assert.deepEqual(new Set(matching.flatMap(batch => batch.evidence.map(item => item.id))), new Set(expected));
  for (const batch of matching) {
    const indices = batch.evidence.map(item => expected.indexOf(item.id));
    assert.deepEqual(indices, [...indices].sort((a, b) => a - b));
  }
  const compare = matching[0];
  assert.ok(compare.evidence.some(item => item.path.endsWith('/r_at_mhttpcfg.dita')));
  assert.ok(compare.evidence.some(item => item.path.endsWith('/r_http_example.dita')));
});

test('scan result requires literal quotes, valid IDs and multiple origins for cross comparisons', () => {
  const batch = core.validateBatch({ phase: 'cross', command: 'AT+MHTTPCFG', evidence: [
    { id: 'e0', path: 'a.dita', kind: 'p', conditions: [], text: '超时单位为秒' },
    { id: 'e1', path: 'b.dita', kind: 'p', conditions: ['product=MN318'], text: '超时示例使用毫秒' }
  ] });
  const item = { category: 'technical', summary: '单位待核对', suggestion: '确认适用型号及单位', evidence: [{ id: 'e0', quote: '单位为秒' }, { id: 'e1', quote: '使用毫秒' }] };
  const result = core.validateFindings({ findings: [item,
    { ...item, evidence: [item.evidence[0], { id: 'e1', quote: '不存在的引文' }] },
    { ...item, evidence: [item.evidence[0], { id: 'e100', quote: '使用毫秒' }] },
    { ...item, category: 'wording', evidence: [item.evidence[0]] }] }, batch);
  assert.deepEqual(result, { findings: [item], omitted: 3 });
  assert.throws(() => core.validateBatch({ ...batch, evidence: [batch.evidence[0], batch.evidence[0]] }), { status: 400 });
});

test('scan evidence follows unchanged text after an insertion and rejects changed scope or ambiguous duplicates', () => {
  const source = '<topic><title>T</title><body><p>待修改的正文</p><p product="ML307R">参数说明</p><p>重复文字</p><p>重复文字</p></body></topic>';
  const document = file('a.dita', source);
  const { records } = core.collect([document]);
  const find = text => records.find(record => record.input.text === text);
  const next = source.replace('待修改的正文', '重新编写的一段正文');
  const unchanged = core.rebase(document, next, records);
  assert.equal(unchanged.has(find('待修改的正文').input.id), false);
  assert.equal(unchanged.get(find('参数说明').input.id).start, next.indexOf('参数说明'));
  const changedScope = next.replace('ML307R', 'MN318').replace('<p>重复文字</p>', '');
  const changed = core.rebase(document, changedScope, records);
  assert.equal(changed.has(find('参数说明').input.id), false);
  assert.equal(changed.has(find('重复文字').input.id), false);
});

test('adding a paragraph in the introduction retains every unrelated HTTP batch', () => {
  const fs = require('node:fs'), dir = path.join(__dirname,'../examples/http_httpsusermanual/topics');
  const files = fs.readdirSync(dir).filter(name => name.endsWith('.dita')).sort().map(name => file(name,fs.readFileSync(path.join(dir,name),'utf8')));
  const snapshot = {path:'http.ditamap',files:new Map(files.map(item=>[item.path,item]))};
  const plan = () => core.plan(core.collect(files).records,true,{all:true}).batches;
  const batches = plan(), store = createScanStore(null);
  store.save({snapshot, batches, profile:'local', outcomes:new Map(batches.map((_,i)=>[i,{result:{findings:[]}}]))});
  assert.equal(files[0].path,'c_introduction.dita');
  files[0].current = files[0].current.replace('</concept>', '<conbody><p>新增说明。</p></conbody></concept>');
  const next = plan(), restored = store.load(snapshot,next,'local');
  assert.equal(restored.outcomes.size,next.length-1);
  assert.ok(!restored.outcomes.has(0));
  assert.ok(next.filter(b=>b.phase==='section').every(b=>new Set(b.evidence.map(e=>e.path)).size===1));
});

test('OpenCPU section and table parameters are compared with function examples, preserving case', () => {
  const files = [
    file('a.dita','<topic><title>FTP</title><body><section><title>cm_ftp_open()</title><simpletable><strow><stentry>超时30秒</stentry></strow></simpletable></section></body></topic>'),
    file('b.dita','<topic><title>示例</title><body><codeblock>cm_ftp_open() 超时60秒</codeblock></body></topic>')
  ];
  const batch = core.validateBatch(core.plan(core.collect(files).records,true).batches.find(b=>b.phase==='cross'));
  assert.equal(batch.command,'cm_ftp_open');
  assert.ok(batch.evidence.some(e=>e.text==='超时30秒'));
  assert.ok(batch.evidence.some(e=>e.text.includes('超时60秒')));
  assert.throws(()=>core.validateBatch({...batch,command:'cm_ftp_open();'}));
});

test('technical comparisons respect confirmed note rules and refuse to infer a scope from a stale rule', () => {
  const a = file('a.dita','<topic><title>cm_ftp_open</title><body><p>超时<fn>30秒</fn></p></body></topic>');
  const b = file('b.dita','<topic><title>cm_ftp_open</title><body><p product="MR380R">60秒</p></body></topic>');
  const note = require('../public/footnotes-core').listFootnotes(a.current,a.path)[0];
  const rule = {path:a.path,xmlPath:note.xmlPath,expectedNote:note.before,expectedContext:note.context,
    expectedConditions:note.conditions,confirmed:true,decisions:[{scope:'models',models:['ML307G']}]};
  function compare() {
    const {records} = core.collect([a,b],null,{rules:[rule]});
    const batch = core.plan(records,true).batches.find(item=>item.phase==='cross');
    const evidence = batch.evidence.filter(e=>e.text.endsWith('秒')).map(e=>({id:e.id,quote:e.text}));
    return core.validateFindings({findings:[{category:'technical',summary:'超时值',suggestion:'请核对',evidence}]},batch);
  }
  assert.equal(compare().omitted,1);
  rule.decisions[0].models=['MR380R'];
  assert.equal(compare().findings[0].category,'technical');
  rule.expectedNote='outdated';
  assert.equal(compare().findings[0].category,'applicability');
});

test('split scan offsets and unique quotes retain raw XML positions through CRLF, entities, inline styles and CDATA', () => {
  const prefix = 'a'.repeat(1599);
  const source = '<topic><body><codeblock>\r\n' + prefix + '&#x1F680;&amp;\r\n<b>第二行</b><![CDATA[ <x>& ]]>' +
    '\r\n' + 'b'.repeat(1600) + '\n最后一行</codeblock></body></topic>';
  const { records } = core.collect([file('a.dita', source)]);
  assert.equal(records[0].input.text, prefix);
  assert.ok(records[1].input.text.startsWith('🚀&\r\n第二行 <x>&'));
  for (const record of records) {
    assert.ok(record.input.text.length <= core.limits.text);
    assert.ok(record.start < record.end);
  }
  const chunk = core.quoteRange(records[1], '🚀&\r\n第二行 <x>&');
  assert.equal(source.slice(chunk.start, chunk.end), '&#x1F680;&amp;\r\n<b>第二行</b><![CDATA[ <x>&');
  for (const [quote, expected] of [['🚀&', '&#x1F680;&amp;'], ['第二行', '第二行'], ['<x>&', '<x>&']]) {
    const range = core.quoteRange(records[1], quote);
    assert.equal(source.slice(range.start, range.end), expected);
  }
  assert.equal(core.line(source, core.quoteRange(records.at(-1), '最后一行').start), 5);
  assert.deepEqual(core.quoteRange(records[0], 'aa'), { start: records[0].start, end: records[0].end });
});

test('scan evidence selects the matching line in each long example, including after a source rebase', () => {
  const source = '<topic><body><codeblock>\n' + Array.from({ length: 240 }, (_, i) => 'int x' + i + ' = ' + i + ';').join('\n') + '\n</codeblock></body></topic>';
  const doc = file('example.dita', source), { records } = core.collect([doc]);
  assert.deepEqual(records.map(r => core.line(source, r.start)), [2, 115, 215]);
  const next = '\n' + source, shifted = core.rebase(doc, next, records);
  const last = shifted.get(records.at(-1).input.id);
  assert.equal(core.line(next, core.quoteRange(last, 'int x237').start), 240);
});

test('review continues across pages, filtered-out receipts and the end of a scan without jumping to stale evidence', () => {
  const { select } = require('../public/ai/ai-scan-queue');
  const rows = Array.from({ length: 64 }, (_, i) => ({
    key: 'item-' + i, state: i === 0 || i === 55 ? 'pending' : i === 29 ? 'applied' : 'stale', path: 'TCP.dita'
  }));
  const options = { query: '  tcp.DITA ', state: 'all', text: item => item.path, shown: 30, after: 'item-29' };
  const first = select(rows, options);
  assert.equal(first.items[first.next].key, 'item-55');
  assert.equal(first.total, 64);
  assert.equal(first.filtered.length, 64);
  assert.equal(first.filtered.at(-1).key, 'item-63');
  const pending = select(rows, { ...options, state: 'pending' });
  assert.equal(pending.total, 2);
  assert.equal(pending.items[pending.next].key, 'item-55');
  assert.equal(select(rows, { ...options, after: 'item-63' }).next, 0);
  assert.equal(select(rows, { ...options, query: 'HTTP' }).next, -1);
  assert.equal(select(rows, { ...options, state: 'stale' }).next, -1);
});

test('a damaged cached outcome is isolated and incomplete comparisons remain retryable', () => {
  const { storage, run } = progressFixture();
  createScanStore(storage).save(run);
  const read = () => createScanStore(storage).load(run.snapshot, run.batches, run.profile);
  const key = 'dita.ai-scan.v1:' + JSON.stringify([run.snapshot.root, run.snapshot.branch, run.snapshot.path]);
  const saved = JSON.parse(storage.getItem(key));
  saved.outcomes[1] = null;
  storage.setItem(key, JSON.stringify(saved));
  assert.equal(read().outcomes.get(0).status, 'done');
  assert.equal(read().discarded, 1);
  saved.sources = [];
  run.snapshot.files.clear();
  storage.setItem(key, JSON.stringify(saved));
  assert.equal(read().outcomes.size, 0);
  const batch = { phase: 'cross', command: 'AT+TEST', evidence: run.batches.flatMap(b => b.evidence) };
  const partial = mergeResult(batch, { findings: [], covered: ['e0'] });
  assert.equal(partial.failures.length, 1);
  assert.equal(mergeResult(batch, { findings: [], covered: ['e1'] }, partial).failures.length, 1);
  assert.equal(mergeResult(batch, { findings: [] }, partial).failures.length, 0);
});

test('AT command evidence follows visible section titles and explicit commands, without leaking the topic command', () => {
  const files = [
    file('a.dita', '<topic><title>AT+OPEN</title><body><section><title outputclass="AT+FAKE">at+<b>SEND</b></title><p>超时30秒</p><p>AT+CLOSE 超时10秒</p></section><p>默认值1</p></body></topic>'),
    file('b.dita', '<topic><title>示例</title><body><p>AT+SEND 超时60秒</p><p>AT+OPEN 默认值0</p></body></topic>')
  ];
  const { records } = core.collect(files);
  const commands = text => records.find(r => r.input.text === text).commands;
  assert.deepEqual(commands('超时30秒'), ['AT+SEND']);
  assert.deepEqual(commands('AT+CLOSE 超时10秒'), ['AT+CLOSE']);
  assert.deepEqual(commands('默认值1'), ['AT+OPEN']);
  const batches = core.plan(records, true).batches;
  assert.ok(batches.find(b => b.command === 'AT+SEND').evidence.some(e => e.text === '超时30秒'));
  assert.ok(!batches.find(b => b.command === 'AT+OPEN').evidence.some(e => e.text.includes('超时')));
});

test('cross checks refuse unrelated command quotes and ambiguous fragments in multi-command examples', () => {
  const batch = { phase: 'cross', command: 'AT+OPEN', evidence: [
    { id: 'e1', path: 'a.dita', kind: 'p', text: '默认超时30秒', conditions: [] },
    { id: 'e2', path: 'b.dita', kind: 'codeblock', text: 'AT+OPEN 超时60秒，AT+CLOSE 超时10秒', conditions: [] }
  ] };
  const check = quote => core.validateFindings({ findings: [{ category: 'technical', summary: '超时差异', suggestion: '核对超时',
    evidence: [{ id: 'e1', quote: '超时30秒' }, { id: 'e2', quote }] }] }, batch).omitted;
  assert.equal(check('AT+CLOSE 超时10秒'), 1);
  assert.equal(check('超时10秒'), 1);
  assert.equal(check('AT+OPEN 超时60秒'), 0);
  batch.evidence[1].text = 'AT+CLOSE 超时10秒';
  assert.equal(check('超时10秒'), 1);
});

test('technical checks intersect map alternatives, topic product and confirmed note scopes', () => {
  const check = conditions => core.validateFindings({ findings: [{ category: 'technical', summary: '超时差异', suggestion: '核对超时',
    evidence: [{ id: 'e1', quote: '30秒' }, { id: 'e2', quote: '60秒' }] }] }, { phase: 'section', evidence: [
    { id: 'e1', path: 'a.dita', kind: 'p', text: '超时30秒', conditions },
    { id: 'e2', path: 'a.dita', kind: 'p', text: '超时60秒', conditions: ['product=ML307G'] }
  ] }).omitted;
  const map = 'Map 引用（任选其一）=product=ML307G | product=ML307B';
  assert.equal(check([map, 'product=ML307G ML307B', '注脚规则=ML307B']), 1);
  assert.equal(check([map, 'product=ML307G ML307B', '注脚规则=ML307G']), 0);
  assert.equal(check(['Map 引用（任选其一）=product=MR380R | product=ML307B']), 1);
  assert.equal(check(['Map 引用（任选其一）=product=MR380R | 无条件']), 0);
  assert.equal(check(['product=系列A']), 0);
});

test('large commands keep every fragment across resumable, independently verifiable comparison batches', () => {
  const records = Array.from({ length: 190 }, (_, index) => ({ commands: ['AT+SEND'], input: {
    id: 'e' + index, path: index ? 'manual.dita' : 'example.dita', kind: 'p', conditions: [],
    text: 'AT+SEND 超时' + index + '秒' + 'x'.repeat(1500)
  } }));
  const full = core.plan(records, true, { all: true }), limited = core.plan(records, true);
  const batches = full.batches.filter(b => b.phase === 'cross');
  assert.ok(batches.length > core.limits.comparisons);
  assert.equal(limited.skipped, full.batches.length - limited.batches.length);
  assert.deepEqual(full.warnings, []);
  const covered = new Set();
  for (const batch of batches) {
    core.validateBatch(batch);
    assert.ok(batch.evidence.some(x => x.id === 'e0'));
    for (const item of batch.evidence) covered.add(item.id);
  }
  assert.equal(covered.size, records.length);
});

test('the shortest alternative can pair an oversized command and impossible pairs produce a coverage warning', () => {
  const heavy = Array(10).fill('p'.repeat(810));
  const entry = (id, path, conditions) => ({ commands: ['cm_send'], input: { id, path, kind: 'p', conditions, text: 'cm_send 默认值' } });
  const records = [entry('e1', 'a.dita', heavy), entry('e2', 'b.dita', heavy)];
  const plan = () => core.plan(records, true, { all: true });
  assert.equal(plan().batches.filter(b => b.phase === 'cross').length, 0);
  assert.match(plan().warnings.join(' '), /cm_send.*2.*片段/);
  records.push(entry('e3', 'c.dita', []));
  const complete = plan();
  assert.deepEqual(complete.warnings, []);
  const batches = complete.batches.filter(b => b.phase === 'cross');
  assert.equal(batches.length, 2);
  for (const batch of batches) core.validateBatch(batch);
  assert.deepEqual(new Set(batches.flatMap(b => b.evidence.map(x => x.id))), new Set(['e1', 'e2', 'e3']));
});

test('only table headings scope other rows, while an explicit row command stays local', () => {
  const topic = file('a.dita', '<topic><title>概览</title><body>' +
    '<simpletable><sthead><stentry>AT+OPEN</stentry></sthead><strow><stentry>超时</stentry></strow>' +
    '<strow><stentry>调用 AT+CLOSE</stentry></strow><strow><stentry>范围</stentry></strow></simpletable>' +
    '<table><tgroup cols="1"><tbody><row><entry>修订 cm_send</entry></row><row><entry>版本号</entry></row></tbody></tgroup></table>' +
    '</body></topic>');
  const { records } = core.collect([topic]);
  const names = text => records.find(record => record.input.text === text).commands;
  assert.deepEqual(names('超时'), ['AT+OPEN']);
  assert.deepEqual(names('调用 AT+CLOSE'), ['AT+CLOSE']);
  assert.deepEqual(names('范围'), ['AT+OPEN']);
  assert.deepEqual(names('修订 cm_send'), ['cm_send']);
  assert.deepEqual(names('版本号'), []);
});

test('cross-chapter comparisons preserve AT prefix identity from headings through evidence validation', () => {
  for (const prefix of ['^', '%', '+']) {
    const command = 'AT' + prefix + 'TIMEOUT';
    const other = prefix === '+' ? 'AT%TIMEOUT' : 'AT+TIMEOUT';
    const files = [
      file('guide.dita', '<topic><title>' + command + '</title><body><p>超时30秒</p></body></topic>'),
      file('usage.dita', '<topic><title>示例</title><body><p>' + command.toLowerCase() + ' 超时60秒</p><p>' + other + ' 超时90秒</p></body></topic>')
    ];
    const { batches } = core.plan(core.collect(files).records, true);
    const comparisons = batches.filter(b => b.phase === 'cross');
    assert.deepEqual(comparisons.map(b => b.command), [command]);
    const batch = core.validateBatch(comparisons[0]);
    assert.ok(batch.evidence.some(item => item.text === '超时30秒'));
    assert.ok(!batch.evidence.some(item => item.text.includes('90秒')));
    const evidence = batch.evidence.filter(item => item.text.includes('超时')).map(item => ({ id: item.id, quote: item.text }));
    const finding = { category: 'technical', summary: '超时参数待核对', suggestion: '核对时间', evidence };
    assert.deepEqual(core.validateFindings({ findings: [finding] }, batch).findings, [finding]);
    assert.equal(core.validateFindings({ findings: [finding] }, { ...batch, command: other }).omitted, 1);
    assert.throws(() => core.validateBatch({ ...batch, command: command + '=30' }), { status: 400 });
  }
});

test('a single long topic joins AT parameter evidence without allowing unrelated or unsupported reports', () => {
  const entry = (text, index) => ({ commands: ['AT+SET'], input: { id: 'e' + index, path: 'single.dita', kind: 'p', conditions: [], text } });
  const syntax = entry('AT+SET="wait",<ms>', 1), value = entry('<ms>范围 0~500', 2), example = entry('AT+SET="wait",900', 3);
  const parameters = records => core.plan(records, false).batches.filter(item => item.phase === 'parameter');
  assert.equal(parameters([syntax, value, example]).length, 0);
  const [batch] = parameters([syntax, ...Array.from({ length: 60 }, (_, i) => entry('说明', i + 10)), value, example]);
  assert.deepEqual(core.validateBatch(batch).evidence, [syntax.input, value.input, example.input]);
  assert.throws(() => core.validateBatch({ ...batch, command: 'AT+OTHER' }));
  assert.throws(() => core.validateBatch({ ...batch, evidence: [syntax.input, { ...value.input, path: 'other.dita' }] }));
  const finding = { category: 'technical', summary: '示例值超出范围', suggestion: '核实上限',
    evidence: [value, example].map(({ input }) => ({ id: input.id, quote: input.text })) };
  assert.equal(core.validateFindings({ findings: [finding] }, batch).findings.length, 1);
  assert.equal(core.validateFindings({ findings: [{ ...finding, category: 'wording' }] }, batch).findings.length, 0);
  value.input.conditions = ['product=ML307G']; example.input.conditions = ['product=ML307N'];
  assert.equal(core.validateFindings({ findings: [finding] }, batch).findings.length, 0);
  assert.ok(mergeResult(batch, { findings: [], covered: ['e1'] }).failures.length);
});

test('review CSV preserves Chinese, quoted evidence and line breaks without active spreadsheet formulas', () => {
  const { reviewCsv } = require('../public/ai/ai-scan-queue');
  const data = reviewCsv([[1, '中文,"证据"\n次行', '=1+2', '\t@cmd', ' +3', '-4', '\0＝5', 'AT+HTTP']]);
  assert.ok(data.startsWith('\uFEFF"建议编号"'));
  assert.ok(data.endsWith(`\r\n"1","中文,""证据""\n次行","'=1+2","'\t@cmd","' +3","'-4","'＝5","AT+HTTP"\r\n`));
});

test('manual review decisions survive reload only with matching advice and validated source batches', () => {
  const { storage, run } = progressFixture();
  const finding = run.outcomes.get(0).result.findings[0], key = decisionKey(finding);
  const read = (snapshot = run.snapshot) => createScanStore(storage).load(snapshot, run.batches, run.profile).decisions;
  for (const state of ['verified', 'ignored']) {
    createScanStore(storage).save({ ...run, decisions: new Map([[key, state], ['unknown', 'verified']]) });
    assert.deepEqual([...read()], [[key, state]]);
    const files = new Map(run.snapshot.files);
    files.set('b.dita', file('b.dita', 'unrelated'));
    assert.deepEqual([...read({ ...run.snapshot, files })], [[key, state]]);
    files.set('a.dita', file('a.dita', 'revised'));
    assert.equal(read({ ...run.snapshot, files }).size, 0);
    assert.equal(read({ ...run.snapshot, branch: 'other' }).size, 0);
  }
  createScanStore(storage).save({ ...run, decisions: new Map([[key, 'applied']]) });
  assert.equal(read().size, 0);
  finding.suggestion = 'Different advice';
  createScanStore(storage).save({ ...run, decisions: new Map([[key, 'ignored']]) });
  assert.equal(read().size, 0);
});
