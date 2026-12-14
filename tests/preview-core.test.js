'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildMockDom } = require('./visual-harness');

test('image delivery retains child alt text and safe authored dimensions in HTML and Markdown', async () => {
  buildMockDom();
  const core = require('../public/app-core'), path = 'images.dita';
  const content = '<topic id="images"><title>Images</title><body><image href="diagram.svg" width="50%" height="30mm"><alt>图 &amp; 说明</alt></image><image href="unsafe.svg" width="expression(alert(1))" alt="Legacy"/></body></topic>';
  const options = { map: { title: 'M', children: [{ type: 'file', path, title: 'Images' }] }, files: new Map([[path, { path, current: content }]]), title: 'M' };
  const html = await core.exportMapToHtml(options), md = await core.exportMapToMarkdown(options);
  assert.match(html, /alt="图 &amp; 说明" style="max-width:100%;width:50%;height:30mm;"/);
  assert.doesNotMatch(html, /expression\(/); assert.match(md, /!\[图 & 说明\]\(diagram.svg\)/); assert.match(md, /!\[Legacy\]\(unsafe.svg\)/);
});

test('exportMapToMarkdown converts DITA elements to Markdown', async () => {
  const core = require('../public/app-core.js');
  const entries = [{ type: 'file', path: 'topics/test.dita', title: 'Test' }];
  const dita = '<?xml version="1.0"?><topic id="t"><title>Test Topic</title><body>' +
    '<p>Hello <b>bold</b> and <i>italic</i> world</p>' +
    '<ul><li>Item one</li><li>Item two</li></ul>' +
    '<codeblock outputclass="language-c">int main(){return 0;}</codeblock>' +
    '<p>Use <codeph>printf</codeph> function</p>' +
    '<note type="tip">This is a tip</note>' +
    '<image href="img/diagram.png" alt="Diagram"/>' +
    '<dl><dlentry><dt>Key</dt><dd>Value</dd></dlentry></dl>' +
    '<table><tgroup cols="2"><thead><row><entry>A</entry><entry>B</entry></row></thead><tbody><row><entry>1</entry><entry>2</entry></row></tbody></tgroup></table>' +
    '</body></topic>';
  const files = new Map([['topics/test.dita', { path: 'topics/test.dita', current: dita }]]);
  const md = await core.exportMapToMarkdown({ map: { title: 'Manual', children: entries }, files, title: 'Manual' });
  assert.ok(md.includes('# Manual'), 'title heading');
  assert.ok(md.includes('## Test Topic'), 'topic heading');
  assert.ok(md.includes('**bold**'), 'bold text');
  assert.ok(md.includes('*italic*'), 'italic text');
  assert.ok(md.includes('- Item one'), 'unordered list');
  assert.ok(md.includes('```c'), 'code block with lang');
  assert.ok(md.includes('`printf`'), 'inline code');
  assert.ok(md.includes('> **Tip:**'), 'note blockquote');
  assert.ok(md.includes('![Diagram]('), 'image');
  assert.ok(md.includes('**Key**'), 'definition list term');
  assert.ok(md.includes('| A | B |'), 'table header');
  assert.ok(md.includes('| 1 | 2 |'), 'table body');
  assert.ok(md.includes('| --- | --- |'), 'table separator');
});


test('exportMapToMarkdown embeds images via loadImageBytes', async () => {
  const core = require('../public/app-core.js');
  const entries = [{ type: 'file', path: 'topics/img.dita', title: 'Img' }];
  const dita = '<?xml version="1.0"?><topic id="t"><title>Img Topic</title><body>' +
    '<image href="pic/photo.png" alt="Photo"/></body></topic>';
  const files = new Map([['topics/img.dita', { path: 'topics/img.dita', current: dita }]]);
  const stubLoader = () => Promise.resolve('data:image/png;base64,STUB');
  const md = await core.exportMapToMarkdown({ map: { title: 'M', children: entries }, files, title: 'M', loadImageBytes: stubLoader });
  assert.ok(md.includes('![Photo](data:image/png;base64,STUB)'), 'image should be embedded as data URI');
});

test('exportMapToMarkdown uses relative paths without loadImageBytes', async () => {
  const core = require('../public/app-core.js');
  const entries = [{ type: 'file', path: 'topics/img.dita', title: 'Img' }];
  const dita = '<?xml version="1.0"?><topic id="t"><title>Img Topic</title><body>' +
    '<image href="pic/photo.png" alt="Photo"/></body></topic>';
  const files = new Map([['topics/img.dita', { path: 'topics/img.dita', current: dita }]]);
  const md = await core.exportMapToMarkdown({ map: { title: 'M', children: entries }, files, title: 'M' });
  assert.ok(md.includes('![Photo](topics/pic/photo.png)'), 'image should use relative path');
  assert.ok(!md.includes('data:image'), 'no data URI when loadImageBytes absent');
});

test('exportMapToHtml embeds images via loadImageBytes', async () => {
  const core = require('../public/app-core.js');
  const entries = [{ type: 'file', path: 'topics/img.dita', title: 'Img' }];
  const dita = '<?xml version="1.0"?><topic id="t"><title>Img Topic</title><body>' +
    '<image href="pic/photo.png" alt="Photo"/></body></topic>';
  const files = new Map([['topics/img.dita', { path: 'topics/img.dita', current: dita }]]);
  const stubLoader = () => Promise.resolve('data:image/png;base64,STUB');
  const html = await core.exportMapToHtml({ map: { title: 'M', children: entries }, files, title: 'M', loadImageBytes: stubLoader });
  assert.ok(html.includes('data:image/png;base64,STUB'), 'html should embed image as data URI');
});


test('HTML and Markdown include full inline footnotes with unique references across Topics', async () => {
  const core = require('../public/app-core');
  buildMockDom();
  const map = { title: 'MQTT', children: [{ type: 'file', path: 'a.dita' }, { type: 'file', path: 'b.dita' }] };
  const files = new Map(['a.dita', 'b.dita'].map((path, i) => [path, { current: '<topic><title>T</title><body><p>Command<fn product="M100">Note ' + i + ' with <b>format</b>.</fn></p></body></topic>' }]));
  const html = await core.exportMapToHtml({ map, files });
  assert.match(html, /href="#fn-1"/); assert.match(html, /id="fn-2"/);
  assert.match(html, /Note 0 with <strong>format<\/strong>/);
  assert.match(html, /适用型号：M100/);
  const md = await core.exportMapToMarkdown({ map, files });
  assert.match(md, /Command\[\^1\]/); assert.match(md, /Command\[\^2\]/);
  assert.match(md, /\[\^1\]: .*Note 0 with \*\*format\*\*/);
  assert.match(md, /\[\^2\]: .*Note 1 with \*\*format\*\*/);
});

test('Markdown preview keeps pipe-led command output and only consumes a matching delimiter row', () => {
  const { renderMarkdownToHtml } = require('../public/delivery/markdown-preview');
  const text = renderMarkdownToHtml('|+HTTP: 0,200\n\n|UART|TX|\n|GPIO|RX|\n\n|A|B|\n|---|');
  for (const literal of ['|+HTTP: 0,200', '|UART|TX|', '|GPIO|RX|', '|A|B|', '|---|']) assert.ok(text.includes(literal));
  assert.doesNotMatch(text, /<table>/);
  const table = renderMarkdownToHtml('|接口|含义|\n|:---|---:|\n|UART|串口\\|串行口|');
  assert.match(table, /<th>接口<\/th><th>含义<\/th>/);
  assert.match(table, /<td>UART<\/td><td>串口\|串行口<\/td>/);
});
