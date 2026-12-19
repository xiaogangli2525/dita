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
    for (const q of ['UART 有几组', '串口一共几路', '模组提供几组串口', '这个模块有多少个串口']) {
      const [first] = engine.search(records, index, q);
      assert.equal(first.chunk.unitId, 'b-UART', q);
      assert.match(first.excerpt, /最大组数：4[\s\S]*引脚复用[\s\S]*日志专用口/);
      assert.equal(first.referenceOnly, false);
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

test('model is a scope constraint and multi-interface counts retain separate rows', () => {
  const engine = search.createSearchEngine(), index = engine.build(records);
  assert.match(engine.scopeQuery('ML307G支持多少串口', 'MR380R').warning, /MR380R.*ML307G/);
  assert.equal(engine.scopeQuery('MR380R与ML307G对比', 'MR380R').query, '');
  assert.equal(engine.scopeQuery('cm_mr380r_init', 'MR380R').query, 'cm_mr380r_init');
  for (const q of ['mr380r的串口一共有几个', 'SPI有几个通道']) {
    assert.ok(engine.search(records, index, engine.scopeQuery(q, 'MR380R').query)[0].chunk);
  }
  const q = 'UART 和 SPI 分别有几路', hits = engine.search(records, index, q);
  for (const list of [hits, rank(records, [], () => 0, q, hits)]) {
    assert.deepEqual(list.slice(0, 2).map(h => h.chunk.unitId), ['b-UART', 'b-SPI']);
  }
});

function codeRecord(title, text, id, kind = 'code') {
  const blocks = require('../public/knowledge/knowledge-structure');
  const data = { kind, section: [], context: [], text, notes: [] };
  const unit = { ...data, id, sourceAnchor: id, fingerprint: blocks.fingerprint(data) };
  return { title, text, anchor: id + '-chapter', manualId: id, structure: blocks.seal(title, text, [unit]) };
}
test('API evidence is tied to the exact prototype, not an adjacent function or comment', () => {
  const rows = [
    codeRecord('API', '/** @return WRONG */\nint cm_read_ex();\n/** @param fd handle\n * @return 8 bytes */\nint cm_read(int fd);\n/** @return OTHER */\nint cm_stop();', 'defs'),
    codeRecord('示例', '// cm_read_ex()\nint len = cm_read(fd);', 'sample')
  ];
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    const index = engine.build(rows);
    const q = 'cm_read() 返回值', hits = engine.search(rows, index, q);
    assert.match(hits[0].excerpt, /cm_read.*\n@return 8 bytes/);
    assert.doesNotMatch(hits[0].excerpt, /OTHER|WRONG/);
    assert.equal(hits[0].chunk.unitId, 'defs');
    assert.match(engine.search(rows, index, 'cm_read 的参数是什么')[0].excerpt, /@param fd/);
    assert.equal(engine.search(rows, index, 'cm_read怎么用')[0].chunk.unitId, 'sample');
    assert.equal(engine.search(rows, index, q, 'sample')[0].referenceOnly, true);
    assert.equal(engine.search(rows, index, 'cm_rea返回值').length, 0);
    const chunks = [{ position: 0, text: 'WRONG', unitId: 'other' }];
    assert.equal(rank(rows, chunks, () => 0.99, q, hits)[0].chunk.unitId, 'defs');
    assert.ok(rank(rows, chunks, () => 0.99, q, hits, { semanticOnly: true })[0].referenceOnly);
  }
});

test('conditions require evidence and reconnect polarity affects ordering', () => {
  const rows = [...records, codeRecord('MQTT', '开启自动重连', 'on'), codeRecord('MQTT', '关闭自动重连', 'off')];
  const engine = search.createSearchEngine(), index = engine.build(rows);
  for (const q of ['UART是否支持流控', '哪些串口可同时使用', 'UART和SPI能同时使用吗']) {
    assert.ok(engine.search(rows, index, q).every(h => h.referenceOnly));
  }
  for (const [q, id] of [['MQTT自动重连', 'on'], ['MQTT不自动重连', 'off']]) {
    const [hit, other] = engine.search(rows, index, q);
    assert.equal(hit.chunk.unitId, id);
    assert.equal(hit.referenceOnly, false);
    assert.ok(other.referenceOnly);
  }
});

