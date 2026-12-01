'use strict';
(function (root) {
  function createController({ A, get, status, add }) {
    const dialog = get('knowledgeBulkDialog'), list = get('knowledgeBulkRows'), all = get('knowledgeBulkAll');
    const read = get('knowledgeBulkRead'), submit = get('knowledgeBulkAdd'), info = get('knowledgeBulkStatus');
    let rows = [], job, model = '';
    const selected = () => rows.filter(row => row.check.checked);
    const ready = row => row.catalog && row.entry.value && row.filter.selectedIndex > 0;

    function controls() {
      const chosen = selected();
      all.checked = !!rows.length && chosen.length === rows.length;
      all.indeterminate = chosen.length > 0 && chosen.length < rows.length;
      all.disabled = !!job;
      read.disabled = !!job || !chosen.some(row => !row.catalog);
      submit.disabled = !!job || !chosen.length || !chosen.every(ready);
      for (const row of rows) {
        row.check.disabled = !!job;
        row.details.hidden = !row.check.checked;
      }
    }
    function selectField(container, label, prompt) {
      const field = document.createElement('label'), select = document.createElement('select');
      field.className = 'knowledge-field'; field.append(label, select); container.append(field);
      select.add(new Option(prompt, '')); select.options[0].disabled = true;
      select.addEventListener('change', controls);
      return select;
    }
    function choices(row, data) {
      const fields = document.createElement('div'); fields.className = 'knowledge-source-meta';
      row.details.replaceChildren(fields);
      const maps = data.maps.filter(item => /\.ditamap$/i.test(item.path));
      row.entry = selectField(fields, '手册入口', maps.length ? '请选择 Map' : '此库没有 Map，请选择主题');
      for (const item of maps.length ? maps : data.maps) row.entry.add(new Option(item.path, item.path));
      row.entry.selectedIndex = maps.length === 1 ? 1 : 0;
      row.filter = selectField(fields, '正文条件过滤', '请选择条件文件或明确选择不过滤');
      row.filter.add(new Option('不过滤正文', ''));
      for (const path of data.filters) row.filter.add(new Option(path, path));
      const matching = data.filters.filter(path => path.split('/').pop().toLowerCase() === model.toLowerCase() + '.ditaval');
      if (matching.length === 1) row.filter.value = matching[0];
      else row.filter.selectedIndex = data.filters.length ? 0 : 1;
      if (!data.maps.length) row.details.append('没有可发布的 Map 或主题，可取消勾选此库。');
      row.catalog = data;
    }
    async function load() {
      if (job) return;
      const pending = selected().filter(row => !row.catalog);
      const controller = new AbortController(), workspace = A.api.token;
      job = controller; controls();
      const current = () => job === controller && workspace === A.api.token && dialog.open;
      try {
        for (const [i, row] of pending.entries()) {
          info.textContent = '正在读取 ' + (i + 1) + '/' + pending.length + ' · ' + row.name;
          try {
            const response = await A.api.request('/api/knowledge/catalog', { method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ repositoryRoot: row.path }), signal: controller.signal });
            if (!response.ok) throw Error(await A.api.error(response));
            const data = await response.json();
            if (!current()) return;
            choices(row, data);
          } catch (cause) {
            if (!current()) return;
            row.details.textContent = '读取失败，可重新读取或取消勾选：' + cause.message;
          }
        }
        if (current()) info.textContent = selected().every(ready) ? '所选来源已就绪。' : '请核对标出的入口、条件文件或读取失败的仓库。';
      } finally { if (job === controller) { job = null; controls(); } }
    }
    function close() { job?.abort(); job = null; if (dialog.open) dialog.close(); }
    function show(value) {
      model = value;
      get('knowledgeBulkMode').value = get('knowledgeMode').value;
      get('knowledgeBulkVersion').value = get('knowledgeVersion').value;
      get('knowledgeBulkPrefixes').checked = get('knowledgePrefixes').checked;
      const repositories = new Map(A.state.repositories.map(item => [item.path, item.name]));
      if (!repositories.has(A.state.root)) repositories.set(A.state.root, A.state.root.split(/[\\/]/).pop());
      list.replaceChildren(); info.textContent = '';
      rows = [...repositories].map(([path, name]) => {
        const row = document.createElement('section'), label = document.createElement('label'), check = document.createElement('input'), details = document.createElement('div');
        row.className = 'knowledge-bulk-row'; check.type = 'checkbox'; check.addEventListener('change', controls);
        label.append(check, name); row.append(label, details); list.append(row);
        return { path, name, check, details };
      });
      controls(); dialog.showModal();
    }
    all.addEventListener('change', () => { for (const row of rows) row.check.checked = all.checked; controls(); });
    read.addEventListener('click', load);
    submit.addEventListener('click', () => {
      const chosen = selected();
      if (job || !chosen.length || !chosen.every(ready)) return;
      try {
        const count = add(chosen.map(({ catalog, name, entry, filter }) => ({ repositoryRoot: catalog.root, repository: name,
          branch: catalog.branch, path: entry.value, title: catalog.maps.find(item => item.path === entry.value).title,
          filterPath: filter.value, prefixes: get('knowledgeBulkPrefixes').checked, mode: get('knowledgeBulkMode').value,
          version: get('knowledgeBulkVersion').value.trim(), module: '', overrides: {} })));
        close(); status('已加入 ' + count + ' 份来源，已有 ' + (chosen.length - count) + ' 份。可核对全部来源并保存方案。');
      } catch (cause) { info.textContent = cause.message; }
    });
    get('knowledgeBulkClose').addEventListener('click', close);
    dialog.addEventListener('cancel', close);
    A.events.on('workspace:willChange', close);
    return { show };
  }
  root.DitaKnowledgeBulkSources = { createController };
})(window);
