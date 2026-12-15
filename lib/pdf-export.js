// @ts-check
'use strict';
const { chromium } = require('playwright-core');
const { ensureCjkFonts } = require('./pdf-fonts');
const templateCore = require('../public/delivery/template-core');
const templatePdf = require('../public/delivery/template-pdf');
// Cold launches (including system font/cache initialization) can exceed the
// former 15s/30s limits. Keep separate bounded budgets and useful diagnostics.
/** @param {unknown} value @param {number} fallback */
function budget(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1000 && parsed <= 300000 ? parsed : fallback;
}
/* Report the error class without recording document fragments. */
/** @param {unknown} value */
function errorType(value) {
  if (!value || typeof value !== 'object') return 'Error';
  return 'code' in value && value.code ? String(value.code) : value instanceof Error ? value.name : 'Error';
}
const aborted = () => Object.assign(new Error('PDF 生成已取消'), { name: 'AbortError' });
/** @param {string} phase @param {number} duration @param {unknown} [cause] */
const timeoutError = (phase, duration, cause) => Object.assign(
  new Error('PDF 超时（' + phase + '，阶段用时 ' + duration + 'ms）。请关闭占用资源的程序或检查 PDF 环境后重试。', { cause }),
  { status: 503, code: 'PDF_TIMEOUT' });

/** @typedef {{package:unknown,fields:unknown}} Publication
 * @param {{env?:NodeJS.ProcessEnv,launch?:typeof chromium.launch,ensureFonts?:typeof ensureCjkFonts,
 * logger?:Pick<Console,'info'|'warn'>,launchTimeoutMs?:number,renderTimeoutMs?:number}} [options] */
