// @ts-check
'use strict';
(function (root) {
  const nativeTracking = typeof module !== 'undefined' ? require('../oxygen-tracking') : root.DitaOxygenTracking;
  const sessions = typeof module !== 'undefined' ? require('./review-session') : root.DitaReviewSession;
  const bodyLocations = typeof module !== 'undefined' ? require('./review-locations') : root.DitaReviewLocations;
  const views = typeof module !== 'undefined' ? require('./review-view') : root.DitaReviewView;
  const progress = typeof module !== 'undefined' ? require('./review-store') : root.DitaReviewStore;
  /** @typedef {import('../data-contracts').DocumentState} DocumentState */
  /** @typedef {import('../data-contracts').ReviewDecision} ReviewDecision */
  /** @typedef {import('./review-contracts').ReviewFrame} ReviewFrame */
  /** @typedef {import('../data-contracts').OxygenChange} OxygenChange */
  /** @param {unknown} error */
  const errorMessage = error => error instanceof Error ? error.message : String(error);
  /** @param {import('./review-contracts').ReviewControllerPorts} ports */
  function createReviewController({ state, dom, ditaCore, setFileContent, updateVisual, renderTabs, updateHistoryButtons, setStatus, topicSurface }) {
    const { inlineDiff } = ditaCore;
    const diskBaselineNote = 'Git 基线不可用，显示与覆盖前磁盘版本的差异';
    const REVIEW_CONTEXT_SIZE = 3;
    const reviewView = views.createReviewView({ document: dom.visualEditor?.ownerDocument || root.document, diff: dom.diff, inlineDiff });
    let storage;
    try { storage = root.localStorage; }
    catch (error) { console.warn('无法读取审阅进度存储', error); }
    const reviewStore = progress.createReviewStore(storage);
    /** @type {DocumentState | null} */
    let reviewSurface = null;
    let reviewingMap = false, oxygenError = '';
    /** @param {DocumentState} file @returns {OxygenChange[]} */
    function collectOxygen(file) {
      try {
        if (root.DitaOxygenCore?.hasUnsupportedChanges(file.current)) oxygenError = '含尚不支持的 Oxygen 属性或 CDATA 修订，请在 Oxygen 中处理';
        return ditaCore.collectOxyTrackedChanges?.(file.current) || [];
      } catch (error) { oxygenError = file.path + '：' + errorMessage(error); return []; }
    }
    const session = sessions.createReviewSession({ state, progress: reviewStore });
    const resetReviewSnapshot = session.resetTopic, decisionsFor = session.decisionsFor;
    /** @param {DocumentState} file */
    const reviewFrame = (file, inManual = reviewingMap) => session.frame(file, inManual);
    /** @param {DocumentState} file */
    const reviewSnapshotCanReuse = (file, inManual = false) => session.canReuse(file, inManual);
    const { clear: clearReviewLocations, mark: markReviewLocations, focus: focusReviewGroup } = bodyLocations.createReviewLocations({
      visualEditor: dom.visualEditor, legend: dom.reviewPane?.querySelector('.review-legend'),
      inspectSource: ditaCore.inspectSource || root.DitaXmlSource?.inspectSource,
      ditaCore, decisionFor: session.decision, setStatus
    });

    /** @param {string} source */
    function conditionIndex(source) {
      /** @type {{start:number,end:number,label:string}[]} */
      const spans = [];
      const offsets = [0];
      for (const match of source.matchAll(/\r\n|\r|\n/g)) offsets.push(match.index + match[0].length);
      /** @param {import('../data-contracts').XmlSourceElement} node */
      function visit(node) {
        for (const key of ['product','platform','audience','otherprops','props']) {
          if (node.attrs[key]) spans.push({start:node.start,end:node.close?.end ?? node.end,label:key+'='+node.attrs[key]});
        }
        for (const child of node.children) if (child.kind === 'element') visit(child);
      }
      try {
        const tree = (ditaCore.inspectSource || root.DitaXmlSource?.inspectSource)?.(source);
        if (tree) visit(tree);
      } catch { /* Malformed source is still reviewable via the raw diff. */ }
      /** @param {number | undefined} line */
      return line => {
        if (!line || line > offsets.length) return [];
        const start = offsets[line-1], end = offsets[line] ?? source.length;
        return spans.filter(span => span.start < end && span.end > start).map(span => span.label);
      };
    }
    /** @param {HTMLElement | DocumentFragment} container @param {ReviewFrame} frame @param {import('./review-contracts').DiffGroup[]} groups */
    function appendGitGroups(container, frame, groups) {
      let changed = 0;
      const before = conditionIndex(frame.baseline), after = conditionIndex(frame.current);
      for (const [index, group] of groups.entries()) {
        if (group.type === 'same') {
          container.append(reviewView.context(group.rows));
          continue;
        }
        const { key, number, decision } = session.registerGroup(frame, index, group);
        changed += group.rows.length;
        container.append(reviewView.block({
          group, number, decision,
          conditions: ['原有条件', '当前条件'].flatMap((label, index) => {
            const values = [...new Set(group.rows.filter(row => row.type === (index ? 'new' : 'old')).flatMap(row => index ? after(row.newIndex) : before(row.oldIndex)))];
            return values.length ? [label + ' · ' + values.join(' / ')] : [];
          }),
          label: frame.inManual ? `定位 ${frame.file.path} 的变更` : `定位变更块 ${number}`,
          focus: () => focusReviewGroup(key),
          decide: decision => applyReviewedGroup(frame, index, decision)
        }));
      }
      return changed;
    }

    /** @param {DocumentState} file @param {number} count */
    function nativeMarks(file, count) {
      const active = state.filesMap.get(state.activePath);
      return dom.reviewScope?.value === 'oxygen' && (count > 0 || nativeTracking.enabled(file.current) || Boolean(active && nativeTracking.enabled(active.current)));
    }

    /** @param {DocumentState} file @param {OxygenChange} change @param {boolean} accept */
    function applyOxyChange(file, change, accept) {
      if (!file || typeof change.index !== 'number') return;
      let next;
      try { next = nativeTracking.resolveChangeForReview(file.current, change, accept); }
      catch (error) { setStatus('无法应用该修订：' + errorMessage(error), true); return; }
      setFileContent(file, next, { origin: 'review' });
      setStatus(accept ? '已接受修订' : '已拒绝修订');
      if (state.mode === 'review') {
        const activeFile = state.filesMap.get(state.activePath);
        if (activeFile && /\.ditamap$/i.test(activeFile.path)) {
          renderMapReview(activeFile);
        } else {
          updateVisual(file, true);
          renderDiff(file, true);
        }
      }
    }

    /** @param {DocumentState} file */
    function surfaceFor(file) {
      if (file.path === state.activePath) return /\.ditamap$/i.test(file.path) ?
        dom.visualEditor.querySelector('[data-map-title]') : dom.visualEditor;
      if (topicSurface) return topicSurface(file.path);
      return Array.from(dom.visualEditor.querySelectorAll('.map-topic-surface')).find(node => node.getAttribute('data-map-topic-path') === file.path);
    }

    /** @param {number} oxyIndex @param {DocumentState} file */
    function scrollToOxyChange(oxyIndex, file) {
      if (typeof oxyIndex !== 'number') return;
      const el = surfaceFor(file)?.querySelector('[data-oxy-index="' + oxyIndex + '"]');
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('oxy-flash');
      setTimeout(() => el.classList.remove('oxy-flash'), 1500);
    }

    /** @param {OxygenChange} change @param {number} oxyIndex @param {DocumentState} file */
    function createOxyChangeBlock(change, oxyIndex, file) {
      const expected = file.current, rootPath = state.activePath;
      return reviewView.oxygen(change, oxyIndex, {
        focus: () => scrollToOxyChange(oxyIndex, file),
        decide: accept => {
          if (state.activePath !== rootPath || state.filesMap.get(file.path) !== file || file.current !== expected) {
            renderActiveReview(true);
            setStatus('原文已变化，已更新审阅，请重新核对所选修订。');
            return;
          }
          applyOxyChange(file, change, accept);
        }
      });
    }
    /** @param {DocumentState | null | undefined} file */
    function renderDiff(file, resetSnapshot = false) {
      clearReviewLocations(); oxygenError = '';
      if (!file) {
        resetReviewSnapshot(null);
        showReviewEmpty('请先从左侧打开一个 Topic 或 Map，再审阅文档变更。');
        dom.reviewMeta.textContent = '';
        updateBulkButtons(false, false);
        return;
      }

      if (resetSnapshot || reviewSurface !== file || reviewingMap || !reviewSnapshotCanReuse(file)) resetReviewSnapshot(file);
      reviewSurface = file; reviewingMap = false;
      session.clearGroups();
      const fragment = document.createDocumentFragment();
      let oxyCount = 0;
      const oxyChanges = collectOxygen(file);
      if (oxyChanges.length) {
        const oxyHeader = document.createElement('div');
        oxyHeader.className = 'diff-section-header';
        oxyHeader.textContent = 'Oxygen 修订标记（' + oxyChanges.length + '）';
        fragment.append(oxyHeader);
        oxyChanges.forEach((change, idx) => {
          oxyCount++;
          fragment.append(createOxyChangeBlock(change, idx, file));
        });
      }
      const frame = reviewFrame(file, false);
      const groups = session.groups(frame, REVIEW_CONTEXT_SIZE);
      const hasGitDiff = groups.some(g => g.type !== 'same');
      if (hasGitDiff && !nativeMarks(file, oxyCount)) markReviewLocations(file, dom.visualEditor, groups, frame.keyFor, frame.baseline);
      if (oxyChanges.length && hasGitDiff) {
        const gitHeader = document.createElement('div');
        gitHeader.className = 'diff-section-header';
        gitHeader.textContent = 'Git 工作区变更';
        fragment.append(gitHeader);
      }
      const changed = appendGitGroups(fragment, frame, hasGitDiff ? groups : []);

      if (hasGitDiff || oxyCount) dom.diff.replaceChildren(fragment);
      else showReviewEmpty(oxygenError || '当前 Topic 没有待审阅的变更。修改正文或应用 AI 提案后，可在这里查看差异。');
      const decided = decisionsFor(frame).size;
      const pending = Math.max(0, session.groupCount - decided);
      updateBulkButtons(changed > 0, oxyCount > 0);

      const oxySummary = oxyCount ? oxyCount + ' 个 Oxygen 修订' : '';
      const gitSummary = changed ? changed + ' 行变更，' + pending + ' 个待审块' : '';
      const combinedSummary = [oxySummary, gitSummary].filter(Boolean).join('；') || '无变更';
      dom.reviewMeta.textContent = combinedSummary;
      if (file.reviewAgainstPreviousDisk) dom.reviewMeta.textContent += ' · ' + diskBaselineNote;
      if (file.reviewBaselineWarning) dom.reviewMeta.textContent += ' · ' + file.reviewBaselineWarning;
      if (reviewStore.warning) dom.reviewMeta.textContent += ' · ' + reviewStore.warning;
      setStatus(oxygenError || combinedSummary, Boolean(oxygenError));
    }

    /** @param {string} message */
    function showReviewEmpty(message) {
      const empty = document.createElement('p');
      empty.className = 'review-empty';
      empty.textContent = message;
      dom.diff.replaceChildren(empty);
      reviewView.refreshNavigation(state.filesMap.get(state.activePath));
    }

    /** @param {DocumentState} file */
    function renderMapReview(file) {
      clearReviewLocations(); oxygenError = '';
      const restoreAll = reviewSurface !== file || !reviewingMap;
      reviewSurface = file; reviewingMap = true;
      const { files: allFiles, warning } = manualFiles(file);
      session.prepareManual(allFiles, restoreAll);
      const changedFiles = allFiles.filter(topic => { const frame = reviewFrame(topic, true); return frame.baseline !== frame.current; });
      const fragment = document.createDocumentFragment();
      let totalOxy = 0;
      /** @type {Map<DocumentState, number>} */
      const nativeCounts = new Map();
      for (const topic of allFiles) {
        const changes = collectOxygen(topic);
        nativeCounts.set(topic, changes.length);
        if (changes.length) {
          totalOxy += changes.length;
          const section = document.createElement('section');
          section.className = 'map-review-topic';
          const header = document.createElement('div');
          header.className = 'map-review-topic-header';
          header.textContent = topic.path;
          section.append(header);
          const oxyHeader = document.createElement('div');
          oxyHeader.className = 'diff-section-header';
          oxyHeader.textContent = 'Oxygen 修订标记（' + changes.length + '）';
          section.append(oxyHeader);
          changes.forEach((change, idx) => {
            section.append(createOxyChangeBlock(change, idx, topic));
          });
          fragment.append(section);
        }
      }
      if (!changedFiles.length && !totalOxy) {
        showReviewEmpty(oxygenError || warning || '当前手册没有待审阅的变更。修改正文或应用 AI 提案后，可在这里查看差异。');
        dom.reviewMeta.textContent = warning || '无变更';
        updateBulkButtons(false, false);
        setStatus(oxygenError || warning || '完整 Map 无变更', Boolean(oxygenError));
        return;
      }
      for (const topic of changedFiles) {
        const section = document.createElement('section');
        section.className = 'map-review-topic';
        const header = document.createElement('div');
        header.className = 'map-review-topic-header';
        header.textContent = [topic.path, topic.reviewAgainstPreviousDisk && diskBaselineNote, topic.reviewBaselineWarning].filter(Boolean).join(' · ');
        section.append(header);
        const frame = reviewFrame(topic, true);
        const groups = session.groups(frame, REVIEW_CONTEXT_SIZE);
        const surface = surfaceFor(topic);
        if (!nativeMarks(topic, nativeCounts.get(topic) ?? 0)) markReviewLocations(topic, surface, groups, frame.keyFor, frame.baseline);
        appendGitGroups(section, frame, groups);
        fragment.append(section);
      }
      dom.diff.replaceChildren(fragment);
      updateBulkButtons(!warning && changedFiles.length > 0, !warning && totalOxy > 0);

      const oxySummary = totalOxy ? totalOxy + ' 个 Oxygen 修订' : '';
      const gitSummary = changedFiles.length ? changedFiles.length + ' 个 topic 有变更' : '';
      const combinedSummary = [warning, oxySummary, gitSummary].filter(Boolean).join('；') || '无变更';
      dom.reviewMeta.textContent = combinedSummary;
      if (reviewStore.warning) dom.reviewMeta.textContent += ' · ' + reviewStore.warning;
      setStatus(oxygenError || combinedSummary, Boolean(oxygenError));
    }

    /** @type {import('./review-contracts').ReviewWriter} */
    const writeReviewedFile = (file, content, options) => {
      return setFileContent(file, content, { ...options, origin: 'review' });
    };

    /** @param {DocumentState} file @param {string} content */
    function validateGitCandidate(file, content) {
      try { ditaCore.parseXml(content); }
      catch (error) { throw new Error(file.path + '：' + errorMessage(error), { cause: error }); }
    }

    function renderActiveReview(refreshSurface = false) {
      const active = state.filesMap.get(state.activePath);
      if (active && refreshSurface) updateVisual(active, true);
      if (active && /\.ditamap$/i.test(active.path)) renderMapReview(active);
      else renderDiff(active, false);
    }

    /** @param {ReviewFrame} frame @param {number} index @param {ReviewDecision | null} decision */
    function applyReviewedGroup(frame, index, decision) {
      if (!session.isCurrent(frame)) {
        renderActiveReview(true);
        setStatus('原文已变化，已更新审阅，请重新核对所选变更块。');
        return;
      }
      try { session.decide(frame, new Map([[index, decision]]), writeReviewedFile, validateGitCandidate); }
      catch (error) {
        setStatus('无法应用该变更块。若首尾标签分属不同块，请在源码模式一并修改，或核对后使用批量审阅。' + errorMessage(error), true);
        return;
      }
      renderTabs();
      updateHistoryButtons();
      renderActiveReview();
      const location = frame.inManual ? ' ' + frame.file.path + ' 的' : '';
      setStatus(decision === null ? `已撤销${location || '该'}审阅决定` :
        `已${decision === 'accept' ? '接受' : '拒绝'}${location}所选变更块`);
    }

    /** @param {DocumentState} map */
    function manualFiles(map) {
      const files = new Set([map]);
      let missing = 0;
      for (const path of state.mapAuthorPaths || []) {
        const topic = state.filesMap.get(path);
        if (topic) files.add(topic);
        else missing++;
      }
      const warning = missing ? missing + ' 个章节未加载，暂不能批量处理' : '';
      return { files: [...files], warning };
    }

    // Changing scope affects what a bulk decision edits. Always let the
    // reviewer opt in, even when only one source has changes.
    dom.reviewSwitchScope?.addEventListener('click', () => {
      const scope = dom.reviewScope;
      if (!scope) return;
      scope.value = scope.value === 'git' ? 'oxygen' : 'git';
      scope.dispatchEvent(new Event('change', { bubbles: true }));
      scope.focus({ preventScroll: true });
    });
    /** @param {boolean} git @param {boolean} oxygen */
    function updateBulkButtons(git, oxygen) {
      reviewView.refreshNavigation(state.filesMap.get(state.activePath));
      const scope = dom.reviewScope?.value || 'git';
      const available = scope === 'oxygen' ? oxygen : git;
      dom.acceptAllButton.disabled = !available;
      dom.rejectAllButton.disabled = !available;
      const switcher = dom.reviewSwitchScope;
      if (switcher) {
        switcher.hidden = available || !(git || oxygen);
        switcher.textContent = oxygen ? 'Git 无变更，切换到 Oxygen 修订' : '无 Oxygen 修订，切换到 Git 变更';
      }
      const label = scope === 'oxygen' ? 'Oxygen 跟踪修订' : 'Git 工作区变更';
      dom.acceptAllButton.title = '接受全部' + label;
      dom.rejectAllButton.title = '拒绝全部' + label;
    }
    /** @param {boolean} accept */
    function reviewAll(accept) {
      const target = state.filesMap.get(state.activePath);
      if (!target) return;
      const { files, warning } = /\.ditamap$/i.test(target.path) ? manualFiles(target) : { files: [target], warning: '' };
      if (warning) { setStatus(warning, true); return; }
      const scope = dom.reviewScope?.value || 'git';
      if (scope === 'oxygen') {
        // Validate every restored document before changing any buffer in a Map.
        /** @type {Map<DocumentState, string>} */
        const prepared = new Map();
        try { for (const file of files) prepared.set(file, nativeTracking.resolveForReview(file.current, accept)); }
        catch (error) { setStatus('无法批量应用修订：' + errorMessage(error), true); return; }
        for (const [file, content] of prepared) setFileContent(file, content, { origin: 'review' });
      } else {
        const inManual = /\.ditamap$/i.test(state.activePath);
        const frames = files.map(file => reviewFrame(file, inManual));
        if (frames.some(frame => !session.isCurrent(frame))) {
          renderActiveReview(true); setStatus('原文已变化，已更新审阅，请重新核对后再批量处理。'); return;
        }
        /** @type {Map<ReviewFrame,Map<number,ReviewDecision>>} */
        const batch = new Map();
        for (const frame of frames) {
          /** @type {Map<number,ReviewDecision>} */
          const decisions = new Map();
          session.groups(frame, REVIEW_CONTEXT_SIZE).forEach((group, index) => {
            if (group.type !== 'same') decisions.set(index, accept ? 'accept' : 'reject');
          });
          batch.set(frame, decisions);
        }
        try { session.decideBatch(batch, writeReviewedFile, validateGitCandidate); }
        catch (error) { setStatus('无法批量应用 Git 变更。' + errorMessage(error), true); return; }
      }
      const active = state.filesMap.get(state.activePath);
      if (active) {
        updateVisual(active, true);
        if (/\.ditamap$/i.test(active.path)) renderMapReview(active); else renderDiff(active, scope === 'oxygen');
      }
      setStatus(`${scope === 'oxygen' ? 'Oxygen 修订' : 'Git 工作区变更'}：已${accept ? '接受' : '拒绝'}全部；保存后写入磁盘`);
    }

    return { resetReviewSnapshot, renderDiff, renderMapReview, reviewAll, restoreDecisions: session.restoreDecisions,
      rebaseReviewEdit: (/** @type {DocumentState} */ file, /** @type {string} */ previous) => reviewStore.rebaseEdit(state, file, previous) };
  }
  const api = { createReviewController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaReview = api;
})(typeof window === 'undefined' ? globalThis : window);
