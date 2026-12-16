// @ts-check
'use strict';
(function (root) {
  /** @param {AbortSignal} signal */
  function active(signal) {
    if (signal.aborted) throw Error('已取消');
  }

  /** @param {Blob} blob @param {string} path @param {AbortSignal} signal @returns {Promise<string>} */
  function decode(blob, path, signal) {
    return new Promise((resolve, reject) => {
      active(signal);
      const reader = new FileReader();
      let timer = 0;
      function cleanup() {
        window.clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
      }
      function cancel() {
        cleanup();
        reader.abort();
        reject(Error('已取消'));
      }
      signal.addEventListener('abort', cancel, { once: true });
      reader.onerror = () => { cleanup(); reject(Error('图片读取失败：' + path)); };
      reader.onload = async () => {
        try {
          active(signal);
          const data = reader.result;
          if (typeof data !== 'string') throw Error('图片读取失败：' + path);
          const image = new Image(); image.src = data;
          timer = window.setTimeout(() => { cleanup(); reject(Error('图片解码超时：' + path)); }, 10000);
          await image.decode();
          resolve(data);
        } catch (cause) { reject(cause); }
        finally { cleanup(); }
      };
      try { reader.readAsDataURL(blob); }
      catch (cause) { cleanup(); reject(cause); }
    });
  }
  /** @param {Blob} expected @param {Blob} actual */
  async function sameImage(expected, actual) {
    if (expected.size !== actual.size || expected.type !== actual.type) return false;
    const [before, after] = await Promise.all([expected.arrayBuffer(), actual.arrayBuffer()]);
    const bytes = new Uint8Array(after);
    return new Uint8Array(before).every((byte, index) => byte === bytes[index]);
  }
  /** @param {Pick<import('../contracts').WorkspaceApi,'request'>} api */
  function createImages(api) {
    /** @param {string} path @param {AbortSignal} signal */
    async function read(path, signal) {
      active(signal);
      const response = await api.request('/api/asset?path=' + encodeURIComponent(path), { signal });
      if (!response.ok) throw Error('图片加载失败：' + path);
      const blob = await response.blob();
      active(signal);
      return blob;
    }
    /** @param {string} path @param {AbortSignal} signal @param {Map<string,Blob>} images */
    async function load(path, signal, images) {
      const blob = await read(path, signal);
      images.set(path, blob);
      return decode(blob, path, signal);
    }
    /** @param {ReadonlyMap<string,Blob>} images @param {AbortSignal} signal */
    async function verify(images, signal) {
      active(signal);
      for (const [path, expected] of images) {
        if (!await sameImage(expected, await read(path, signal))) throw Error(path + '：磁盘图片已变化，请重新打开交付设置');
        active(signal);
      }
    }
    return { load, verify };
  }
  const api = { createImages };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDeliveryImages = api;
})(typeof window === 'undefined' ? globalThis : window);
