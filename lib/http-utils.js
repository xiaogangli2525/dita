// @ts-check
'use strict';
const MAX_BODY_SIZE = 5 * 1024 * 1024;

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} value */
function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(body);
}

/** @param {import('node:http').ServerResponse} res @param {number} status @param {string} body */
function sendText(res, status, body, type = 'text/plain') {
  res.writeHead(status, {
    'content-type': `${type}; charset=utf-8`,
    'cache-control': 'no-store'
  });
  res.end(body);
}

/** @param {import('node:http').IncomingMessage} req @returns {Promise<unknown>} */
async function readJson(req, maxBytes = MAX_BODY_SIZE) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > maxBytes) {
    throw Object.assign(new Error('Request body is too large'), { status: 413 });
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw Object.assign(new Error('Request body is too large'), { status: 413 });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  try { return JSON.parse(raw.toString('utf8')); }
  catch (cause) { throw Object.assign(new Error('请求内容不是有效的 JSON', { cause }), { status: 400 }); }
}

module.exports = { sendJson, sendText, readJson };
