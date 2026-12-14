// @ts-check
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { randomUUID } = require('node:crypto');
/** @typedef {{baseUrl: string, model: string, key: string, allowHttp: boolean, noAuth: boolean}} AiConnection */
// JSON escaping costs at most six bytes per UTF-16 code unit. Leave room
// for every accepted field (10,342 units in total) and the schema keys.
const MAX_CONFIG_BYTES = 64 * 1024;
/** @param {unknown} value @returns {value is AiConnection} */
function isAiConnection(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    'baseUrl' in value && typeof value.baseUrl === 'string' && value.baseUrl.length <= 2000 &&
    'model' in value && typeof value.model === 'string' && Boolean(value.model.trim()) && value.model.length <= 150 &&
    'key' in value && typeof value.key === 'string' && value.key.length <= 8192 &&
    'allowHttp' in value && typeof value.allowHttp === 'boolean' && 'noAuth' in value && typeof value.noAuth === 'boolean';
}
function createAiConfigStore(env = process.env) {
  const directory = process.platform === 'win32' ? path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'DITA Lite') : path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'dita-lite');
  const file = env.DITA_AI_CONFIG_FILE || path.join(directory, 'ai-connection.json');
  /** @returns {AiConnection | null} */
  function load() {
    try {
      if (fs.statSync(file).size > MAX_CONFIG_BYTES) throw Error('oversized');
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!isAiConnection(value) || !('schema' in value) || value.schema !== 1) throw Error('invalid');
      return { baseUrl: value.baseUrl, model: value.model, key: value.key, allowHttp: value.allowHttp, noAuth: value.noAuth };
    } catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null; throw new Error('已保存的模型配置无法读取，请在模型设置中重新保存连接。', { cause: error }); }
  }
  /** @param {AiConnection} value */
  function save(value) {
    if (!isAiConnection(value)) throw Object.assign(Error('模型连接参数无效，未覆盖现有配置。'), { status: 400 });
    const temporary = path.join(path.dirname(file), '.ai-' + randomUUID());
    let fd, created = false;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fd = fs.openSync(temporary, 'wx', 0o600);
      created = true;
      fs.writeFileSync(fd, JSON.stringify({ schema: 1, baseUrl: value.baseUrl, model: value.model, key: value.key, allowHttp: value.allowHttp, noAuth: value.noAuth }), 'utf8');
      fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
      fs.renameSync(temporary, file);
    } catch { throw Object.assign(new Error('无法保存模型连接，请检查服务端用户配置目录的写入权限。'), { status: 500 }); }
    finally { if (fd !== undefined) fs.closeSync(fd); if (created) try { fs.unlinkSync(temporary); } catch (error) { const code = error instanceof Error && 'code' in error ? error.code : 'unknown'; if (code !== 'ENOENT') console.warn('AI configuration temporary cleanup failed:', code); } }
  }
  return { load, save };
}
module.exports = { createAiConfigStore, isAiConnection };
