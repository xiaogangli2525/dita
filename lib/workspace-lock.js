// @ts-check
'use strict';

// Reads may overlap; a switch/save waits for earlier reads and excludes later
// requests until complete. In particular, DOCS_ROOT cannot change mid-request.
function createWorkspaceLock() {
  /** @type {{write: boolean, run: () => Promise<void>}[]} */
  const queue = [];
  let readers = 0;
  let writing = false;
  function drain() {
    if (writing || !queue.length) return;
    if (queue[0].write && readers) return;
    const next = queue.shift();
    if (!next) return;
    if (next.write) writing = true;
    else readers++;
    Promise.resolve().then(next.run).finally(() => {
      if (next.write) writing = false;
      else readers--;
      drain();
    });
    if (!next.write) drain();
  }
  /** @template T
   * @param {boolean} write @param {() => T | Promise<T>} run @returns {Promise<T>} */
  return (write, run) => new Promise((resolve, reject) => {
    queue.push({ write, run: async () => {
      try { resolve(await run()); }
      catch (error) { reject(error); }
    } });
    drain();
  });
}

module.exports = { createWorkspaceLock };