test('peripheral counts distinguish specification, usable ports and missing row evidence', () => {
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    const index = engine.build(records);
    const chunks = [{ position: 1, unitId: 'b-SPI', text: 'SPI unrelated quantity' }];
    for (const q of ['有多少个串口可以给业务使用', 'UART有几组可供用户使用', '能用几个串口']) {
      const hits = engine.search(records, index, q);
      for (const list of [hits, rank(records, chunks, () => 0.99, q, hits)]) {
        assert.equal(list[0].chunk.unitId, 'b-UART', q);
        assert.match(list[0].reason, /实际可用数量需另行核实/);
        assert.ok(list.every(hit => hit.referenceOnly), q);
      }
    }
    const q = '支持多少串口';
    const partial = engine.search(records, index, q, 'guide');
    assert.ok(partial.length && partial.every(hit => hit.referenceOnly));
    const full = engine.search(records, index, q);
    const [other] = rank(records, chunks, () => 0.99, q, full, { semanticOnly: true });
    assert.equal(other.referenceOnly, true);
    chunks[0].unitId = 'b-UART';
    assert.equal(rank(records, chunks, () => 0.99, q, full, { semanticOnly: true })[0].referenceOnly, false);
    assert.ok(engine.search(records, index, '有多少个串口可以给业务同时使用').every(hit => hit.chunk?.unitId !== 'b-UART'));
  }
});

test('port evidence follows the full identifier in the sentence before its heading', () => {
  const rows = [
    codeRecord('UART1', 'UART2 支持硬件流控。', 'conflict'),
    codeRecord('UART1', 'UART10 支持硬件流控。', 'prefix'),
    codeRecord('UART1、UART2', '支持硬件流控。', 'ambiguous'),
    codeRecord('UART1', 'UART2 配置如下。支持硬件流控。', 'other-scope'),
    codeRecord('UART1', '支持硬件流控。', 'inherited'),
    codeRecord('UART2', 'UART2 支持硬件流控；UART1 不支持硬件流控。', 'exact')
  ];
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    const index = engine.build(rows);
    for (const query of ['UART1 是否支持硬件流控', '串口１ 是否支持硬件流控']) {
      const hits = engine.search(rows, index, query);
      assert.equal(hits[0].chunk.unitId, 'exact');
      assert.equal(hits[0].excerpt, 'UART1 不支持硬件流控');
      assert.equal(hits[0].referenceOnly, false);
      assert.equal(hits[1].chunk.unitId, 'inherited');
      assert.equal(hits[1].referenceOnly, false);
      const chunks = [{ position: 0, unitId: 'conflict', text: rows[0].text }];
      for (const list of [hits, rank(rows, chunks, () => 0.99, query, hits)]) {
        for (const index of [0, 1, 2, 3]) assert.equal(list.find(hit => hit.position === index)?.referenceOnly, true);
      }
    }
  }
});

test('unverified conditions and questions never outrank a confirmed affirmative or negative statement', () => {
  const query = 'UART1 是否支持硬件流控';
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    for (const text of ['UART1 的硬件流控尚待验证。', 'UART1 支持硬件流控？', 'UART1 的硬件流控尚未确认。', 'UART1 支持硬件流控。此项尚待实测。']) {
      const rows = [codeRecord('UART1', text, 'pending')];
      const [hit] = engine.search(rows, engine.build(rows), query);
      assert.equal(hit.referenceOnly, true, text);
      assert.equal(hit.complete, false);
    }
    for (const statement of ['UART1 不支持硬件流控', 'UART1 支持硬件流控']) {
      const rows = [codeRecord('UART1', 'UART1 是否支持硬件流控？目前待确认。' + statement + '。', 'answer')];
      const [hit] = engine.search(rows, engine.build(rows), query);
      assert.equal(hit.referenceOnly, false);
      assert.equal(hit.excerpt, statement);
    }
  }
});

