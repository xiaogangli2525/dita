'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createHash } = require('node:crypto'), { spawnSync } = require('node:child_process');
const { evaluate, prepare, corpus, defaultDirectory } = require('../scripts/ai-acceptance');
const { createAiProvider } = require('../lib/ai-provider');
const { options } = require('../scripts/check-ai');
const env = { DITA_AI_BASE_URL: 'https://model.example.test/v1', DITA_AI_MODEL: 'acceptance-simulator', DITA_AI_API_KEY: 'acceptance-test-secret' };

function fixtureProvider() {
  const prompts = new Map(), sent = [];
  for (const spec of corpus.cases) for (const [index, turn] of (spec.turns || []).entries()) prompts.set(turn.instruction, { spec, index });
  const provider = createAiProvider({ env, fetchImpl: async (_url, options) => {
    const input = JSON.parse(JSON.parse(options.body).messages[1].content); sent.push(input);
    let answer;
    if (input.task === 'scan') {
      const exceeds = input.phase === 'parameter' && /,(181|61)$/.test(input.evidence.at(-1).text);
      answer = { findings: input.phase === 'cross' || exceeds ? [{ category: 'technical', summary: '同条件范围不一致', suggestion: '请研发核对范围',
        evidence: input.evidence.map(item => ({ id: item.id, quote: item.text })) }] : [] };
    } else {
      const { spec, index } = prompts.get(input.instruction), turn = spec.turns[index];
      if (spec.id === 'continued-note' && index === 1) {
        assert.equal(input.conversation.instructions.length, 1);
        assert.ok(input.conversation.previousResult.edits.some(edit => edit.after.includes('SSL相关参数设置')));
      }
      const edits = input.document.parts.flatMap(part => {
        let after = part.text;
        for (const [before, value] of turn.replacements) after = after.replace(before, () => value);
        return after === part.text ? [] : [{ id: part.id, before: part.text, after }];
      });
      answer = { summary: '验收模拟返回', questions: spec.kind === 'clarify' ? ['请提供研发核实的正确数值。'] : [], edits,
        ...(spec.kind === 'blocked' ? { blockedReason: '当前接口仅支持文字修订，不能新增章节或修改 Map。' } : {}) };
    }
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '<think>模拟格式兼容性</think>\n\x60\x60\x60json\n' + JSON.stringify(answer) + '\n\x60\x60\x60' } }] }));
  } });
  return { provider, sent };
}

test('real HTTP acceptance preflight prepares all cases without calling a model or writing source', async () => {
  const before = new Map([...new Set(corpus.cases.map(item => item.path))].map(name => [name, createHash('sha256').update(fs.readFileSync(path.join(defaultDirectory, name))).digest('hex')]));
  const report = await evaluate();
  assert.equal(report.ready, 17); assert.equal(report.failed, 0); assert.equal(report.passed, 0); assert.equal(report.requests, 0); assert.equal(report.modelExecuted, false);
  assert.equal(prepare(corpus.cases.find(item => item.kind === 'guard')).guarded, true);
  for (const [name, hash] of before) assert.equal(createHash('sha256').update(fs.readFileSync(path.join(defaultDirectory, name))).digest('hex'), hash);
  assert.equal(fs.existsSync(path.join(defaultDirectory, 'acceptance-variant')), false);
});

test('the acceptance harness checks every real-source case through the compatible provider and cumulative conversation', async () => {
  const { provider, sent } = fixtureProvider();
  const report = await evaluate({ provider, live: true });
  assert.equal(report.failed, 0, JSON.stringify(report.cases.filter(item => item.status === 'fail')));
  assert.equal(report.passed, 17); assert.equal(report.requests, 17); assert.equal(sent.length, 17);
  assert.equal(report.manualReviewRequired, true); assert.equal(report.model, 'acceptance-simulator');
  assert.doesNotMatch(JSON.stringify(report), /acceptance-test-secret/);
});

test('semantic failures remain failures and do not hide the remaining acceptance cases', async () => {
  const { provider } = fixtureProvider(); let calls = 0;
  const original = provider.generate;
  provider.generate = (...args) => ++calls <= 2 ? Promise.resolve({ summary: '未执行修改', questions: [], edits: [] }) : original(...args);
  const report = await evaluate({ provider, live: true });
  assert.equal(report.failed, 2); assert.equal(report.passed, 15); assert.equal(report.notRun, 0); assert.equal(report.stopped, false);
});

