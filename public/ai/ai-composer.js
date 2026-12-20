// @ts-check
'use strict';
(function (root) {
  /**
   * @param {HTMLTextAreaElement} input
   * @param {HTMLButtonElement} send
   * @param {() => void} changed
   * @param {() => void} submit
   */
  function bind(input, send, changed, submit) {
    let revision = 0, composing = false;
    input.addEventListener('compositionstart', () => { composing = true; revision++; });
    input.addEventListener('compositionend', () => { composing = false; changed(); });
    input.addEventListener('input', () => { revision++; changed(); });
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || composing ||
          event.isComposing || event.keyCode === 229 || send.disabled) return;
      event.preventDefault();
      submit();
    });
    send.addEventListener('click', () => { if (!composing && !send.disabled) submit(); });

    // Identical text can be a new draft. Only consume the revision that was sent.
    function capture() {
      const sent = revision, value = input.value;
      const current = () => !composing && sent === revision && input.value === value;
      return {
        instruction: value.trim(), current,
        consume() {
          if (current()) input.value = '';
        }
      };
    }
    function resume() {
      const doc = input.ownerDocument, active = doc.activeElement;
      const dialog = input.closest('dialog');
      if (!dialog?.open || (active !== doc.body && active !== input && active !== send && active !== dialog)) return;
      input.focus({ preventScroll: true });
      dialog.scrollTop = dialog.scrollHeight;
    }
    return { capture, resume };
  }
  const api = { bind };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiComposer = api;
})(typeof window === 'undefined' ? globalThis : window);