test('missing documentation and references to other manuals are incomplete evidence', () => {
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    for (const [query, text] of [
      ['UART1 是否支持硬件流控', '本手册未提供 UART1 的硬件流控说明。'],
      ['UART1 是否支持硬件流控', 'UART1 的硬件流控没有说明。'],
      ['UART1 波特率是多少', 'UART1 的波特率请参见芯片手册。'],
      ['UART1 波特率是多少', 'UART1 的波特率详见芯片规格书。'],
      ['UART1 波特率是多少', 'UART1 baud rate is not specified.']
    ]) {
      const rows = [codeRecord('UART1', text, 'reference')];
      const [hit] = engine.search(rows, engine.build(rows), query);
      assert.ok(hit, text);
      assert.equal(hit.referenceOnly, true, text);
      assert.equal(hit.complete, false, text);
    }
    for (const [query, text] of [
      ['UART1 是否支持硬件流控', 'UART1 不支持硬件流控。'],
      ['UART1 是否支持硬件流控', 'UART1 支持硬件流控，配置步骤请参见芯片手册。'],
      ['UART1 波特率是多少', 'UART1 波特率为 115200 bps，详细配置请参见芯片手册。']
    ]) {
      const rows = [codeRecord('UART1', text, 'confirmed')];
      const [hit] = engine.search(rows, engine.build(rows), query);
      assert.equal(hit.referenceOnly, false, text);
      assert.equal(hit.complete, true, text);
    }
  }
});

test('baud-rate evidence requires actual rate values instead of configuration instructions', () => {
  const query = 'UART1 支持哪些波特率';
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    for (const text of ['UART1 的波特率在初始化时设置。', 'UART1 波特率可通过接口设置。', 'UART1 的波特率通过参数配置。', 'UART1 波特率有 3 档。', 'UART1 波特率支持30种。', 'UART1 baud rates: 3 settings.', 'UART1 的波特率有 30 个选择。']) {
      const records = [codeRecord('UART1', text, 'config')];
      const [hit] = engine.search(records, engine.build(records), query);
      assert.equal(hit.complete, false, text);
      assert.equal(hit.referenceOnly, true, text);
    }
    for (const text of ['UART1 波特率支持 9600、115200。', 'UART1 的默认波特率为115200。', 'UART1 supports baud rates of 9600 bps and 115200 bps.', 'UART1 波特率分别为 9600、115200。', 'UART1 波特率有 3 档，分别为 9600、19200、115200。', 'UART1 baud rates are 9600, 115200.', 'UART1 波特率为 9.6 kbps。']) {
      const records = [codeRecord('UART1', text, 'value')];
      const [hit] = engine.search(records, engine.build(records), query);
      assert.equal(hit.complete, true, text);
      assert.equal(hit.referenceOnly, false, text);
    }
  }
});

test('specific UART baud-rate requests require matching rates attached to the baud field', () => {
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    for (const query of ['UART1 是否支持 921600', 'UART1 是否支持 921600 波特率', 'UART1 波特率支持 921.6 kbps 吗']) {
      for (const [text, expected] of [
        ['UART1 默认波特率为 9600。', false],
        ['UART1 波特率在初始化时设置，业务吞吐量为 921600 bps。', false],
        ['UART1 波特率在初始化时设置，业务吞吐量为 8000 bps。', false],
        ['UART1 业务吞吐量 921600 bps。', false],
        ['UART1 波特率有 3 档。', false],
        ['UART1 波特率支持 9600、921600。', true],
        ['UART1 波特率为 921.6 kbps。', true],
        ['UART1 波特率不支持 921600。', true],
        ['UART2 波特率支持 921600。', false]
      ]) {
        const rows = [codeRecord('UART1', text, 'value')];
        const [hit] = engine.search(rows, engine.build(rows), query);
        if (!hit && !expected) continue; // unrelated passages may be omitted altogether
        assert.ok(hit, text);
        assert.equal(hit.complete, expected, query + ' / ' + text);
        assert.equal(hit.referenceOnly, !expected, query + ' / ' + text);
      }
    }
    const rows = [codeRecord('UART1', 'UART1 波特率在初始化时设置，业务吞吐量为 8000 bps。', 'throughput')];
    const [hit] = engine.search(rows, engine.build(rows), 'UART1 支持哪些波特率');
    assert.equal(hit.complete, false);
  }
});

