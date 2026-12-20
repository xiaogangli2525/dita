'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const core = require('../public/ai/ai-edit-core');
const store = require('../public/document-store');
const source = '<?xml version="1.0" encoding="UTF-8"?>\r\n<!DOCTYPE topic PUBLIC "-//OASIS//DTD DITA Topic//EN" "topic.dtd">\r\n<topic id="http"><title>HTTP</title><body><p product="ML307R">发送 <b>请求</b> &amp; 检查返回值。<fn id="note">MN318: 保留。</fn></p><p>其他型号原文</p></body></topic>';
const scopeOf = (xml = source) => { const p = core.inspect(xml).find(n => n.kind === 'p'); return core.target(xml, p.start, p.end); };

test('AI text patches preserve source structure, conditions, references, entities outside edits and other models', () => {
  const scope = scopeOf(); assert.deepEqual(scope.conditions, ['product=ML307R']);
  const result = core.applyResult(scope, { summary: '表达更明确', questions: [], edits: [{ id: scope.parts[0].id, before: '发送 ', after: '发起 ' }] });
  assert.equal(result.content, source.replace('发送 ', '发起 ')); assert.equal(result.changes.length, 1);
  assert.ok(Object.isFrozen(scope.parts)); assert.ok(Object.isFrozen(scope.parts[0]));
});
test('AI subrange edits retain surrounding text and escape markup as literal text', () => {
  const start = source.indexOf('检查'), scope = core.target(source, start, start + 2);
  const result = core.applyResult(scope, { summary: '', questions: [], edits: [{ id: 't0', before: '检查', after: '<核对>&' }] });
  assert.equal(result.content, source.replace('检查', '&lt;核对&gt;&amp;'));
  assert.throws(() => core.target(source, source.indexOf('&amp;') + 1, source.indexOf('&amp;') + 3), /实体/);
});
test('AI refuses stale, repeated and malformed edits; valid partial work can accompany questions', () => {
  const scope = scopeOf(), edit = { id: 't0', before: scope.parts[0].text, after: '发起 ' };
  for (const result of [null, { summary: '', questions: [], edits: [{ ...edit, id: 't99' }] }, { summary: '', questions: [], edits: [edit, edit] }, { summary: '', questions: [], edits: [{ ...edit, before: '过期' }] }, { summary: '', questions: [1], edits: [] }]) assert.throws(() => core.applyResult(scope, result));
  assert.equal(core.applyResult(scope, { summary: '缺少正确值', questions: ['正确值是多少？'], edits: [] }).content, source);
  const partial = core.applyResult(scope, { summary: '先润色', questions: ['正确值是多少？'], edits: [edit] });
  assert.equal(partial.content, source.replace('发送 ', '发起 ')); assert.equal(partial.questions.length, 1);
});
test('AI refuses maps, reused content, revisions, oversized input and invalid XML output', () => {
  for (const xml of ['<map><title>x</title></map>', '<topic><title>x</title><body><p conref="a.dita#t/p">x</p></body></topic>', '<topic><title>x</title><body><p><?oxy_insert_start?>x<?oxy_insert_end?></p></body></topic>']) {
    const start = xml.indexOf('<p'); assert.throws(() => core.target(xml, start >= 0 ? start : 0, xml.length - 1));
  }
  assert.throws(() => core.inspect('x'.repeat(core.LIMITS.source + 1)), /过大/);
  const scope = scopeOf(); assert.throws(() => core.applyResult(scope, { summary: '', questions: [], edits: [{ id: 't0', before: scope.parts[0].text, after: '\0' }] }), /XML/);
  const xml = '<topic><title>T</title><body><codeblock><![CDATA[AT+HTTP]]></codeblock></body></topic>';
  const block = core.inspect(xml).find(n => n.kind === 'codeblock'), code = core.target(xml, block.start, block.end);
  assert.throws(() => core.applyResult(code, { summary: '', questions: [], edits: [{ id: 't0', before: 'AT+HTTP', after: ']]>' }] }), /CDATA/);
});
test('AI lookup exposes duplicate candidates for user selection and includes Chinese keywords', () => {
  const xml = '<topic><title>HTTP</title><body><p>请求超时</p><p>请求超时</p><p>MQTT 连接</p></body></topic>';
  const results = core.candidates(xml, '测试反馈请求超时描述不清楚'); assert.equal(results.length, 2); assert.notEqual(results[0].start, results[1].start);
});
test('AI proposal uses captured working buffer, supports undo and refuses newer edits or workspace changes', () => {
  const file = store.createDocument({ path: 'http.dita', content: source }), captured = store.snapshotDocument(file);
  const proposal = store.createProposal({ file: captured, workspaceToken: 'old', content: source.replace('发送', '发起'), instruction: '润色' }, () => {});
  store.editDocument(file, source.replace('HTTP', 'HTTP 新增'));
  assert.throws(() => store.applyProposal(proposal, { file, workspaceToken: 'old' }, () => {}, store.editDocument), /变化/);
  store.travelHistory(file, 'undo'); assert.throws(() => store.applyProposal(proposal, { file, workspaceToken: 'new' }, () => {}, store.editDocument), /变化/);
  store.applyProposal(proposal, { file, workspaceToken: 'old' }, () => {}, store.editDocument); assert.equal(file.disk, source);
  store.travelHistory(file, 'undo'); assert.equal(file.current, source);
});
test('chat-first document scope can revise multiple paragraphs while keeping per-fragment conditions and source bytes', () => {
  const scope = core.documentTarget(source, '发送请求');
  const selected = scope.parts.find(p => p.text === '发送 '), other = scope.parts.find(p => p.text === '其他型号原文');
  assert.deepEqual(selected.conditions, ['product=ML307R']);
  const updated = core.applyResult(scope, { summary: '', questions: [], edits: [{ id: selected.id, before: selected.text, after: '发起 ' }, { id: other.id, before: other.text, after: '其他型号说明' }] });
  assert.equal(updated.content, source.replace('发送 ', '发起 ').replace('其他型号原文','其他型号说明'));
});
test('document context is bounded, marks partial content and does not expose reused fragments as editable', () => {
  const xml = '<topic><title>T</title><body><p conref="other.dita#t/p">不可修改</p>' + '<p>普通说明</p>'.repeat(100) + '</body></topic>';
  const scope = core.documentTarget(xml, '普通说明'); assert.ok(scope.truncated); assert.ok(scope.parts.length <= core.LIMITS.edits);
  assert.ok(scope.text.length <= core.LIMITS.text); assert.doesNotMatch(scope.text, /不可修改/);
});
test('review highlights technical value, unit, model and command changes without treating them as verified facts', () => {
  const xml = '<topic><title>T</title><body><p>ML307R 支持 AT+HTTP，默认30秒。</p></body></topic>', scope = core.documentTarget(xml);
  const part = scope.parts.find(p=>p.text.includes('ML307R'));
  const result = core.applyResult(scope, { summary: '', questions: [], edits: [{id:part.id,before:part.text,after:'MN318 不支持 AT+HTTPS，默认60毫秒。'}] });
  assert.deepEqual(result.changes[0].reviewFlags, ['AT 命令变化','型号名称变化','数值或范围变化','单位变化','能力或约束措辞变化']);
});
test('document and selection context retain inline model conditions rather than flattening them to their paragraph', () => {
  const xml = '<topic><title>T</title><body><p>通用：<ph product="ML307R"><b audience="developer">30秒</b></ph></p></body></topic>';
  const part = core.documentTarget(xml).parts.find(p=>p.text==='30秒');
  assert.deepEqual(part.conditions,['product=ML307R','audience=developer']);
  const selected = core.target(xml,part.start,part.end);assert.deepEqual(selected.parts[0].conditions,part.conditions);
});

