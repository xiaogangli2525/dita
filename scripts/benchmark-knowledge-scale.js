'use strict';
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { runPlan } = require('./benchmark-knowledge-plan');

// Only this synthetic benchmark writes a chapter. User-provided plans stay read-only.
async function main() {
  const count = Number(process.argv[2] || 30);
  if (!Number.isInteger(count) || count < 1 || count > 30) throw Error('请指定 1 至 30 本合成手册');
  const repositoriesRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-scale-'));
  const sources = [], chapters = Array.from({ length: 16 }, (_, index) => index);
  try {
    for (let i = 1; i <= count; i++) {
      const name = 'module-' + String(i).padStart(2, '0'), repositoryRoot = path.join(repositoriesRoot, name);
      await fs.mkdir(repositoryRoot);
      const git = (...args) => execFileSync('git', args, { cwd: repositoryRoot, stdio: 'pipe' });
      git('init', '-b', 'main');
      const references = chapters.map(j => '<topicref href="s' + j + '.dita"/>').join('');
      await fs.writeFile(path.join(repositoryRoot, 'main.ditamap'), '<map><title>OpenCPU 合成示例 ' + name.slice(-2) + '</title>' + references + '</map>');
      for (const j of chapters) {
        const symbol = 'cm_sample_' + i + '_' + j;
        await fs.writeFile(path.join(repositoryRoot, 's' + j + '.dita'),
          '<topic id="s' + j + '"><title>示例 ' + name + ' 接口 ' + j + '</title><body><p>以下为合成的性能测试数据，验证模块 ' + i + ' 的第 ' + j + ' 组串口回调。</p>' +
          '<simpletable><sthead><stentry>类型</stentry><stentry>最大组数</stentry><stentry>说明</stentry></sthead>' +
          '<strow><stentry>UART</stentry><stentry>4</stentry><stentry>含日志口<fn product="ML307G">仅供示例使用</fn></stentry></strow></simpletable>' +
          '<p>接口参数 <codeph>' + symbol + '</codeph> 指定接收缓存。</p><codeblock>int ' + symbol + '(unsigned size);</codeblock>' +
          '<dl><dlentry><dt>size</dt><dd>参数范围 1 至 1024，单位字节。</dd></dlentry></dl><p>返回值为本次写入的字节数。失败时返回负值，请查看接口的详细说明。</p></body></topic>');
      }
      git('add', '.');
      git('-c', 'user.name=Benchmark', '-c', 'user.email=benchmark@example.invalid', 'commit', '-qm', 'synthetic fixture');
      sources.push({ repositoryRoot, repository: name, branch: 'main', path: 'main.ditamap', title: name, mode: 'OC',
        module: name, version: 'V1', filterPath: '', prefixes: true, overrides: {} });
    }
    const file = path.join(repositoriesRoot, 'plan.json');
    await fs.writeFile(file, JSON.stringify({ id: 'bench', schema: 1, title: 'OpenCPU 合成示例', sdkVersion: 'V1', model: 'ML307G', semantic: true, compact: true, sources }));
    await runPlan(file, { repositoriesRoot, async changeFixture() {
      const chapter = path.join(sources[0].repositoryRoot, 's0.dita');
      const source = await fs.readFile(chapter, 'utf8');
      await fs.writeFile(chapter, source.replace('1024', '2048'));
    } });
  } finally { await fs.rm(repositoriesRoot, { recursive: true, force: true }); }
}
main().catch(cause => { console.error(cause.message); process.exitCode = 1; });
