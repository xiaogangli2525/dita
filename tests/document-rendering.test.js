'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {createTestApp,buildMockDom} = require('./visual-harness');
const core = require('../public/app-core');
const presentation = require('../public/document-presentation');
test('all preformatted DITA blocks preserve line breaks, inline XML and exact source through Author',()=>{
 for(const name of presentation.preformatted){
  const source=`<?xml version='1.0' encoding='GBK'?>\r\n<topic id='t'><title>T</title><body><${name} id='response' outputclass='sample'>AT+<cmdname id='command'>TEST</cmdname>\r\n  +RESULT: <varname>&lt;value></varname>\r\n\tOK</${name}><p>Keep <filepath id='path'>/etc/config</filepath></p></body></topic>`;
  const app=createTestApp(source);app.updateVisualFromXml(source);const pre=app.dom.visualEditor.querySelector('pre');
  assert.equal(pre.getAttribute('data-dita-source'),name);assert.equal(pre.textContent,'AT+TEST\r\n  +RESULT: <value>\r\n\tOK');
  app.visualToXml();assert.equal(app.state.filesMap.get('topic.dita').current,source);
  pre.querySelectorAll('span').find(n=>n.getAttribute('id')==='command').textContent='UPDATED';app.visualToXml();
  assert.equal(app.state.filesMap.get('topic.dita').current,source.replace('>TEST<','>UPDATED<'));
 }
});
test('note labels and tones are presentation-only, including custom titles and all standard types',()=>{
 for(const [type,label]of Object.entries(presentation.noteTypes)){
  const source=`<topic id='t'><title>T</title><body><note type='${type}' othertype='兼容性' id='n' product='M100'><p>Keep <b>rich</b> text.</p></note></body></topic>`;
  const app=createTestApp(source);app.updateVisualFromXml(source);const note=app.dom.visualEditor.querySelectorAll('div').find(n=>n.getAttribute('data-dita-source')==='note');
  assert.equal(note.getAttribute('data-dita-note-label'),type==='other'?'兼容性':label);app.visualToXml();assert.equal(app.state.filesMap.get('topic.dita').current,source);
 }
});
test('delivery preserves response blocks, CALS column proportions and safe typed-note labels',async()=>{
 buildMockDom();const source='<topic id="t"><title>HTTP</title><body><table><tgroup cols="2"><colspec colname="a" colwidth="3*"/><colspec colname="b" colwidth="7*"/><tbody><row outputclass="has_bgc"><entry>Syntax</entry><entry>Response<msgblock id="response">+HTTP: 0,0\n  OK</msgblock></entry></row></tbody></tgroup></table><note type="other" othertype="&lt;兼容性&gt;"><p>Note body</p></note></body></topic>';
 const input={map:{title:'HTTP',children:[{type:'file',path:'a.dita'}]},files:new Map([['a.dita',{current:source}]])};const html=await core.exportMapToHtml(input);
 assert.match(html,/<colgroup><col style="width:30%"\/><col style="width:70%"\/><\/colgroup>/);
 assert.match(html,/<pre[^>]*>\+HTTP: 0,0\n {2}OK<\/pre>/);assert.match(html,/&lt;兼容性&gt;：/);assert.doesNotMatch(html,/<兼容性>/);
 assert.match(html,/data-dita-outputclass="has_bgc"/);assert.match(html,/class="dita-note"/);
 assert.equal((html.match(/class="dita-note"/g)||[]).length,1);assert.doesNotMatch(html,/<span class="note-icon">|class="dita-note dita-note-/);
 const md=await core.exportMapToMarkdown({...input,files:new Map([['a.dita',{current:'<topic id="t"><title>T</title><body><msgblock>+HTTP: 0,0\n  OK</msgblock></body></topic>'}]])});
 assert.match(md,/```\n\+HTTP: 0,0\n {2}OK\n```/);
});
test('inline emphasis, parameter lists and script markers retain semantics and exact XML',async()=>{
 const source='<topic id="t"><title>T</title><body><p><b>Bold</b><i>Italic</i><u>Under</u> H<sub>2</sub> x<sup>2</sup><q>Quote</q></p><parml><plentry><pt><b>Parameter</b></pt><pd>Description <i>emphasis</i></pd></plentry></parml><dl><dlentry><dt><b>Term</b></dt><dd>Meaning</dd></dlentry></dl></body></topic>';
 const app=createTestApp(source);app.updateVisualFromXml(source);
 assert.equal(app.dom.visualEditor.querySelector('sub').textContent,'2');assert.equal(app.dom.visualEditor.querySelector('sup').textContent,'2');
 const terms=app.dom.visualEditor.querySelectorAll('dt');assert.equal(terms.length,2);assert.ok(terms.every(n=>n.querySelector('span')));
 app.visualToXml();assert.equal(app.state.filesMap.get('topic.dita').current,source);
 const html=await core.exportMapToHtml({map:{title:'T',children:[{type:'file',path:'a.dita'}]},files:new Map([['a.dita',{current:source}]])});
 assert.match(html,/<strong>Bold<\/strong>/);assert.match(html,/<em>Italic<\/em>/);assert.match(html,/<sub>2<\/sub>/);assert.match(html,/<dt><strong>Parameter<\/strong><\/dt>/);
 const md=await core.exportMapToMarkdown({map:{title:'T',children:[{type:'file',path:'a.dita'}]},files:new Map([['a.dita',{current:source}]])});assert.match(md,/\*\*Parameter\*\*/);assert.match(md,/Description \*emphasis\*/);
});

test('Markdown export keeps literal command arguments visible in the HTTP manual', async () => {
  buildMockDom();
  const file = 'examples/http_httpsusermanual/topics/mn326e_xy_topics/g_mn326e_xy_close_instance.dita';
  const source = await require('node:fs/promises').readFile(require('node:path').join(__dirname, '..', file), 'utf8');
  const md = await core.exportMapToMarkdown({
    map: { title: 'HTTP', children: [{ type: 'file', path: file }] }, files: new Map([[file, { current: source }]])
  });
  assert.ok(md.split('\n').includes('| AT+HTTPCLOSE=&lt;id&gt; | OK<br>或ERROR |'));
  const html = core.renderMarkdownToHtml(md);
  assert.match(html, /<td>AT\+HTTPCLOSE=&lt;id&gt;<\/td><td>OK<br>或ERROR<\/td>/);
  assert.doesNotMatch(html, /<id>/);
});

test('delivery preserves external image URLs, including path escapes, query and fragment', async () => {
  buildMockDom();
  const url = 'https://assets.example/draw%2Fnet.svg?version=2&signature=a%2Bb%3D#detail';
  const attribute = url.replace('&', '&amp;');
  const source = '<topic id="t"><title>Image</title><body><p><image href="' + attribute + '"/></p></body></topic>';
  const input = {
    map: { title: 'Image', children: [{ type: 'file', path: 'topics/a.dita' }] },
    files: new Map([['topics/a.dita', { current: source }]]),
    loadImageBytes: () => assert.fail('external URL was treated as a workspace file')
  };
  assert.ok((await core.exportMapToHtml(input)).includes('src="' + attribute + '"'));
  const md = await core.exportMapToMarkdown(input);
  assert.ok(md.includes('![](' + url + ')'));
  assert.ok(core.renderMarkdownToHtml(md).includes('src="' + attribute + '"'));
});

test('compact simpletable blocks, literal angles and pipes keep their cell positions', async () => {
  buildMockDom();
  const body = '<simpletable><sthead><stentry>型号</stentry><stentry>UART1</stentry><stentry>UART2</stentry></sthead>'
    + '<strow><stentry>M</stentry><stentry/><stentry><p><b>A|B</b></p><p>&lt;br&gt;</p></stentry></strow></simpletable>';
  const md = await core.exportMapToMarkdown({
    map: { title: 'T', children: [{ type: 'file', path: 'test.dita' }] },
    files: new Map([['test.dita', { current: '<topic id="t"><title>T</title><body>' + body + '</body></topic>' }]])
  });
  assert.ok(md.split('\n').includes('| M |  | **A\\|B**<br>&lt;br&gt; |'));
  assert.ok(core.renderMarkdownToHtml(md).includes('<tr><td>M</td><td></td><td><strong>A|B</strong><br>&lt;br&gt;</td></tr>'));
  const empty = core.renderMarkdownToHtml('| | Port | |\n|---|---|---|\n| | | |');
  assert.ok(empty.includes('<th></th><th>Port</th><th></th>'));
  assert.ok(empty.includes('<td></td><td></td><td></td>'));
});

test('the manual sidebar uses the filtered Map hierarchy and keeps reused chapters at their first published location', async () => {
  buildMockDom();
  const { parseXml } = require('../lib/xml-tree'), { createMapReader } = require('../lib/map-reader');
  const source = '<map><title>Guide</title><topichead navtitle="Only B" product="B"><topicref href="shared.dita"/></topichead>'
    + '<topicref href="shared.dita" processing-role="resource-only"/>'
    + '<topichead navtitle="Group &amp; one"><topicref href="parent.dita"><topicref href="shared.dita"/></topicref></topichead>'
    + '<topicgroup><topicref href="shared.dita"/><topicref href="last.dita"/></topicgroup></map>';
  const map = { ...createMapReader().describe(parseXml(source).root, 'guide.ditamap'), source };
  const files = new Map(['parent', 'shared', 'last'].map(title => [title + '.dita', { current: '<topic><title>' + title + '</title><body/></topic>' }]));
  const html = await core.exportMapToHtml({ map, files, model: 'A', chapterSidebar: true });
  const nav = html.match(/<nav\b[\s\S]*?<\/nav>/)[0];
  assert.ok(nav.includes('<li><span>Group &amp; one</span><ol><li><a href="#sec-0">parent</a><ol><li><a href="#sec-1">shared</a></li></ol></li></ol></li><li><a href="#sec-2">last</a></li>'));
  assert.doesNotMatch(nav, /Only B|topicgroup/);
  assert.equal((nav.match(/href="#sec-1"/g) || []).length, 1);
});

test('Markdown tables preserve backslash-pipe sequences in text and inline code without losing subsequent cells', async () => {
  buildMockDom();
  const values = ['', '\\', '\\\\', '\\\\\\'].map(prefix => 'A' + prefix + '|B');
  const rows = values.flatMap(value => [
    '<strow><stentry>' + value + '</stentry><stentry>Expected result</stentry></strow>',
    '<strow><stentry><codeph>' + value + '</codeph></stentry><stentry>Expected result</stentry></strow>'
  ]);
  const body = '<simpletable><sthead><stentry>Input</stentry><stentry>Output</stentry></sthead>' + rows.join('') + '</simpletable>';
  const md = await core.exportMapToMarkdown({ map: { title: 'T', children: [{ type: 'file', path: 'a.dita' }] },
    files: new Map([['a.dita', { current: '<topic><title>Test</title><body>' + body + '</body></topic>' }]]) });
  const html = core.renderMarkdownToHtml(md);
  for (const value of values) {
    assert.ok(html.includes('<tr><td>' + value + '</td><td>Expected result</td></tr>'), value);
    assert.ok(html.includes('<tr><td><code>' + value + '</code></td><td>Expected result</td></tr>'), value);
  }
  assert.equal((html.match(/<td>Expected result<\/td>/g) || []).length, rows.length);
  const gfm = '| A | B |\n|---|---|\n| A' + '\\'.repeat(3) + '|B | Expected result |';
  assert.ok(core.renderMarkdownToHtml(gfm).includes('<td>A\\|B</td><td>Expected result</td>'));
});

test('HTML chapter navigation honors locked navtitle while keeping the original body headings', async () => {
  buildMockDom();
  const { parseXml } = require('../lib/xml-tree'), { createMapReader } = require('../lib/map-reader');
  const source = '<map><title>Guide</title><topicref href="one.dita" locktitle="yes" navtitle="Field repair"/>'
    + '<topicref href="two.dita" locktitle="yes"><topicmeta><navtitle>Configure &amp; check</navtitle></topicmeta></topicref>'
    + '<topicref href="three.dita" locktitle="no" navtitle="Ignored label"/><topicref href="four.dita" locktitle="yes"/></map>';
  const map = { ...createMapReader().describe(parseXml(source).root, 'guide.ditamap'), source };
  const files = new Map(['one', 'two', 'three', 'four'].map(name => [name + '.dita', { current: '<topic><title>Generic ' + name + '</title><body/></topic>' }]));
  const html = await core.exportMapToHtml({ map, files, chapterSidebar: true });
  const nav = html.match(/<nav\b[\s\S]*?<\/nav>/)[0];
  for (const [i, title] of ['Field repair', 'Configure &amp; check', 'Generic three', 'Generic four'].entries()) {
    assert.ok(nav.includes('href="#sec-' + i + '">' + title + '</a>'), title);
  }
  assert.ok(html.includes('>Generic one</h2>'));
  assert.ok(html.includes('>Generic two</h2>'));
});

test('inline code keeps internal backtick runs, edge spaces and template literals in Markdown', async () => {
  buildMockDom();
  const values = ['`UART1`', 'const text = `UART1`;', 'a``b', '  spaced code  ', '```'];
  const source = '<topic><title>Example</title><body>' + values.map(value => '<p>Example <codeph>' + value + '</codeph>.</p>').join('') +
    '<simpletable><sthead><stentry>Code</stentry><stentry>Result</stentry></sthead><strow><stentry><codeph>`UART1`</codeph></stentry><stentry>OK</stentry></strow></simpletable></body></topic>';
  const md = await core.exportMapToMarkdown({ map: { title: 'Example', children: [{ type: 'file', path: 'a.dita' }] },
    files: new Map([['a.dita', { current: source }]]) });
  const html = core.renderMarkdownToHtml(md);
  for (const value of values) assert.ok(html.includes('<code>' + value + '</code>'), value);
  assert.ok(html.includes('<td><code>`UART1`</code></td><td>OK</td>'));
});

test('multiline DITA examples use fences longer than every embedded backtick run', async () => {
  buildMockDom();
  const value = 'start\n```\n# Example only\n`````\nend';
  for (const tag of presentation.preformatted) {
    const source = '<topic><title>Examples</title><body><' + tag + '>' + value + '</' + tag + '></body></topic>';
    const md = await core.exportMapToMarkdown({ map: { title: 'Example', children: [{ type: 'file', path: 'a.dita' }] },
      files: new Map([['a.dita', { current: source }]]) });
    assert.ok(md.includes('``````\n' + value + '\n``````'), tag);
    const html = core.renderMarkdownToHtml(md);
    assert.equal((html.match(/<pre\b/g) || []).length, 1, tag);
    assert.ok(html.includes(value), tag);
    assert.doesNotMatch(html, /<h[1-6][^>]*>Example only/);
  }
});

test('nested list and table examples retain exact Python indentation, blank lines and punctuation', async () => {
  buildMockDom();
  const value = 'def run():\n    print("a|b")\n\n    # `Example`\n    return 1';
  const code = '<codeblock outputclass="language-python">' + value + '</codeblock>';
  const source = '<topic><title>Examples</title><body><ol><li><p>Run this:</p>' + code +
    '<ul><li><p>Nested:</p>' + code + '</li></ul><p>After code.</p></li><li><p>Next step</p></li></ol>' +
    '<simpletable><sthead><stentry>Code</stentry><stentry>Result</stentry></sthead><strow><stentry><p>Example:</p>' +
    code + '</stentry><stentry>OK</stentry></strow></simpletable></body></topic>';
  const md = await core.exportMapToMarkdown({ map: { title: 'Example', children: [{ type: 'file', path: 'a.dita' }] },
    files: new Map([['a.dita', { current: source }]]) });
  assert.match(md, /1\. Run this:\n\n {3}```python\n {3}def run\(\):\n {7}print/);
  const html = core.renderMarkdownToHtml(md);
  assert.equal((html.match(/<pre><code(?: class="language-python")?>/g) || []).length, 3);
  const exact = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  for (const match of html.matchAll(/<pre><code(?: class="language-python")?>([\s\S]*?)<\/code><\/pre>/g)) assert.equal(match[1], exact);
  assert.match(html, /<ol><li>[\s\S]*<ul><li>[\s\S]*<pre>/);
  assert.match(html, /<\/pre><\/td><td>OK<\/td>/);
});

test('notes and definition descriptions render nested code blocks without flattening their prose or indentation', async () => {
  buildMockDom();
  const value = 'if ready:\n    print("A|B")\n\n    # `Example`\n    run()';
  const code = '<codeblock outputclass="language-python">' + value + '</codeblock>';
  for (const [container, count] of [
    ['<note type="tip"><p>Example:</p>' + code + '<p>After.</p></note>', 1],
    ['<note>' + code + '</note>', 1],
    ['<dl><dlentry><dt>Python</dt><dd><p>Example:</p>' + code + '<p>After.</p></dd></dlentry></dl>', 1],
    ['<dl><dlentry><dt>Python</dt><dd>' + code + '</dd></dlentry></dl>', 1],
    ['<parml><plentry><pt>Example</pt><pd><p>Run:</p>' + code + '</pd></plentry></parml>', 1],
    ['<ol><li><note><p>Nested:</p>' + code + '</note></li></ol>', 1],
    ['<note><dl><dlentry><dt>Term</dt><dd><p>Example:</p>' + code + '</dd></dlentry></dl></note>', 1],
    ['<p>Example:' + code + '</p>', 1]
  ]) {
    const source = '<topic><title>Examples</title><body>' + container + '</body></topic>';
    const md = await core.exportMapToMarkdown({ map: { title: 'Example', children: [{ type: 'file', path: 'a.dita' }] },
      files: new Map([['a.dita', { current: source }]]) });
    assert.doesNotMatch(md, /Example:if ready/);
    const html = core.renderMarkdownToHtml(md);
    const blocks = [...html.matchAll(/<pre><code class="language-python">([\s\S]*?)<\/code><\/pre>/g)];
    assert.equal(blocks.length, count, container);
    assert.equal(blocks[0][1], value.replace(/"/g, '&quot;'), container);
    if (container.startsWith('<note')) assert.match(html, /<blockquote>[\s\S]*<pre><code[\s\S]*<\/blockquote>/);
  }
});

test('Markdown retains every definition and term in an entry, including subsequent code blocks', async () => {
  buildMockDom();
  const first = 'if ready:\n    start()';
  const second = 'if failed:\n    retry()\n\n    report()';
  const third = 'if done:\n    print("OK")';
  const code = text => '<codeblock outputclass="language-python">' + text + '</codeblock>';
  const source = '<topic><title>Definitions</title><body><dl><dlentry><dt>Term one</dt><dt>Alias one</dt>' +
    '<dd><p>Definition one:</p>' + code(first) + '</dd><dd><p>Definition two:</p>' + code(second) + '</dd></dlentry>' +
    '<dlentry><dt>Term two</dt><dd>' + code(third) + '</dd></dlentry></dl></body></topic>';
  const input = { map: { title: 'Example', children: [{ type: 'file', path: 'a.dita' }] },
    files: new Map([['a.dita', { current: source }]]) };
  const md = await core.exportMapToMarkdown(input);
  const html = core.renderMarkdownToHtml(md);
  const exportedHtml = await core.exportMapToHtml(input);
  const terms = ['Term one', 'Alias one', 'Definition one:', 'Definition two:', 'Term two'];
  for (const content of [md, html, exportedHtml]) {
    let previous = -1;
    for (const term of terms) {
      const index = content.indexOf(term);
      assert.ok(index > previous, 'Missing or reordered: ' + term);
      previous = index;
    }
  }
  const blocks = [...html.matchAll(/<pre><code class="language-python">([\s\S]*?)<\/code><\/pre>/g)].map(match => match[1]);
  assert.deepEqual(blocks, [first, second, third.replace(/"/g, '&quot;')]);
});

test('definition entries, terms and every description keep their anchors and inline cross-references in Markdown', async () => {
  buildMockDom();
  const source = '<topic id="t"><title>Definitions</title><body>' +
    '<p>See <xref href="#t/definition-two">second definition</xref>, <xref href="#t/term">term</xref> and <xref href="#t/entry">entry</xref>.</p>' +
    '<dl><dlentry id="entry"><dt id="term"><xref href="#t/target">Details</xref> <codeph>UART1</codeph></dt>' +
    '<dd id="definition-one"><p>first description</p></dd><dd id="definition-two"><p>second description</p>' +
    '<codeblock outputclass="language-python">if ready:\n    run()</codeblock></dd></dlentry></dl>' +
    '<section id="target"><title>Target section</title><p>Destination</p></section></body></topic>';
  const input = { map: { title: 'Example', children: [{ type: 'file', path: 'a.dita' }] },
    files: new Map([['a.dita', { current: source }]]) };
  const md = await core.exportMapToMarkdown(input);
  const html = core.renderMarkdownToHtml(md), exportedHtml = await core.exportMapToHtml(input);
  assert.match(md, /\[Details\]\(#sec-0-node-t%2Ftarget\)/);
  assert.ok(md.includes('`UART1`'));
  for (const name of ['entry', 'term', 'definition-two', 'target']) {
    const anchor = 'sec-0-node-t%2F' + name;
    for (const output of [html, exportedHtml]) {
      assert.ok(output.includes('id="' + anchor + '"'), name);
      assert.ok(output.includes('href="#' + anchor + '"'), name);
    }
  }
  assert.match(html, /<pre><code class="language-python">if ready:\n {4}run\(\)<\/code><\/pre>/);
  assert.doesNotMatch(core.renderMarkdownToHtml('<a id="sec-0" onclick="evil()"></a>'), /<a\b/);
});

test('empty cells retain column positions from DITA through publication and quantity evidence', async () => {
  buildMockDom();
  const blocks = require('../public/knowledge/knowledge-structure');
  const { parseFragment } = require('parse5');
  const { createSearchEngine } = require('../public/knowledge/knowledge-search');
  const xml = '<topic id="a"><title>资源</title><body><table><tgroup cols="3">' +
    '<thead><row><entry>类型</entry><entry>最大组数</entry><entry>波特率</entry></row></thead><tbody>' +
    '<row><entry>UART</entry><entry/><entry>9600</entry></row>' +
    '<row><entry/><entry><p/></entry><entry/></row>' +
    '<row><entry morerows="1"/><entry>1</entry><entry/></row><row><entry/><entry>2</entry></row>' +
    '</tbody></tgroup></table><simpletable><strow><stentry/><stentry>3</stentry></strow></simpletable></body></topic>';
  const html = await core.exportMapToHtml({ map: { title: '资源', children: [{ type: 'file', path: 'a.dita' }] },
    files: new Map([['a.dita', { current: xml }]]) });
  assert.match(html, /<tr><td>UART<\/td><td><\/td><td>9600<\/td><\/tr>/);
  assert.match(html, /<tr><td><\/td><td><\/td><td><\/td><\/tr>/);
  assert.match(html, /<td rowspan="2"><\/td>/);
  assert.match(html, /<td><\/td><td>3<\/td>/);
  const table = html.match(/<table>[\s\S]+?<\/table>/)[0];
  const { units } = blocks.extract(blocks.tree(parseFragment(table)));
  assert.equal(units[0].text, '类型：UART\n波特率：9600');
  const records = [{ title: '资源', text: 'UART 9600', manualId: 'a', anchor: 'a', structure: blocks.seal('资源', 'UART 9600', units) }];
  const engine = createSearchEngine();
  assert.ok(engine.search(records, engine.build(records), '支持多少串口').every(item => !item.complete));
});

test('simpletable publishes explicit header cells even for project-specific labels', async () => {
  buildMockDom();
  const xml = '<topic id="a"><title>资源</title><body><simpletable><sthead><stentry>外设代号</stentry><stentry>最大组数</stentry></sthead>' +
    '<strow><stentry>UART</stentry><stentry>4</stentry></strow></simpletable></body></topic>';
  const html = await core.exportMapToHtml({ map: { title: '资源', children: [{ type: 'file', path: 'a.dita' }] },
    files: new Map([['a.dita', { current: xml }]]) });
  assert.match(html, /<tr><th>外设代号<\/th><th>最大组数<\/th><\/tr>/);
});

test('Markdown preserves rich table titles and row and cell targets in preview and download', async () => {
  buildMockDom();
  const xml = '<topic id="t"><title>资源</title><body><p><xref href="#t/r">行</xref><xref href="#t/c">列</xref><xref href="#t/empty">空</xref></p>' +
    '<table><title>串口规格表 <codeph>UART</codeph></title><tgroup cols="2"><tbody><row id="r"><entry id="c">4</entry><entry id="empty"/></row></tbody></tgroup></table></body></topic>';
  const md = await core.exportMapToMarkdown({ map: { title: '资源', children: [{ type: 'file', path: 'a.dita' }] },
    files: new Map([['a.dita', { current: xml }]]) });
  assert.match(md, /串口规格表 .UART./);
  const preview = core.renderMarkdownToHtml(md);
  for (const id of ['r', 'c', 'empty']) {
    const anchor = 'sec-0-node-t%2F' + id;
    for (const output of [md, preview]) assert.equal(output.split('id="' + anchor + '"').length, 2, output);
    assert.ok(preview.includes('href="#' + anchor + '"'));
  }
});

test('shared layout retains named CALS gaps, caption context and the same column identities in all formats', async () => {
  buildMockDom();
  const blocks = require('../public/knowledge/knowledge-structure'), { parseFragment } = require('parse5');
  const xml = '<topic id="a"><title>资源</title><body><table><title>串口规格</title><tgroup cols="3">' +
    '<colspec colname="type"/><colspec colname="baud" colnum="3"/><thead><row><entry>类型</entry><entry>最大组数</entry><entry>波特率</entry></row></thead>' +
    '<tbody><row><entry>UART</entry><entry colname="baud">9600</entry></row></tbody></tgroup></table></body></topic>';
  const input = { map: { title: '资源', children: [{ type: 'file', path: 'a.dita' }] }, files: new Map([['a.dita', { current: xml }]]) };
  const html = await core.exportMapToHtml(input), md = await core.exportMapToMarkdown(input);
  assert.match(html, /<caption>串口规格<\/caption>/);
  assert.ok(html.includes('<td>UART</td><td></td><td>9600</td>'));
  assert.ok(md.includes('| UART |  | 9600 |'));
  const { units } = blocks.extract(blocks.tree(parseFragment(html.match(/<table>[\s\S]+?<\/table>/)[0])));
  const row = units.find(item => item.kind === 'table-row');
  assert.equal(row.text, '类型：UART\n波特率：9600');
  assert.ok(row.context.includes('串口规格'));
});

test('CALS spanning cells account for occupied columns and never flatten a merge in Markdown', async () => {
  buildMockDom();
  const xml = '<topic id="a"><title>资源</title><body><table><tgroup cols="3"><colspec colname="a"/><colspec colname="b"/><colspec colname="c"/>' +
    '<spanspec spanname="pair" namest="b" nameend="c"/><tbody><row><entry morerows="1">A</entry><entry spanname="pair">B</entry></row>' +
    '<row><entry colname="c">C</entry></row></tbody></tgroup></table></body></topic>';
  const input = { map: { title: '资源', children: [{ type: 'file', path: 'a.dita' }] }, files: new Map([['a.dita', { current: xml }]]) };
  const html = await core.exportMapToHtml(input);
  assert.ok(html.includes('<td rowspan="2">A</td><td colspan="2">B</td></tr><tr><td></td><td>C</td>'));
  const md = await core.exportMapToMarkdown(input);
  assert.ok(md.includes(html.match(/<table>[\s\S]*?<\/table>/)[0]));
  input.files.get('a.dita').current = xml.replace('colname="c">C', 'colname="a">C');
  await assert.rejects(core.exportMapToHtml(input), /重叠/);
  await assert.rejects(core.exportMapToMarkdown(input), /a\.dita.*重叠/);
});

test('wrapped inline AT commands use code span whitespace in prose and tables, without literal break tags', async () => {
  buildMockDom();
  const command = '<codeph>AT+SEND\n=1</codeph>';
  const source = '<topic><title>HTTP</title><body><p>发送 ' + command + '</p>' +
    '<simpletable><sthead><stentry>命令</stentry><stentry>结果</stentry></sthead><strow><stentry>' + command +
    '</stentry><stentry>OK</stentry></strow></simpletable></body></topic>';
  const md = await core.exportMapToMarkdown({ map: { title: 'HTTP', children: [{ type: 'file', path: 'a.dita' }] },
    files: new Map([['a.dita', { current: source }]]) });
  assert.equal(md.split('`AT+SEND =1`').length, 3);
  assert.ok(core.renderMarkdownToHtml(md).includes('<td><code>AT+SEND =1</code></td><td>OK</td>'));
});

test('both delivery formats limit concurrent image reads and report every failure in document order', async () => {
  buildMockDom();
  const names = Array.from({ length: 12 }, (_, i) => i + '.png');
  const source = '<topic><title>Images</title><body>' + [...names, names[0]].map(name => '<image href="' + name + '"/>').join('') + '</body></topic>';
  const input = { map: { title: 'Images', children: [{ type: 'file', path: 'a.dita' }] }, files: new Map([['a.dita', { current: source }]]) };
  for (const render of [core.exportMapToHtml, core.exportMapToMarkdown]) {
    let active = 0, peak = 0;
    const reads = [];
    await assert.rejects(render({ ...input, loadImageBytes: async path => {
      reads.push(path); peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, path === names[1] ? 15 : 1)); active--;
      if (path === names[1]) throw new Error('missing');
      return path === names[6] ? '' : 'data:image/png;base64,AAAA';
    } }), error => {
      assert.deepEqual(error.issues.map(issue => issue.path), [names[1], names[6]]);
      return true;
    });
    assert.deepEqual(reads, names);
    assert.ok(peak > 1 && peak <= 4, 'peak reads: ' + peak);
    let requested = 0;
    await assert.rejects(render({ ...input, loadImageBytes: async () => {
      requested++; throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
    } }), { name: 'AbortError' });
    assert.ok(requested <= 4);
  }
});

test('merged Markdown tables retain shared notes, unique anchors and blank lines inside code', async () => {
  buildMockDom();
  const xml = '<topic id="t"><title>参数</title><body>' +
    '<p><xref type="fn" href="#t/shared"/><xref href="#t/cell">表内</xref><xref href="#t/table">表格</xref></p>' +
    '<simpletable><strow><stentry>普通</stentry><stentry>表格</stentry></strow></simpletable>' +
    '<table id="table"><title>表名</title><tgroup cols="2"><tbody><row id="row">' +
    '<entry id="cell" morerows="1"><xref type="fn" href="#t/shared"/><codeblock>AT+TEST\n\n  &lt;ok&gt;</codeblock></entry>' +
    '<entry>甲</entry></row><row><entry>乙<fn>独立注脚</fn></entry></row></tbody></tgroup></table>' +
    '<fn id="shared">共用说明</fn></body></topic>';
  const input = { map: { title: '参数', children: [{ type: 'file', path: 'a.dita' }] }, files: new Map([['a.dita', { current: xml }]]) };
  const md = await core.exportMapToMarkdown(input);
  assert.match(md, /\| 普通 \| 表格 \|/);
  assert.match(md, /rowspan="2"/);
  assert.match(md, /AT\+TEST&#10;&#10; {2}&lt;ok&gt;/);
  assert.equal(md.match(/共用说明/g).length, 1);
  assert.equal(md.match(/href="#fn-1"/g).length, 2);
  assert.equal(md.match(/id="fn-2"/g).length, 1);
  for (const name of ['table', 'row', 'cell']) assert.equal(md.split('id="sec-0-node-t%2F' + name + '"').length, 2);
  assert.doesNotMatch(md, /\[\^\d+\]/);
});

test('section headings and figure captions preserve IDs, links and inline commands in both delivery formats', async () => {
  buildMockDom();
  const source = '<topic id="t"><title>HTTP</title><body>' +
    '<p>See <xref href="#t/heading">heading</xref> and <xref href="#t/caption">caption</xref></p>' +
    '<section><title id="heading">Use <codeph>AT+TEST</codeph> <xref href="#t/dest">details</xref></title>' +
    '<fig><title id="caption">Diagram <xref href="#t/dest">legend</xref></title><p>Figure</p></fig>' +
    '<p id="dest">Destination</p></section></body></topic>';
  const input = { map: { title: 'Example', children: [{ type: 'file', path: 'a.dita' }] },
    files: new Map([['a.dita', { current: source }]]) };
  const md = await core.exportMapToMarkdown(input);
  assert.ok(md.includes('`AT+TEST`'));
  for (const html of [core.renderMarkdownToHtml(md), await core.exportMapToHtml(input)]) {
    for (const name of ['heading', 'caption', 'dest']) {
      const anchor = 'sec-0-node-t%2F' + name;
      assert.equal(html.split('id="' + anchor + '"').length, 2, name);
      assert.ok(html.includes('href="#' + anchor + '"'), name);
    }
    assert.equal(html.split('href="#sec-0-node-t%2Fdest"').length, 3);
  }
});

test('delivery reserves a share for each implicit CALS column after a resize', async () => {
  buildMockDom();
  for (const specs of [
    '<colspec colwidth="2*"/><colspec colwidth="1*"/><colspec colname="c"/>',
    '<colspec colwidth="2*"/><colspec colnum="3" colwidth="*"/>',
    '<colspec colwidth=" 2* "/><colspec colwidth="1*"/>'
  ]) {
    const current = `<topic id="t"><title>T</title><body><table><tgroup cols="3">${specs}<tbody><row><entry>A</entry><entry>B</entry><entry>C</entry></row></tbody></tgroup></table></body></topic>`;
    const html = await core.exportMapToHtml({ map: { title: 'T', children: [{ type: 'file', path: 'a.dita' }] }, files: new Map([['a.dita', { current }]]) });
    assert.deepEqual([...html.matchAll(/<col style="width:([\d.]+)%"/g)].map(m => Number(m[1])), [50,25,25]);
  }
});
