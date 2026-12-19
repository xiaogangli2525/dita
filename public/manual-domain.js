// @ts-check
'use strict';
(function (root) {
  const oxygen = typeof module !== 'undefined' ? require('./oxygen-core') : root.DitaOxygenCore;
  const resolver = typeof module !== 'undefined' ? require('./publication-resolver') : root.DitaPublicationResolver;
  const publication = typeof module !== 'undefined' ? require('./publication-core') : root.DitaPublication;
  const notesCore = typeof module !== 'undefined' ? require('./footnotes-core') : root.DitaFootnotesCore;
  const domain = typeof module !== 'undefined' ? require('./manual-core') : root.DitaManualCore;
  const xml = typeof module !== 'undefined' ? require('./xml-source') : root.DitaXmlSource;
  const profiling = typeof module !== 'undefined' ? require('./profiling-core') : root.DitaProfiling;
  const discovery = typeof module !== 'undefined' ? require('./model-discovery') : root.DitaModelDiscovery;
  const rulesCore = typeof module !== 'undefined' ? require('./note-rules-core') : root.DitaNoteRulesCore;

  // Snapshot-in, derived-data-out. No application state, DOM, IO or editor core.
  /** @typedef {import('./data-contracts').ManualSnapshot} Snapshot
   * @typedef {Snapshot['files']} Files
   * @typedef {import('./data-contracts').XmlSourceElement} Xml
   * @typedef {ReturnType<typeof profiling.compile>|null} Profile
   * @typedef {ReturnType<typeof publication.preparePublication>} Publication
   * @typedef {ReturnType<typeof notesCore.listFootnotes>[number]} Note
   * @typedef {ReturnType<typeof rulesCore.project>} Projection
   * @typedef {{useRules?:boolean,prefixes?:boolean,requireNoteReview?:boolean}} Options
   * @typedef {{xmlPath:string,name:string}} Location
   * @typedef {{xmlPath:string,path:string,label:string,conditions:string[]}} Usage
   * @param {Snapshot} snapshot */
  const profileOf = snapshot => snapshot.filter ? profiling.compile(snapshot.filter.current) : null;

  /** @param {Snapshot} snapshot */
  function discoverModels(snapshot, profile = profileOf(snapshot)) {
    let topics;
    try { topics = resolver.resolveConrefsDetailed(snapshot.files, profile).files; }
    catch { topics = snapshot.files; } // Expose declarations before publication reports unavailable reuse or branches.
    const files = new Map(topics);
    if (snapshot.map.source) files.set(snapshot.path || snapshot.map.path, { path: snapshot.path || snapshot.map.path, current: snapshot.map.source });
    return discovery.discover(files, profile);
  }

  /** @param {Snapshot} snapshot */
  function listModels(snapshot) {
    const configured = (snapshot.noteRules?.config.rules || [])
      .filter(rule => snapshot.files.has(rule.path))
      .flatMap(rule => rule.decisions.flatMap(part => part.models));
    return [...new Set([...discoverModels(snapshot).models, ...configured])].sort();
  }

  /** @param {string} source @param {Profile} profile @param {Xml} tree */
  function revisionCheck(source, profile, tree) {
    /** @type {{containerStart:number,token:import('./data-contracts').XmlSourceToken}[]} */
    const excluded = [];
    if (!source.includes('<?oxy_')) return { source, excluded, count: 0, pending: false };
    /** @type {ReturnType<NonNullable<Profile>['excludedRanges']>|undefined} */
    let ranges;
    const changes = oxygen.collectOxyTrackedChanges(source, token => {
      if (!profile) return false;
      ranges ||= profile.excludedRanges(tree);
      let low = 0, high = ranges.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (ranges[mid][1] <= token.start) low = mid + 1; else high = mid;
      }
      const range = ranges[low];
      if (!range || token.start < range[0] || token.end > range[1]) return false;
      excluded.push({ containerStart: range[0], token });
      return true;
    });
    return { source, excluded, count: changes.length, pending: changes.some(change => change.type !== 'comment' && change.id?.startsWith('dita-')) };
  }

  /** @param {Snapshot} snapshot @param {Files} files @param {string} model @param {Profile} profile */
  function projectIssues(snapshot, files, model, profile) {
    /** @type {{path:string,message:string,location?:unknown}[]} */
    const issues = [];
    /** @type {Map<string,ReturnType<typeof revisionCheck>>} */
    const excludedRevisions = new Map();
    let oxygenRevisions = 0;
    if (snapshot.noteRules?.error) issues.push({ path: '.dita-note-rules.json', message: snapshot.noteRules.error });
    if (snapshot.projectError) issues.push({ path: '.dita-project.json', message: snapshot.projectError });
    if (model && snapshot.project.models.length && !snapshot.project.models.includes(model)) {
      issues.push({ path: snapshot.path, message: '型号不在项目清单中：' + model });
    }
    const inputs = new Map(files);
    if (typeof snapshot.content === 'string' && !inputs.has(snapshot.path)) inputs.set(snapshot.path, { path: snapshot.path, current: snapshot.map.source ?? snapshot.content });
    for (const [path, file] of inputs) {
      try {
        const tree = xml.inspectSource(file.current);
        const revisions = revisionCheck(file.current, profile, tree);
        if (revisions.excluded.length) excludedRevisions.set(path, revisions);
        if (files.has(path)) oxygenRevisions += revisions.count;
        if (revisions.pending) issues.push({ path, message: '尚有未处理的 Oxygen 修订，请先接受或拒绝后再交付或发布知识库' });
        resolver.walk(tree, (node, ancestors) => {
          if (profile && [...ancestors, node].some(parent => !profile.keep(parent))) return;
          if (model && path === snapshot.path && snapshot.map.source && !domain.matches(domain.conditions(node, ancestors), model, profile)) return;
          const unknown = domain.checkModels(domain.productValues(domain.decode(node.attrs.product)), snapshot.project);
          if (unknown.length) issues.push({ path, message: '未登记型号：' + unknown.join('、') });
        });
      } catch (error) {
        const projectedMap = path === snapshot.path && snapshot.map.source && snapshot.map.source !== snapshot.content;
        const location = !projectedMap && error instanceof Error && 'location' in error && error.location;
        issues.push({ path, message: error instanceof Error ? error.message : String(error), ...(location ? { location } : {}) });
      }
    }
    return { issues, excludedRevisions, oxygenRevisions };
  }

  /** @param {Snapshot} snapshot @param {string} [model] @param {boolean} [validateProject] @param {Options} [options] */
  function prepare(snapshot, model, validateProject, options) {
    return xml.withInspectionCache(() => preparePublication(snapshot, model, validateProject, options));
  }

  /** @param {Snapshot} snapshot @param {string} [model] @param {boolean} [validateProject] @param {Options} [options] */
  function preparePublication(snapshot, model = '', validateProject = true, { useRules = true, prefixes = false, requireNoteReview = false } = {}) {
    const profile = profileOf(snapshot);
    const plan = resolver.planMap(snapshot.map, model, profile), files = resolver.scopeFiles(snapshot.files, plan, profile);
    /** @type {ReturnType<typeof projectIssues>['excludedRevisions']|undefined} */
    let excludedRevisions;
    let oxygenRevisions;
    if (validateProject) {
      const checked = projectIssues(snapshot, files, model, profile);
      const { issues } = checked;
      if (issues.length) throw Object.assign(new Error(issues.map(item => item.path + '：' + item.message).join('\n')), { issues });
      excludedRevisions = checked.excludedRevisions;
      oxygenRevisions = checked.oxygenRevisions;
    }
    /** @param {Files} files @param {Partial<Omit<Projection,'files'>>} [projection] */
    const publish = (files, projection = {}) => {
      const checked = new Map(excludedRevisions);
      /** @type {NonNullable<Parameters<typeof resolver.resolveConrefsDetailed>[2]>} */
      const guardReuse = (path, node, attrs) => {
        let revisions = checked.get(path);
        if (!revisions || !profile || !profile.keep({ attrs })) return;
        const source = files.get(path)?.current;
        if (source === undefined) throw Error('无法读取复用来源：' + path);
        if (revisions.source !== source) {
          revisions = revisionCheck(source, profile, xml.inspectSource(source));
          checked.set(path, revisions);
        }
        // A fragment copied out of an excluded ancestor can surface in retained content.
        const end = node.close?.end ?? node.end;
        if (revisions.excluded.some(({ containerStart, token }) => containerStart <= node.start && node.start <= token.start && token.end <= end)) {
          return '复用目标包含不完整的 Oxygen 修订，请先修复原文';
        }
      };
      return publication.preparePublication({
        map: snapshot.map, files, model, profile, plan, guardReuse: checked.size ? guardReuse : undefined,
        ruleConfirmed: projection.confirmed, ruleExclusions: projection.excluded
      });
    };
    // Resolve actual uses before deciding which original notes can affect delivery.
    const baseline = useRules && model ? publish(files) : null;
    const activeOrigins = baseline ? new Set(baseline.notes.map(note => note.origin.path + '\n' + note.origin.start)) : undefined;
    /** @type {Partial<Omit<Projection,'files'>> & {files:Files}} */
    const projection = useRules ? rulesCore.project(files, snapshot.noteRules?.config ?? null, model, {
      prefixes, profile: profile ?? undefined, activeOrigins,
      knownModels: [...(snapshot.project.models || []), ...discoverModels(snapshot, profile).models]
    }) : { files };
    if (projection.issues?.length || requireNoteReview && projection.noteReview?.length) {
      const issues = [...(projection.issues || []), ...(projection.noteReview || [])];
      const message = issues.some(item => item.kind === 'model-scope') ?
        '有注脚的型号范围需要核对，请使用独立规则后再导出' :
        issues.some(item => item.kind === 'stale-rule') ? '注脚规则已过期，请重新核对后导出' :
          '有型号注脚需核对，请启用明确型号前缀筛选或确认独立规则';
      throw Object.assign(new Error(message), { issues });
    }
    const result = baseline && !projection.applied && !projection.prefixApplied ? baseline : publish(projection.files, projection);

    Object.assign(result.report, {
      ruleApplied: projection.applied || 0,
      ruleFilteredParts: projection.filteredParts || 0,
      prefixCandidates: projection.prefixCandidates || 0,
      prefixApplied: projection.prefixApplied || 0,
      prefixExcluded: projection.prefixExcluded || 0
    });
    if (profile) result.report.filteredElements = (result.report.filteredElements || 0) + (projection.prefixProfileFiltered || 0);
    return { ...result, oxygenRevisions, noteReview: projection.noteReview || [] };
  }

  /** @param {Publication['notes']} published @param {Files} files */
  function sourceNotes(published, files) {
    /** @type {Map<string,Map<number,Note>>} */
    const originals = new Map();
    return published.map((note, index) => {
      const origin = note.origin;
      let byStart = originals.get(origin.path);
      if (!byStart) {
        const file = files.get(origin.path);
        if (!file) throw new Error('无法读取注脚来源：' + origin.path);
        byStart = new Map(notesCore.listFootnotes(file.current, origin.path).map(item => [item.start, item]));
        originals.set(origin.path, byStart);
      }
      const source = byStart.get(origin.start);
      if (!source) throw new Error('无法定位引用源：' + origin.path);
      const rendered = note.xml === source.before ? source : notesCore.listFootnotes(note.xml)[0];
      return {
        ...source, usages: /** @type {Usage[]} */ ([]), sourceNote: source, index, number: note.number, label: note.label,
        text: rendered.text, conditions: note.conditions, common: note.common, unmarked: note.unmarked,
        reused: Boolean(note.key) || note.path !== origin.path || source.referenced, publicationPath: note.path
      };
    });
  }

  /** @param {Files} files */
  function sourceLocations(files) {
    /** @type {Map<string, Map<number,Location>>} */
    const locations = new Map();
    for (const [path, file] of files) {
      /** @type {Map<number,Location>} */
      const nodes = new Map();
      /** @param {Xml} node @param {number[]} indexes */
      function visit(node, indexes) {
        nodes.set(node.start, { xmlPath: indexes.join('/'), name: node.name });
        node.children.filter(child => child.kind === 'element').forEach((child, index) => visit(child, [...indexes, index]));
      }
      visit(xml.inspectSource(file.current), []);
      locations.set(path, nodes);
    }
    return locations;
  }

  /** @param {ReturnType<typeof sourceNotes>} notes @param {Publication['calls']} calls @param {ReturnType<typeof sourceLocations>} locations */
  function attachUsages(notes, calls, locations) {
    /** @type {Map<string, Map<string,Usage>>} */
    const bySource = new Map();
    // Block reuse counts as a use even when its individual markers cannot be
    // edited in place. A named definition is not an extra use.
    for (const call of calls) {
      if (call.origin || call.definition) continue;
      const note = notes[call.number - 1], location = locations.get(call.site.path)?.get(call.site.start);
      if (!note || !location || location.name !== call.site.name) continue;
      const sourceKey = note.path + '\n' + note.xmlPath, uses = bySource.get(sourceKey) || new Map();
      const id = call.site.path + '\n' + location.xmlPath;
      if (!uses.has(id)) uses.set(id, { path: call.site.path, xmlPath: location.xmlPath, label: note.label, conditions: call.conditions || note.conditions });
      bySource.set(sourceKey, uses);
    }
    for (const note of notes) note.usages = [...(bySource.get(note.path + '\n' + note.xmlPath)?.values() || [])];
  }

  /** @param {Snapshot} snapshot */
  function listNotes(snapshot, model = '') {
    return xml.withInspectionCache(() => collectNotes(snapshot, model));
  }

  /** @param {Snapshot} snapshot @param {string} model */
  function collectNotes(snapshot, model) {
    const data = preparePublication(snapshot, model, false, { useRules: false });
    const notes = sourceNotes(data.notes, snapshot.files), locations = sourceLocations(snapshot.files);
    const calls = data.calls.flatMap(call => {
      const location = locations.get(call.site.path)?.get(call.site.start), note = notes[call.number - 1];
      return location && location.name === call.site.name && ['fn', 'xref'].includes(location.name) ?
        [{ ...call, path: call.site.path, xmlPath: location.xmlPath, note }] : [];
    });
    attachUsages(notes, data.calls, locations);
    return { notes, calls, models: discoverModels(snapshot).models, report: data.report };
  }

  /** @param {Snapshot} snapshot */
  function saveCandidates(snapshot) {
    const paths = new Set([snapshot.path, ...snapshot.files.keys(), ...(snapshot.filter ? [snapshot.filter.path] : [])]);
    return [...paths].map(path => snapshot.buffers.get(path)).filter(file => file !== undefined).filter(file => file.dirty);
  }

  /** @param {Pick<Note,'before'|'context'|'conditions'>} note */
  const noteRevision = note => JSON.stringify([note.before, note.context, note.conditions]);
  /** @param {Projection['issues']} issues @param {(text:string)=>string|Promise<string>} digest */
  function describeNoteIssues(issues, digest) {
    return Promise.all((issues || []).filter(item => ['prefix', 'model-scope', 'stale-rule'].includes(item.kind)).map(async item => {
      const { path, kind, message, note } = item;
      const locator = { path, kind, message, xmlPath: note?.xmlPath || item.xmlPath };
      if (!note) return locator;
      let line = 1;
      for (let index = 0; index < note.start; index++) if (note.source[index] === '\n') line++;
      const text = note.text.replace(/\s+/g, ' ').trim();
      return { ...locator, line, excerpt: text.length > 180 ? text.slice(0, 180) + '…' : text, fingerprint: await digest(noteRevision(note)) };
    }));
  }

  const api = { prepare, listNotes, saveCandidates, discoverModels, listModels, describeNoteIssues, noteRevision };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaManualDomain = api;
})(typeof window === 'undefined' ? globalThis : window);
