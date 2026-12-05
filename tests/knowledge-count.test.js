'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const search = require('../public/knowledge/knowledge-search');
const { rank } = require('../public/knowledge/knowledge-ranking');
const entry = require('./fixtures/kb-count-entry.json');
const records = [
  { title: 'SDK 支持 UART', text: '接口支持说明', anchor: 'a', manualId: 'guide' },
  { ...entry, manualId: 'resources', mode: 'OC', module: '资源' }
];

test('count requests return the exact row in both shared and embedded search', () => {
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    const index = engine.build(records);
    for (const [i, name] of ['串口', 'GPIO', 'SPI', 'IIC', 'PWM'].entries()) {
      for (const query of ['支持多少' + name, name + '有几路', '有几个' + name, name + '最多几组', name + '数量']) {
        const [hit] = engine.search(records, index, query, '', 1);
        const row = entry.structure.units[i];
        assert.equal(hit.position, 1, query);
        assert.equal(hit.chunk.unitId, row.id);
        assert.equal(hit.chunk.sourceAnchor, row.sourceAnchor);
        assert.ok(hit.excerpt.includes(row.text));
        if (i === 0) assert.match(hit.excerpt, /含日志专用口/);
      }
    }
    assert.equal(engine.search(records, index, 'I²C 有几路？')[0].chunk.unitId, 'b-IIC');
    for (const q of ['串口波特率是多少', 'UART 是否支持流控', '哪些串口可同时使用', '有几路串口能同时使用',
      'UART1数量', 'SPI和UART数量', 'cm_uart_open', 'AT+UART', '错误码 -17']) {
      assert.ok(engine.search(records, index, q).every(hit => !hit.chunk), q);
    }
    for (const [manual, filters] of [['guide', {}], ['', { mode: 'AT' }], ['', { module: '其他' }]]) {
      assert.ok(engine.search(records, index, '支持多少串口', manual, 10, filters).every(hit => hit.position !== 1));
    }
  }
});

test('hybrid retrieval retains lexical row evidence even when another row scores higher', () => {
  const engine = search.createSearchEngine(), query = '支持多少串口';
  const hits = engine.search(records, engine.build(records), query);
  const chunks = [{ position: 1, unitId: 'b-SPI', text: 'SPI' }];
  const [first] = rank(records, chunks, () => 0.9, query, hits);
  assert.equal(first.chunk.unitId, 'b-UART');
  assert.match(first.excerpt, /日志专用口/);
  assert.equal(rank(records, chunks, () => 0.9, query, hits, { semanticOnly: true })[0].chunk.unitId, 'b-SPI');
});

test('never borrow quantities across rows or promote stale table data', () => {
  const engine = search.createSearchEngine();
  const rows = structuredClone(records);
  const unit = rows[1].structure.units[0];
  unit.text = '类型：UART\n说明：参见 SPI';
  const index = engine.build(rows);
  assert.ok(engine.search(rows, index, '串口数量').every(hit => !hit.chunk));
  unit.text = '类型：UART\n最大组数：99';
  assert.throws(() => engine.search(rows, index, '串口数量'), /结构块无效/);
});
