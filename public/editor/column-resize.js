// @ts-check
'use strict';
(function (root) {
  /** @typedef {ReturnType<typeof DitaAuthorCommands.createController>['planColumns']} Plan
   * @param {{editor:HTMLElement, state:{readonly mode:string}, events:{on(name:string,callback:()=>void):unknown},
   * commands:{planColumns:Plan},render(element:Element|null):void,status(message:string,error?:boolean):void}} ports */
  function bind({editor, state, events, commands, render, status}) {
    // Never insert handles into contenteditable or modify its HTML during a drag.
    const guide = document.createElement('div'), label = document.createElement('span');
    guide.className = 'column-guide'; guide.hidden = true;
    guide.setAttribute('aria-hidden','true'); guide.append(label); document.body.append(guide);
    /** @type {{id:number,start:number,x:number,left:number,right:number,min:number,plan:ReturnType<Plan>}|null} */
    let drag = null;
    let composing = false;
    /** @param {PointerEvent} event */
    function hit(event) {
      if (state.mode !== 'visual' || composing || event.pointerType === 'touch' || !event.isPrimary) return;
      const cell = event.target instanceof Element && event.target.closest('td,th');
      if (!(cell instanceof HTMLTableCellElement) || !cell.isContentEditable || cell.colSpan !== 1 || cell.rowSpan !== 1) return;
      const rect = cell.getBoundingClientRect();
      const first = Math.abs(event.clientX-rect.right) <= 5 ? cell :
        Math.abs(event.clientX-rect.left) <= 5 ? cell.previousElementSibling : null;
      const second = first?.nextElementSibling;
      if (!(first instanceof HTMLTableCellElement) || !(second instanceof HTMLTableCellElement)) return;
      const table = first.closest('table');
      if (!table || first.parentElement?.querySelector('[colspan]') || table.querySelector('[rowspan],table') || getComputedStyle(table).direction !== 'ltr') return;
      return {first,second,table};
    }
    /** @param {NonNullable<ReturnType<typeof hit>>} edge @param {number} y */
    function show(edge,y) {
      const viewport = editor.getBoundingClientRect(), box = edge.table.getBoundingClientRect();
      const top = Math.max(viewport.top,box.top), bottom = Math.min(viewport.bottom,box.bottom);
      guide.style.top = top + 'px'; guide.style.height = Math.max(0,bottom-top) + 'px';
      const x = edge.first.getBoundingClientRect().right;
      guide.style.left = x + 'px';
      label.style.top = (y-top + (y > 56 ? -42 : 16)) + 'px';
      guide.hidden = false;
      editor.classList.add('resize-edge');
      return x;
    }
    function clear() {
      if (guide.hidden && !drag) return;
      const id = drag?.id;
      drag = null; guide.hidden = true; label.textContent = '';
      editor.classList.remove('resize-edge');
      if (id !== undefined && editor.hasPointerCapture(id)) editor.releasePointerCapture(id);
    }
    /** @param {PointerEvent} event */
    function preview(event) {
      if (!drag || drag.id !== event.pointerId) return;
      const {left,right,min,start,plan} = drag;
      const x = Math.max(left+min,Math.min(right-min,start+event.clientX-drag.x));
      const ratio = (x-left)/(right-left);
      try {
        label.textContent = plan.widths(ratio).map(width => {
          const size = parseFloat(width);
          return size < 0.01 ? width : width.replace(/^[\d.]+/, String(Number(size.toFixed(2))));
        }).join('  ·  ');
      }
      catch (error) { clear(); status(String(error),true); return; }
      guide.style.left = x + 'px';
      const half = label.offsetWidth/2 + 8;
      label.style.left = (Math.max(half,Math.min(innerWidth-half,x))-x) + 'px';
      return ratio;
    }
    editor.addEventListener('pointermove', event => {
      if (drag) { preview(event); return; }
      const edge = !event.buttons && hit(event);
      if (edge) show(edge,event.clientY); else clear();
    });
    editor.addEventListener('pointerdown', event => {
      if (drag || event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
      const edge = hit(event);
      if (!edge) return;
      const left = edge.first.getBoundingClientRect().left, right = edge.second.getBoundingClientRect().right;
      if (right-left < 64) return;
      event.preventDefault();
      try {
        const plan = commands.planColumns(edge.first);
        const start = show(edge,event.clientY);
        drag = {id:event.pointerId, start, x:event.clientX, left,right,
          min:Math.min(48, (right-left)/3, start-left, right-start), plan};
        editor.setPointerCapture(event.pointerId);
        preview(event);
      } catch (error) { clear(); status(error instanceof Error ? error.message : String(error),true); }
    }, true);
    editor.addEventListener('pointerup', event => {
      if (!drag || event.pointerId !== drag.id) return;
      const {plan,x,start,left,right} = drag;
      const ratio = preview(event);
      clear();
      if (!ratio || Math.abs(event.clientX-x) < 3 || Math.abs(left+ratio*(right-left)-start) < 2) return;
      try {
        const cell = plan.resize(ratio);
        render(cell || null);
        status('已调整相邻两列宽度，可撤销。保存后写入工作区');
      } catch (error) { status(error instanceof Error ? error.message : String(error),true); }
    });
    editor.addEventListener('pointerleave', () => { if (!drag) clear(); });
    for (const type of ['pointercancel','lostpointercapture']) editor.addEventListener(type, event => {
      if (event instanceof PointerEvent && event.pointerId === drag?.id) clear();
    });
    editor.addEventListener('compositionstart', () => { composing = true; clear(); });
    editor.addEventListener('compositionend', () => { composing = false; });
    document.addEventListener('keydown', event => {
      if (!drag) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
      clear();
    }, true);
    editor.addEventListener('scroll',clear);
    root.addEventListener('blur',clear);
    root.addEventListener('resize',clear);
    for (const name of ['workspace:willChange','file:opening','file:closed','mode:changed','author:rendered','document:changed']) {
      events.on(name, () => { composing = false; clear(); });
    }
  }
  const api = {bind};
  if (typeof module !== 'undefined') module.exports = api; else root.DitaColumnResize = api;
})(typeof window === 'undefined' ? globalThis : window);