test('risk review detects changed APIs, outcomes, negation and inequalities', () => {
  for (const [before,after] of [['cm_ftp_open','cm_ftp_close'],['返回成功','返回失败'],['可同时使用','不可同时使用'],['≥4','≤4']]) {
    const scope = core.documentTarget('<topic><title>' + before + '</title></topic>');
    assert.ok(core.applyResult(scope,{summary:'',questions:[],edits:[{id:'t0',before,after}]}).changes[0].reviewFlags.length);
  }
});

test('partial review rebinds repeated text by exact offsets after escaping and deletion', () => {
  const scope = core.documentTarget('<topic><title>例</title><body><p>同</p><p>同</p><p>同</p></body></topic>');
  const raw = { summary:'', questions:[], edits: ['','a&b','c'].map((after,i)=>({id:'t'+(i+1),before:'同',after})) };
  const split = core.partition(scope,raw,new Set(['t1','t2']));
  assert.match(split.accepted.content, /a&amp;b<\/p><p>同/);
  assert.equal(split.remaining.edits[0].id,'t2');
  assert.equal(split.result.content,core.applyResult(scope,raw).content);
});

test('real HTTP manual ranks definitions and quantity evidence above incidental references', async () => {
  const fs = require('node:fs'), dir = require('node:path').join(__dirname, '../examples/http_httpsusermanual/topics');
  const files = fs.readdirSync(dir).filter(path => path.endsWith('.dita')).map(path => ({path,current:fs.readFileSync(dir+'/'+path,'utf8')}));
  const context = require('../public/ai/ai-context').createContext({manual:{scopePath:()=>'',capture:()=>({files})}});
  for (const query of ['AT+MHTTPCREATE','能同时建几个连接','HTTP能同时建几个连接','改一下HTTP实例数量的说明']) {
    const first = (await context.locate('manual',query,'')).chapters[0];
    assert.equal(first.path,'r_at_mhttpcreate.dita', query);
    assert.match(first.title,/创建HTTP实例/);
    if (!query.startsWith('AT+')) assert.match(first.text,/最多可同时建立/);
  }
});

