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
const checked = files.filter(file => /^\s*\/\/\s*@ts-check\b/.test(fs.readFileSync(file, 'utf8')));
const missing = checked.filter(file => !program.has(file));
if (missing.length) throw Error('Files marked @ts-check missing from the TypeScript program:\n' + missing.join('\n'));
console.log('Strict JavaScript files: ' + checked.length + '/' + files.length + ' (' + (100 * checked.length / files.length).toFixed(1) + '%)');
// Preserve the current floor and keep at least three quarters of production
// files checked as the repository grows.
const minimum = Math.max(147, Math.ceil(files.length * 0.75));
if (checked.length < minimum) throw Error('Strict JavaScript coverage dropped below ' + minimum + ' files');