test('baud evidence distinguishes framing conditions, explicit continuous intervals and negative-only lists', () => {
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    const cases = [
      ['UART1', 'UART1 在 8 位数据、1 位停止位时支持 115200。', 'UART1 是否支持 115200', true],
      ['UART1', 'UART1 波特率在 8 位数据、1 位停止位时支持 115200。', 'UART1 是否支持 115200 波特率', true],
      ['UART1 波特率', '8 位数据、1 位停止位时支持 115200。', 'UART1 8 位数据、1 位停止位时是否支持 115200', true],
      ['UART1 波特率', '8 位数据、1 位停止位时支持 115200。', 'UART1 7 位数据、1 位停止位时是否支持 115200', false],
      ['UART1 波特率', '8 位数据、1 位停止位时支持 115200。', 'UART1 8 位数据、1.5 位停止位时是否支持 115200', false],
      ['UART1 波特率 8 位数据、1 位停止位', '支持 115200。', 'UART1 8 位数据、1 位停止位时是否支持 115200', true],
      ['UART1', 'UART1 在 8 位数据、1 位停止位时支持 115200。', 'UART1 是否支持 921600', false],
      ['UART1', 'UART1 波特率允许 9600 至 115200 内任意整数。', 'UART1 是否支持 57600', true],
      ['UART1 波特率', '允许 9600 至 115200 内任意整数。', 'UART1 是否支持 57600', true],
      ['UART1', 'UART1 波特率可设置 9600～115200（任意整数）。', 'UART1 是否支持 57600', true],
      ['UART1', 'UART1 支持 9600 至 115200 内任意整数波特率。', 'UART1 是否支持 57600', true],
      ['UART1', 'UART1 波特率允许 9600 至 115200 内任意整数。', 'UART1 是否支持 115200', true],
      ['UART1', 'UART1 波特率允许 9600 至 115200 内任意整数。', 'UART1 是否支持 57600.5', false],
      ['UART1', 'UART1 波特率允许 9600 至 115200 内任意整数。', 'UART1 是否支持 230400', false],
      ['UART1', 'UART1 波特率范围为 9600 至 115200。', 'UART1 是否支持 57600', false],
      ['UART1', 'UART1 波特率支持 9600、115200 两档。', 'UART1 是否支持 57600', false],
      ['UART1 波特率', '不支持 921600。', 'UART1 支持哪些波特率', false],
      ['UART1', 'UART1 波特率不支持 921600。', 'UART1 支持哪些波特率', false],
      ['UART1', 'UART1 波特率不支持 921600 baud。', 'UART1 支持哪些波特率', false],
      ['UART1', 'UART1 波特率不支持 921600。', 'UART1 是否支持 921600', true],
      ['UART1', 'UART1 波特率不支持 921600，支持 9600、115200。', 'UART1 支持哪些波特率', true],
      ['UART1 波特率', '业务吞吐量支持 57600 bps。', 'UART1 是否支持 57600', false],
      ['UART1', 'UART1 波特率在初始化时设置，业务吞吐量允许 9600 至 115200 内任意整数。', 'UART1 是否支持 57600', false]
    ];
    for (const [title, text, query, complete] of cases) {
      const rows = [codeRecord(title, text, 'baud')];
      const [hit] = engine.search(rows, engine.build(rows), query);
      if (!hit && !complete) continue;
      assert.ok(hit, query + ' / ' + text);
      assert.equal(hit.complete, complete, query + ' / ' + text);
      assert.equal(hit.referenceOnly, !complete, query + ' / ' + text);
      if (complete && text.includes('停止位')) assert.match(hit.excerpt, /8 位数据、1 位停止位/);
    }
  }
});