test('repeated adapter failures stop requests and cannot leak credentials or raw upstream errors', async () => {
  const provider = { configuration: () => ({ available: true, model: 'broken' }), generate() { throw Object.assign(Error('authorization: Bearer secret-key; raw body'), { status: 502 }); } };
  const report = await evaluate({ provider, live: true });
  assert.equal(report.requests, 2); assert.equal(report.failed, 2); assert.equal(report.notRun, 15); assert.equal(report.stopped, true);
  assert.doesNotMatch(JSON.stringify(report), /secret-key|authorization|raw body/);
});

test('invalid or changed fixture locations fail before any model call', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dita-ai-acceptance-')); t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  fs.mkdirSync(path.join(directory, 'docs')); fs.writeFileSync(path.join(directory, 'outside.dita'), '<topic><title>Outside</title></topic>');
  assert.throws(() => prepare({ ...corpus.cases[0], path: '../outside.dita' }, path.join(directory, 'docs')), /文档库/);
  assert.throws(() => prepare({ ...corpus.cases[0], anchor: '已不存在的内容' }), /锚点/);
  const report = await evaluate({ cases: [{ ...corpus.cases[0], anchor: '已不存在的内容' }], provider: { configuration: () => ({ available: true }), generate() { assert.fail('must not call model'); } }, live: true });
  assert.equal(report.failed, 1); assert.equal(report.requests, 0);
  assert.throws(() => options(['--case', 'unknown']), /未知/); assert.throws(() => options(['--docs']), /缺少/); assert.throws(() => options(['--key', 'secret']), /不支持/);
});

test('live CLI cannot report success when a real connection is missing', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dita-ai-cli-')); t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  const result = spawnSync(process.execPath, ['scripts/check-ai.js', '--live', '--case', 'ssl-note', '--json'], { cwd: path.join(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, DITA_AI_CONFIG_FILE: path.join(directory, 'missing.json'), DITA_AI_BASE_URL: '', DITA_AI_MODEL: '', DITA_AI_API_KEY: '' } });
  assert.equal(result.status, 2); const report = JSON.parse(result.stdout);
  assert.equal(report.status, 'blocked'); assert.equal(report.modelExecuted, false); assert.equal(report.requests, 0);
});

test('model scoring excludes local guards, preflight, unattempted cases and provider errors', async () => {
  const { provider } = fixtureProvider();
  assert.equal((await evaluate()).modelChecks.passRate, null);
  const report = await evaluate({ provider, live: true });
  const count = corpus.cases.filter(item => item.kind !== 'guard').length;
  assert.equal(report.modelChecks.scored, count);
  assert.equal(report.modelChecks.passRate, 1);
  provider.generate = () => { throw Error('unavailable'); };
  const failed = await evaluate({ provider, live: true });
  assert.equal(failed.modelChecks.passRate, null);
  assert.equal(failed.modelChecks.requestFailures, 2);
  assert.equal(failed.modelChecks.scored, 0);
});

test('scan scoring requires the actual conflicting values and counts duplicates and false alarms', async () => {
  const { provider } = fixtureProvider();
  const cases = corpus.cases.filter(item => item.kind.startsWith('scan-'));
  const score = async () => (await evaluate({ cases, provider, live: true })).scanChecks;
  assert.deepEqual(await score(), { scored: 6, hits: 3, extra: 0, missed: 0, omitted: 0, precision: 1, recall: 1 });
  const invoke = provider.scan;
  provider.scan = async batch => {
    const result = await invoke(batch);
    if (batch.phase === 'cross') result.findings.push(result.findings[0]);
    if (batch.phase === 'parameter') {
      if (batch.evidence[2].text.endsWith(',181')) result.findings[0].evidence[1].quote = '<conn_timeout>';
      if (batch.evidence[2].text.endsWith(',180')) result.findings.push({ category: 'technical', summary: '误报',
        suggestion: '核对', evidence: batch.evidence.slice(1).map(item => ({ id: item.id, quote: item.text })) });
    }
    return result;
  };
  assert.deepEqual(await score(), { scored: 6, hits: 2, extra: 3, missed: 1, omitted: 0, precision: 0.4, recall: 2 / 3 });
  provider.scan = async () => ({ findings: [], omitted: 1 });
  const invalid = await evaluate({ cases, provider, live: true });
  assert.equal(invalid.failed, 6);
  assert.deepEqual(invalid.scanChecks, { scored: 6, hits: 0, extra: 0, missed: 3, omitted: 6, precision: null, recall: 0 });
  provider.scan = async () => ({ findings: [], failures: ['partial'] });
  assert.deepEqual(await score(), { scored: 0, hits: 0, extra: 0, missed: 0, omitted: 0, precision: null, recall: null });
});
