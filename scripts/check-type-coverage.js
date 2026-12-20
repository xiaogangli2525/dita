'use strict';
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const tsc = path.resolve(path.dirname(require.resolve('typescript/package.json')), require('typescript/package.json').bin.tsc);
const program = new Set(execFileSync(process.execPath, [tsc, '-p', 'tsconfig.json', '--listFilesOnly'],
  { cwd: root, encoding: 'utf8' }).trim().split(/\r?\n/).map(file => path.resolve(root, file)));

function sources(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'vendor' ? [] : sources(file);
    return entry.isFile() && file.endsWith('.js') ? [file] : [];
  });
}

const files = ['public', 'lib', 'bin'].flatMap(name => sources(path.join(root, name))).concat(path.join(root, 'server.js'));
const unchecked = files.filter(file => {
  const source = fs.readFileSync(file, 'utf8');
  return !/^(?:#![^\n]*\n)?\s*\/\/\s*@ts-check\b/.test(source) || /^\s*\/\/\s*@ts-nocheck\b/m.test(source);
});
const missing = files.filter(file => !program.has(file));
if (missing.length) throw Error('Production files missing from the TypeScript program:\n' + missing.join('\n'));
if (unchecked.length) throw Error('Production files missing @ts-check:\n' + unchecked.join('\n'));
console.log('Strict JavaScript files: ' + (files.length - unchecked.length) + '/' + files.length + ' (100%)');