test('paragraph baud evidence stays within its parameter clause and accepts explicit comma-linked ranges', () => {
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    const cases = [
      ['UART1', 'UART1 波特率为 9600，DMA 缓冲区支持 4096、8192 字节。', 'UART1 是否支持波特率 4096', false],
      ['UART1 波特率', '波特率为 9600，DMA 缓冲区支持 4096、8192 字节。', 'UART1 是否支持 8192', false],
      ['UART1', 'UART1 波特率为 9600，DMA 缓冲区支持 4096、8192 字节。', 'UART1 是否支持 9600', true],
      ['UART1', 'UART1 波特率为 9600，FIFO 长度支持 128、256。', 'UART1 是否支持 128', false],
      ['UART1 波特率', 'DMA 缓冲区支持 4096、8192。', 'UART1 是否支持 4096', false],
      ['UART1', 'UART1 波特率为 9600，FIFO 深度支持 128，支持 256。', 'UART1 是否支持 256', false],
      ['UART1', 'UART1 波特率为 9600，支持 4096、8192 字节。', 'UART1 是否支持 4096', false],
      ['UART1', 'UART1 波特率支持 9600，4096、8192 字节。', 'UART1 是否支持 4096', false],
      ['UART1', 'UART1 波特率支持 9600 至 115200，范围内任意整数均可设置。', 'UART1 是否支持 57600', true],
      ['UART1 波特率', '9600 至 115200，范围内任意整数均可设置。', 'UART1 是否支持 57600', true],
      ['UART1', 'UART1 波特率为 9600 至 115200，此区间内任意整数均可设置。', 'UART1 是否支持 57600.5', false],
      ['UART1', 'UART1 波特率范围为 9600 至 115200，DMA 缓冲区范围内任意整数均可设置。', 'UART1 是否支持 57600', false],
      ['UART1 波特率', 'DMA 缓冲区允许 9600 至 115200，范围内任意整数均可设置。', 'UART1 是否支持 57600', false],
      ['UART1', 'UART1 波特率支持 9600、115200 两档。', 'UART1 是否支持 115200', true],
      ['UART1', 'UART1 波特率不支持 921600，115200。', 'UART1 支持哪些波特率', false],
      ['UART1', 'UART1 波特率不支持 921600, 115200 baud。', 'UART1 支持哪些波特率', false],
      ['UART1', 'UART1 波特率不支持 921600, 115200 baud。', 'UART1 是否支持 115200', true],
      ['UART1', 'UART1 波特率不支持 921600，支持 9600、115200。', 'UART1 支持哪些波特率', true],
      ['UART1', 'UART1 在 8 位数据，1 位停止位时支持 115200。', 'UART1 是否支持 115200', true]
    ];
    for (const [title, text, query, complete] of cases) {
      const rows = [codeRecord(title, text, 'paragraph-baud', 'paragraph')];
      const hits = engine.search(rows, engine.build(rows), query);
      const hit = hits[0];
      if (complete) assert.ok(hit, query + ' / ' + text);
      if (hit) {
        assert.equal(hit.complete, complete, query + ' / ' + text);
        assert.equal(hit.referenceOnly, !complete, query + ' / ' + text);
      }
      // Hybrid retrieval must not promote a high-scoring unrelated paragraph.
      const chunks = [{ position: 0, unitId: 'paragraph-baud', text }];
      if (!complete) assert.ok(rank(rows, chunks, () => 0.99, query, hits).every(item => item.referenceOnly), query + ' / ' + text);
    }
  }
});

