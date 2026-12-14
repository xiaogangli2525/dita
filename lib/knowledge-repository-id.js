// @ts-check
'use strict';
const { createHash } = require('node:crypto');

// Network remotes identify forks independently. Never include credentials or local
// clone paths in a publication. SSH's scp spelling and HTTPS name the same repo.
/** @param {string} value */
function remoteName(value) {
  const scp = !value.includes('://') && /^(?:[^/@:]+@)?([\w.-]+|\[[\da-f:]+\]):(.+)$/i.exec(value);
  if (scp && !/^[a-z]:/i.test(value)) value = 'ssh://' + scp[1] + '/' + scp[2];
  let url;
  try { url = new URL(value); } catch { return ''; }
  if (!['http:', 'https:', 'ssh:', 'git:'].includes(url.protocol) || !url.hostname) return '';
  const name = url.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
  const port = (url.protocol === 'ssh:' && url.port === '22') || (url.protocol === 'git:' && url.port === '9418') ? '' : url.port;
  return name && url.hostname.toLowerCase() + (port ? ':' + port : '') + '/' + name;
}

/** @param {(args: string[]) => Promise<string>} run @param {string} commit
 * @param {{prefix: string, shallow: boolean}} [checkout] */
async function repositoryId(run, commit, checkout) {
  const remote = remoteName((await run(['config', '--default', '', '--get', 'remote.origin.url'])).trim());
  let identity;
  if (remote) identity = 'remote:' + remote;
  else {
    // A shallow boundary can change when the clone is deepened. Only a complete
    // first-parent history can supply an identity for an unnamed local repo.
    if (checkout?.shallow ?? ((await run(['rev-parse', '--is-shallow-repository'])).trim() === 'true')) return null;
    const first = (await run(['rev-list', '--first-parent', '--max-parents=0', commit])).trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(first)) throw Error('无法确定知识库来源的 Git 起始提交');
    identity = 'history:' + first;
  }
  const prefix = checkout?.prefix ?? (await run(['rev-parse', '--show-prefix'])).trimEnd();
  return createHash('sha256').update(JSON.stringify([identity, prefix])).digest('hex');
}
module.exports = { repositoryId };