function createPdfRenderer({ env = process.env, launch = options => chromium.launch(options), ensureFonts = ensureCjkFonts,
  logger = console, launchTimeoutMs = budget(env.DITA_PDF_LAUNCH_TIMEOUT_MS, 60000),
  renderTimeoutMs = budget(env.DITA_PDF_RENDER_TIMEOUT_MS, 120000) } = {}) {
  let busy = false;
  /** @param {string} html @param {AbortSignal} [signal] @param {Publication|null} [publication] @returns {Promise<Buffer>} */
  return async function createPdf(html, signal, publication = null) {
    if (typeof html !== 'string' || !html.trim()) throw Object.assign(new Error('PDF 内容不能为空'), { status: 400 });
    const template = publication ? templateCore.capture(publication.package, publication.fields) : null;
    if (template) html = templatePdf.render(html, template);
    if (busy) throw Object.assign(new Error('PDF 正在生成，请稍后再试'), { status: 429 });
    busy = true;
    /** @type {import('playwright-core').Browser|undefined} */
    let browser;
    /** @type {Promise<void>|undefined} */
    let closing;
    /** @type {NodeJS.Timeout|undefined} */
    let timer;
    /** @type {((reason:Error)=>void)|undefined} */
    let rejectAbort;
    let phase = 'Chromium 启动', started = performance.now(), phaseStarted = started;
    // Report only phase timings/error type, never document text or markup.
    const elapsed = () => Math.round(performance.now() - started);
    const recordPhase = () => {
      logger.info('[PDF] ' + phase + ' ' + Math.round(performance.now() - phaseStarted) + 'ms');
      phaseStarted = performance.now();
    };
    const closeBrowser = () => {
      if (!browser) return Promise.resolve();
      if (!closing) closing = Promise.resolve().then(() => browser?.close()).catch(error => {
        logger.warn('[PDF] Chromium 清理失败：' + (error.code || error.name || 'Error'));
      });
      return closing;
    };
    const stop = () => { if (rejectAbort) rejectAbort(aborted()); void closeBrowser(); };
    signal?.addEventListener('abort', stop, { once: true });
    try {
      if (signal?.aborted) throw aborted();
      try {
        browser = await launch({ headless: true, timeout: launchTimeoutMs,
          ...(env.DITA_CHROMIUM_EXECUTABLE ? { executablePath: env.DITA_CHROMIUM_EXECUTABLE } : {}) });
      } catch (cause) {
        if (signal?.aborted) throw aborted();
        // Playwright launch diagnostics describe the executable/process, not
        // the document, and are useful for distinguishing cold-start stalls.
        logger.warn('[PDF] Chromium 启动诊断：' + String(cause instanceof Error ? cause.message : cause).split(/\r?\n/)[0].slice(0, 300));
        if (cause instanceof Error && cause.name === 'TimeoutError') throw timeoutError(phase, elapsed(), cause);
        throw Object.assign(new Error('PDF Chromium 启动失败（' + elapsed() + 'ms）。请运行 npx playwright-core install chromium，或检查 DITA_CHROMIUM_EXECUTABLE、权限和安全软件。', { cause }), { status: 503 });
      }
      recordPhase();
      if (signal?.aborted) throw aborted();
      const launched = browser;
      /** @type {Promise<never>} */
      const cancellation = new Promise((_, reject) => { rejectAbort = reject; });
      /** @type {Promise<never>} */
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(timeoutError(phase, Math.round(performance.now() - phaseStarted))), renderTimeoutMs);
      });
      return await Promise.race([
        (async () => {
          phase = '创建隔离页面';
          const context = await launched.newContext({ javaScriptEnabled: false, serviceWorkers: 'block', acceptDownloads: false });
          await context.route('**/*', route => route.abort());
          const page = await context.newPage();
          page.setDefaultTimeout(renderTimeoutMs);
          recordPhase();
          if (template && !await page.evaluate(() => 'CSSMarginRule' in globalThis.window && typeof globalThis.window.CSSMarginRule === 'function')) throw Object.assign(Error('当前 Chromium 不支持企业模板的分页页眉，请更新 PDF 组件后重试。'), { status: 503 });
          // The first CSP applies to all supplied markup, including hostile CSS,
          // frames and base URLs. PDF jobs cannot fetch network or local files.
          const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'">`;
          phase = '加载页面';
          await page.setContent(csp + html, { waitUntil: 'load', timeout: renderTimeoutMs });
          await page.emulateMedia({ media: 'print' });
          recordPhase();
          phase = '等待字体与解码图片';
          const imagesReady = await page.evaluate(async () => {
            await document.fonts.ready;
            try {
              await Promise.all(Array.from(document.images, image => image.decode()));
              return true;
            } catch { return false; }
          });
          if (!imagesReady) throw Object.assign(new Error('PDF 图片无法解码，请检查正文和模板图片后重试。'), { status: 400 });
          recordPhase();
          phase = '中文字体覆盖检查';
          // innerText can be empty when no font has a glyph for the text. Use
          // DOM text, independent of layout, so this exact failure cannot bypass QA.
          const documentText = await page.evaluate(() => {
            const body = /** @type {HTMLElement} */ (document.body.cloneNode(true));
            body.querySelectorAll('script,style,template').forEach(node => node.remove());
            return body.textContent || '';
          });
          await ensureFonts(documentText + (template ? Object.values(template.fields).join('') : ''));
          recordPhase();
          if (template) {
            phase = '模板分页与水印';
            if (await page.evaluate(() => { const cover = document.querySelector('.template-cover'); return cover && cover.scrollHeight > cover.clientHeight + 2; })) throw Object.assign(Error('封面信息超出一页，请缩短标题或交付信息后重新检查。'), { status: 400 });
            // A diagonal SVG text watermark otherwise enters PDF text extraction
            // between body lines. Rasterize only our generated page backgrounds;
            // the actual manual, headings and tables remain searchable text.
            await page.evaluate(async () => {
              const cache = new Map();
              for (const sheet of document.querySelectorAll('style[data-dita-template="pdf"]')) for (const rule of (sheet instanceof globalThis.HTMLStyleElement && sheet.sheet ? sheet.sheet.cssRules : [])) {
                if (!(rule instanceof globalThis.CSSPageRule || rule instanceof globalThis.CSSStyleRule)) continue;
                const background = rule.style.getPropertyValue('background-image');
                if (!background?.startsWith('url("data:image/svg+xml,')) continue;
                if (!cache.has(background)) {
                  const image = document.createElement('img'); image.src = background.slice(5, -2); await image.decode();
                  const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth * 2; canvas.height = image.naturalHeight * 2;
                  const drawing = canvas.getContext('2d');
                  if (!drawing) throw Error('无法创建水印画布');
                  drawing.drawImage(image, 0, 0, canvas.width, canvas.height); cache.set(background, 'url("' + canvas.toDataURL('image/png') + '")');
                }
                rule.style.setProperty('background-image', cache.get(background));
              }
            });
            recordPhase();
            phase = '生成 PDF';
            const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false });
            recordPhase();
            return bytes;
          }
          phase = '生成 PDF';
          const bytes = await page.pdf({ format: 'Letter', preferCSSPageSize: true, printBackground: true, displayHeaderFooter: true,
            headerTemplate: '<span></span>', footerTemplate: '<div style="width:100%;text-align:center;font:9px Arial;color:#666"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
            margin: { top: '19mm', bottom: '20mm', left: '18mm', right: '18mm' } });
          recordPhase();
          return bytes;
        })(),
        deadline, cancellation
      ]);
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error('PDF 生成异常', { cause });
      if (signal?.aborted || error.name === 'AbortError') throw aborted();
      logger.warn('[PDF] ' + phase + ' 失败，阶段 ' + Math.round(performance.now() - phaseStarted) + 'ms，累计 ' + elapsed() +
        'ms，' + errorType(error) + (error.cause ? ' / ' + errorType(error.cause) : ''));
      if ('status' in error && error.status) throw error;
      if (error.name === 'TimeoutError') throw timeoutError(phase, Math.round(performance.now() - phaseStarted), error);
      throw Object.assign(new Error('PDF 生成失败（' + phase + '，' + elapsed() + 'ms），请检查组件及服务器日志。', { cause: error }), { status: 503 });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      rejectAbort = undefined;
      try { await closeBrowser(); } finally { busy = false; }
    }
  };
}
const createPdf = createPdfRenderer();
/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res
 * @param {string} pathname @param {{readJson:typeof import('./http-utils').readJson}} env */
async function handlePdfExport(req, res, pathname, { readJson }) {
  if (pathname !== '/api/export/pdf' || req.method !== 'POST') return false;
  const body = await readJson(req), controller = new AbortController();
  if (!body || typeof body !== 'object' || !('html' in body) || typeof body.html !== 'string') {
    throw Object.assign(Error('PDF 内容不能为空'), { status: 400 });
  }
  const publication = 'publication' in body ? body.publication : null;
  if (publication != null && (typeof publication !== 'object' || !('package' in publication) || !('fields' in publication))) {
    throw Object.assign(Error('PDF 模板配置无效'), { status: 400 });
  }
  const abort = () => controller.abort(); res.once('close', abort);
  if (res.destroyed) abort();
  try {
    const bytes = await createPdf(body.html, controller.signal, publication);
    res.removeListener('close', abort);
    if (!res.destroyed) { res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(bytes); }
  } finally { res.removeListener('close', abort); }
  return true;
}
module.exports = { createPdf, createPdfRenderer, handlePdfExport };