test('OpenCPU generic API chapters and usage guides follow the requested intent', async () => {
  const files = [['a.dita','应用指导'],['b.dita','API说明']].map(([path,title])=>({
    path,current:'<topic><title>'+title+'</title><body><p>使用cm_ftp_open()连接平台</p></body></topic>'
  }));
  const context = require('../public/ai/ai-context').createContext({manual:{scopePath:()=>'',capture:()=>({files})}});
  assert.equal((await context.locate('manual','cm_ftp_open','')).chapters[0].title,'API说明');
  assert.equal((await context.locate('manual','cm_ftp_open 示例','')).chapters[0].title,'应用指导');
});

test('technical review catches compact units, decimal scales, AT prefixes and hex values', () => {
  function flags(before, after) {
    const scope = core.documentTarget('<topic><title>' + before + '</title></topic>');
    return core.applyResult(scope, { summary: '', questions: [], edits: [{ id: 't0', before, after }] }).changes[0].reviewFlags;
  }
  for (const [before, after] of [['100ms', '100s'], ['2MB', '2Mb'], ['5MHz', '5Hz'], ['10%', '10‰'],
    ['15dBm', '15dB'], ['3.3V', '3.3mV'], ['9600bps', '9600B/s'], ['4μs', '4ms']]) {
    assert.ok(flags(before, after).includes('单位变化'), before);
  }
  for (const [before, after] of [['0xFA', '0xFB'], ['1e-3', '1-3'], ['−5', '5'], ['.25', '25']]) {
    assert.ok(flags(before, after).includes('数值或范围变化'), before);
  }
  assert.ok(flags('AT^SYS', 'AT^SET').includes('AT 命令变化'));
  assert.ok(flags('a!=b', 'a=b').includes('比较条件变化'));
  assert.deepEqual(flags('设置为100ms', '设为 100 ms'), []);
  assert.deepEqual(flags('status items', 'items status'), []);
});

test('technical review sees model suffixes, AT commands, APIs and units outside the editable fragment', () => {
  for (const [body, before, after, flag] of [
    ['仅 ML307G 支持', 'G', 'N', '型号名称变化'],
    ['AT+MHTTP<b>REQUEST</b> 查询', 'REQUEST', 'READ', 'AT 命令变化'],
    ['AT+MHTTP<ph><![CDATA[CFG]]></ph>', 'CFG', 'ACT', 'AT 命令变化'],
    ['调用 cm_uart_<i>open</i>', 'open', 'close', '接口或标识符变化'],
    ['超时 100&#x6d;s', '&#x6d;', 'µ', '单位变化'],
    ['AT+MHTTPACT?', '?', '', 'AT 命令变化'],
    ['使用 HTTPS 协议', 'HTTPS', 'HTTP', '协议或接口类型变化'],
    ['UART 接口', 'UART', 'SPI', '协议或接口类型变化'],
  ]) {
    const source = '<topic><title>' + body + '</title></topic>', start = source.indexOf(before);
    const scope = core.target(source, start, start + before.length);
    const result = core.applyResult(scope, { summary: '', questions: [], edits: [{ id: 't0', before: scope.text, after }] });
    assert.ok(result.changes[0].reviewFlags.includes(flag), body);
    assert.equal(result.content, source.slice(0, start) + after + source.slice(start + before.length));
  }
});

test('context checks stay local to each edit, including after partial acceptance', () => {
  const source = '<topic><title>ML307</title><body><p>G</p><p>ML307<b>R</b> 操作说明</p></body></topic>';
  const scope = core.documentTarget(source);
  const raw = { summary: '', questions: [], edits: [
    { id: 't1', before: 'G', after: 'N' }, { id: 't3', before: 'R', after: 'G' }, { id: 't4', before: ' 操作说明', after: ' 操作指南' },
  ] };
  const result = core.applyResult(scope, raw);
  assert.deepEqual(result.changes.map(change => change.reviewFlags), [[], ['型号名称变化'], []]);
  const split = core.partition(scope, raw, new Set(['t4']));
  assert.deepEqual(split.result.changes.map(change => change.reviewFlags), [[], ['型号名称变化']]);
});

test('new commands assembled by separate edits still need review without presenting a neighbour as original', () => {
  const scope = core.documentTarget('<topic><title>发出<b>请求</b></title></topic>');
  const result = core.applyResult(scope, { summary: '', questions: [], edits: [
    { id: 't1', before: '请求', after: 'HTTP' }, { id: 't0', before: '发出', after: 'AT+' },
  ] });
  for (const change of result.changes) {
    assert.ok(change.reviewFlags.includes('AT 命令变化'));
    assert.equal(change.reviewContext, undefined);
  }
});