test('baud lists resolve shared units and bind separate frame configurations to their own supported rates', () => {
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    const cases = [
      ['UART1 波特率支持 9.6、115.2 kbps。', 'UART1 是否支持 9.6 bps', false],
      ['UART1 波特率支持 9.6、115.2 kbps。', 'UART1 是否支持 9600 bps', true],
      ['UART1 波特率支持 9.6、115.2 kbps。', 'UART1 是否支持 115200 bps', true],
      ['UART1 波特率支持 9.6 kbps、115.2。', 'UART1 是否支持 115200 bps', true],
      ['UART1 波特率支持 9600 bps、115.2 kbps。', 'UART1 是否支持 9600 bps', true],
      ['UART1 波特率支持 9600 bps、115.2 kbps。', 'UART1 是否支持 9600000 bps', false],
      ['UART1 波特率不支持 9.6、115.2 kbps。', 'UART1 支持哪些波特率', false],
      ['UART1 波特率不支持 9.6、115.2 kbps。', 'UART1 是否支持 9600 bps', true],
      ['UART1 波特率支持 9.6 至 115.2 kbps，范围内任意数值均可设置。', 'UART1 是否支持 57600', true],
      ['UART1 7 位数据、1 位停止位时支持 9600，8 位数据、1 位停止位时支持 115200。', 'UART1 是否支持 115200', true],
      ['UART1 7 位数据、1 位停止位时支持 9600、8 位数据、1 位停止位时支持 115200。', 'UART1 8 位数据、1 位停止位时是否支持 115200', true],
      ['UART1 7 位数据、1 位停止位时支持 9600，8 位数据、1 位停止位时支持 115200。', 'UART1 是否支持 9600', true],
      ['UART1 7 位数据、1 位停止位时支持 9600，8 位数据、1 位停止位时支持 115200。', 'UART1 8 位数据、1 位停止位时是否支持 115200', true],
      ['UART1 7 位数据、1 位停止位时支持 9600，8 位数据、1 位停止位时支持 115200。', 'UART1 7 位数据、1 位停止位时是否支持 115200', false],
      ['UART1 7 位数据、1 位停止位时支持 9.6 kbps，8 位数据、2 位停止位时支持 57.6、115.2 kbps。', 'UART1 8 位数据、2 位停止位时是否支持 57600', true],
      ['UART1 7 位数据、1 位停止位时支持 9.6 kbps，8 位数据、2 位停止位时支持 57.6、115.2 kbps。', 'UART1 8 位数据、1 位停止位时是否支持 115200', false],
      ['UART1 波特率为 9600，DMA 缓冲区支持 4096、8192 字节。', 'UART1 是否支持 4096', false]
    ];
    for (const [text, query, complete] of cases) {
      const rows = [codeRecord('UART1', text, 'rates', 'paragraph')];
      const hits = engine.search(rows, engine.build(rows), query);
      const hit = hits[0];
      if (complete) assert.ok(hit, query + ' / ' + text);
      if (hit) {
        assert.equal(hit.complete, complete, query + ' / ' + text);
        assert.equal(hit.referenceOnly, !complete, query + ' / ' + text);
      }
    }
  }
});

test('flow control headings, partial constraints and arbitrary rates stay reference-only', () => {
  const flow = 'UART1 是否支持硬件流控', both = flow + '和波特率 115200';
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    for (const [query, text, complete] of [
      [flow, 'UART1 硬件流控配置章节。', false],
      [flow, 'UART1 支持波特率 115200，硬件流控配置章节。', false],
      [both, 'UART1 支持硬件流控，波特率支持 9600。', false],
      [both, 'UART1 支持硬件流控。UART2 的波特率支持 115200。', false],
      [both, 'UART1 支持硬件流控，波特率支持 115200。', true],
      ['UART1 是否支持任意波特率', 'UART1 波特率支持 115200。', false],
      ['UART1 是否支持硬件和软件流控', 'UART1 支持软件流控。', false],
      [flow, 'UART1 硬件流控：不支持。', true]
    ]) {
      const rows = [codeRecord('UART1', text, 'spec')];
      const [hit] = engine.search(rows, engine.build(rows), query);
      assert.equal(hit?.complete, complete, text);
      assert.equal(hit?.referenceOnly, !complete, text);
    }
  }
});

test('offline and shared search reject stale structured evidence with the same diagnostic', () => {
  for (const engine of [search.createSearchEngine(), vm.runInNewContext(search.runtimeSource())]) {
    const stale = structuredClone(records);
    stale[1].text += '已更新';
    assert.throws(() => engine.search(stale, engine.build(stale), '支持多少串口'), /章节结构与正文不一致/);
  }
});
