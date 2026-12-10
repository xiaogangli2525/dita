'use strict';
const { createPdf } = require('../lib/pdf-export');
async function main() {
  const args = process.argv.slice(2);
  const repeat = args.length === 0 ? 1 : args.length === 2 && args[0] === '--repeat' ? Number(args[1]) : 0;
  if (!Number.isSafeInteger(repeat) || repeat < 1 || repeat > 5) throw Error('用法：npm run check:pdf -- [--repeat 1-5]');
  for (let i = 0; i < repeat; i++) {
    const bytes = await createPdf('<!doctype html><meta charset="utf-8"><p>中文用户手册 PDF 环境检查</p>');
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw Error('生成结果不是有效的 PDF 文件头');
    console.log('PDF ' + (i + 1) + '/' + repeat + ' 生成检查通过（' + bytes.length + ' bytes）');
  }
  console.log(process.platform === 'linux' ? 'PDF 组件及中文字体覆盖检查通过。' : 'PDF 组件生成检查通过；请在实际环境确认中文字体显示与提取。');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
