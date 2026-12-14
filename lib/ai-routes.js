// @ts-check
'use strict';
const core = require('../public/ai/ai-edit-core');
const { readJson, sendJson } = require('./http-utils');
/** @param {unknown} value @returns {value is Record<string,unknown>} */
function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
/** @param {{provider:ReturnType<typeof import('./ai-settings').createAiSettings>, workspace:{token:string}}} options
 * @returns {(req:import('node:http').IncomingMessage, res:import('node:http').ServerResponse, pathname:string)=>Promise<boolean>} */
function createAiHandler({ provider, workspace }) {
  /** @param {import('node:http').IncomingMessage} req */
  async function json(req) {
    try { return await readJson(req); }
    catch (error) { if (error instanceof SyntaxError) throw Object.assign(new Error('AI 请求 JSON 格式无效'), { status: 400 }); throw error; }
  }
  return async (req, res, pathname) => {
    if (req.method === 'GET' && pathname === '/api/ai/config') { sendJson(res, 200, provider.configuration()); return true; }
    if (req.method === 'PUT' && pathname === '/api/ai/config') { sendJson(res, 200, provider.update(await json(req))); return true; }
    if (req.method !== 'POST' || !['/api/ai/propose', '/api/ai/scan'].includes(pathname)) return false;
    const token = workspace.token, controller = new AbortController();
    const close = () => { if (!res.writableEnded) controller.abort(); };
    res.on('close', close);
    try {
      const body = await json(req);
      let result;
      if (pathname === '/api/ai/scan') result = await provider.scan(body, controller.signal);
      else {
        if (!isRecord(body) || typeof body.source !== 'string' || typeof body.instruction !== 'string' || (body.targetModel !== undefined && typeof body.targetModel !== 'string')) throw Object.assign(new Error('AI 请求内容无效'), { status: 400 });
        if (body.query !== undefined && (typeof body.query !== 'string' || body.query.length > 200)) throw Object.assign(new Error('AI 修改范围无效'), { status: 400 });
        let scope;
        if (body.targetKind === 'document') scope = core.documentTarget(body.source, body.query);
        else if ((body.targetKind === undefined || body.targetKind === 'range') && typeof body.start === 'number' && typeof body.end === 'number') {
          scope = core.target(body.source, body.start, body.end);
        } else throw Object.assign(new Error('AI 修改范围无效'), { status: 400 });
        result = await provider.generate({ instruction: body.instruction, targetModel: body.targetModel, scope, conversation: body.conversation }, controller.signal);
      }
      if (token !== workspace.token) { res.setHeader('x-workspace-stale', '1'); throw Object.assign(new Error('工作区已切换，已丢弃旧 AI 请求'), { status: 409 }); }
      if (!res.destroyed) sendJson(res, 200, result);
    } finally { res.off('close', close); }
    return true;
  };
}
module.exports = { createAiHandler };
