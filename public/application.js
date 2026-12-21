// @ts-check
'use strict';
(function (root) {
  // Buildless composition root. Modules receive declared capability subsets;
  // DitaApp remains a compatibility surface for the page and integrations.
  /**
   * @typedef {Record<string,unknown>} Registry
   * @typedef {(context:Readonly<Registry>)=>object|void} Factory
   * @typedef {{name:string,create?:Factory,ports?:string[],requires?:string[],expose?:string[],writable?:string[]}} Definition
   * @param {Registry} host @param {Definition[]} definitions
   */
  function compose(host, definitions) {
    const names = new Set(), available = new Set(Object.keys(host));
    for (const feature of definitions) {
      if (names.has(feature.name) || Object.hasOwn(host, feature.name)) throw new Error('重复初始化功能：' + feature.name);
      names.add(feature.name); available.add(feature.name);
    }
    for (const feature of definitions) {
      for (const key of feature.expose || []) {
        if (available.has(key)) throw new Error('重复公开接口：' + key);
        available.add(key);
      }
    }
    // Validate the complete plan before any factory installs DOM listeners.
    const ready = new Set(Object.keys(host));
    for (const feature of definitions) {
      if (typeof feature.create !== 'function') throw new Error('缺少功能工厂：' + feature.name);
      if (new Set(feature.ports).size !== (feature.ports?.length || 0)) throw new Error(feature.name + ' 重复声明接口');
      for (const key of feature.ports || []) if (!available.has(key)) throw new Error(feature.name + ' 依赖未知接口：' + key);
      for (const key of feature.writable || []) if (!feature.ports?.includes(key) || !Object.hasOwn(host, key)) throw new Error(feature.name + ' 声明了无效的可写接口：' + key);
      for (const key of feature.requires || []) if (!ready.has(key)) throw new Error(feature.name + ' 初始化前需要：' + key);
      ready.add(feature.name); (feature.expose || []).forEach(key => ready.add(key));
    }
    for (const feature of definitions) {
      const ports = {};
      for (const key of feature.ports || []) Object.defineProperty(ports, key, {
        enumerable: true, get: () => host[key],
        ...(feature.writable?.includes(key) ? { set: (/** @type {unknown} */ value) => { host[key] = value; } } : {})
      });
      const controller = feature.create?.(Object.freeze(ports)) || {};
      host[feature.name] = controller;
      for (const key of feature.expose || []) Object.defineProperty(host, key, { enumerable: true, get: () => Reflect.get(controller, key) });
    }
    return host;
  }
  /** @param {unknown} value @param {string} key @returns {unknown} */
  function read(value, key) {
    return value && (typeof value === 'object' || typeof value === 'function') ? Reflect.get(value, key) : undefined;
  }
  /** @param {unknown} owner @param {string} name @param {unknown[]} args @returns {unknown} */
  function invoke(owner, name, ...args) {
    const method = read(owner, name);
    if (typeof method !== 'function') throw Error('缺少接口：' + name);
    return Reflect.apply(method, owner, args);
  }
  /** @param {Readonly<Registry>} ports
   * @returns {ports is Readonly<Registry> & {state:{activePath:string},api:{token:string},setStatus(message:string,error:boolean):void}} */
  function hasSession(ports) {
    return typeof read(ports.state, 'activePath') === 'string' && typeof read(ports.api, 'token') === 'string' &&
      typeof ports.setStatus === 'function';
  }
  /** @param {Registry} host @param {Registry} views @param {object} [catalog] */
  function start(host, views, catalog = root) {
    /**
     * @param {string} name @param {string} module @param {string} method @param {string} ports
     * @param {string[]} [requires] @param {{views?:unknown,writable?:string[],expose?:string[],create?:Factory,adapt?:(context:Readonly<Registry>)=>object}} [extra]
     * @returns {Definition}
     */
    const feature = (name, module, method, ports, requires = [], extra = {}) => ({
      name, ports: ports.split(' '), requires,
      create: extra.create ?? (typeof read(read(catalog, module), method) === 'function' ? context => {
        const instance = invoke(read(catalog, module), method, extra.adapt ? extra.adapt(context) : context, extra.views);
        if (instance && (typeof instance === 'object' || typeof instance === 'function')) return instance;
      } : undefined),
      expose: extra.expose, writable: extra.writable
    });
    // Keep the existing menu and toolbar ports synchronous to construct.
    // Create heavy controllers only after their scripts load in this workspace.
    /** @param {'ai'|'knowledge'} group @param {string} buttonId @param {string} module @returns {Factory} */
    const deferred = (group, buttonId, module) => context => {
      const button = root.DitaAppDom.required(buttonId);
      if (!hasSession(context)) throw Error('缺少工作区上下文：' + module);
      const session = context;
      /** @type {unknown} */
      let controller;
      let pending = 0;
      /** @param {'show'|'configure'} method */
      async function open(method) {
        const token = session.api.token, path = session.state.activePath;
        const request = ++pending;
        try {
          if (!controller) {
            button.setAttribute('aria-busy', 'true');
            await invoke(read(catalog, 'DitaFeatureLoader'), 'load', group);
            if (request !== pending || token !== session.api.token || path !== session.state.activePath) return;
            controller = invoke(read(catalog, module), 'createController', context);
          }
          return await invoke(controller, method);
        } catch (error) {
          if (request === pending && token === session.api.token && path === session.state.activePath)
            session.setStatus(error instanceof Error ? error.message : String(error), true);
        } finally {
          if (request === pending) button.removeAttribute('aria-busy');
        }
      }
      const show = () => open('show');
      if (group === 'ai') button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', show);
      return group === 'ai' ? { show, configure: () => open('configure') } :
        { show, get lastManifest() { return read(controller, 'lastManifest') ?? null; } };
    };
    return compose(host, [
      feature('manual', 'DitaManualService', 'createManualService', 'state api project noteRuleStore'),
      feature('noteRuleStore', 'DitaNoteRuleStore', 'createController', 'state api events'),
      feature('noteRules', 'DitaNoteRules', 'createController', 'state api events manual noteRuleStore setStatus', ['manual', 'noteRuleStore']),
      feature('project', 'DitaProject', 'createProjectController', 'state api events manual setStatus', ['manual']),
      feature('knowledgeBase', 'DitaKnowledge', 'createController', 'state api events manual ditaCore project downloadText setStatus workspace noteRules', ['manual', 'project', 'noteRules'], {
        create: deferred('knowledge', 'knowledgeButton', 'DitaKnowledge')
      }),
      feature('notePresentation', 'DitaFootnotePresentation', 'createController', 'state dom events manual', ['manual']),
      feature('delivery', 'DitaExport', 'createExportController', 'state dom api manual noteRules ditaCore setStatus toast bodyNavigation navigateToSource downloadText showLoading hideLoading', ['manual'], {
        expose: ['openModelExport', 'releaseExportPreview', 'previewMapHtml', 'previewMapMd', 'exportMapToHtmlFile', 'exportMapToMarkdownFile', 'lastDeliveryRecord', 'lastExportReport']
      }),
      feature('save', 'DitaSave', 'createSaveController', 'state api events manual saving refreshChrome refreshFiles validateXml setStatus toast', ['manual'], { writable: ['saving'] }),
      feature('maps', 'DitaMapController', 'createMapController', 'state session dom api events setStatus setFileContent openFile', [], { views: views.maps }),
      feature('documents', 'DitaDocuments', 'createDocumentController', 'state session api events maps openFile setFileContent setMode setStatus save validateXml downloadXML', ['save', 'maps'], { views: views.documents }),
      feature('remoteLibraries', 'DitaRemoteLibraries', 'createController', 'state api events setStatus', [], { views: views.remoteLibraries }),
      feature('gitCommit', 'DitaGitCommit', 'createController', 'state api events refreshChrome setStatus', [], { views: views.gitCommit }),
      feature('tracking', 'DitaTracking', 'createController', 'state dom api events setFileContent setStatus toast'),
      feature('drafts', 'DitaDrafts', 'createDraftController', 'state api events openFile setFileContent setStatus toast downloadXML'),
      feature('authorSelection', 'DitaAuthorSelection', 'createController', 'state dom api events ditaCore tracking applyAuthorEdit', ['tracking']),
      feature('appearance', 'DitaAppearance', 'createController', 'theme authorSelection', ['authorSelection']),
      feature('bodyNavigation', 'DitaBodyNavigation', 'createController', 'state dom api events authorSelection openFile setMode setStatus', ['authorSelection']),
      feature('aiAuthoring', 'DitaAiAuthoring', 'createController', 'state dom api events manual authorSelection bodyNavigation navigateToSource openFile setFileContent validateXml setStatus shell', ['manual', 'authorSelection', 'bodyNavigation'], {
        create: deferred('ai', 'aiButton', 'DitaAiAuthoring')
      }),
      feature('search', 'DitaSearch', 'createSearchController', 'state api events manual bodyNavigation navigateToSource', ['manual', 'bodyNavigation']),
      feature('authorCommands', 'DitaAuthorCommands', 'createController', 'state dom ditaCore authorSelection applyAuthorEdit validateXml', ['authorSelection'], {
        adapt: c => ({ state: c.state, dom: c.dom, core: c.ditaCore, selection: c.authorSelection, apply: c.applyAuthorEdit, validate: c.validateXml })
      }),
      feature('inspector', 'DitaInspector', 'createController', 'state dom events authorCommands resources shell setStatus', ['authorCommands'], {
        adapt: c => ({ state: c.state, dom: c.dom, events:c.events, commands: c.authorCommands, editResource: (/** @type {Element} */ element) => invoke(c.resources, 'edit', element), openNotes: () => invoke(c.shell, 'openPanel', 'notes'), status: c.setStatus })
      }),
      feature('resources', 'DitaResources', 'createResourceController', 'state dom api events ditaCore manual authorSelection authorCommands setFileContent setStatus', ['manual', 'authorSelection', 'authorCommands']),
      feature('footnotes', 'DitaFootnotes', 'createPanel', 'state dom api events manual notePresentation project noteRules authorSelection authorNotes bodyNavigation shell topicSurface openFile setFileContent setMode setStatus applyAuthorEdit', ['manual', 'project', 'notePresentation', 'authorSelection', 'bodyNavigation']),
      feature('authorNotes', 'DitaAuthorNotes', 'createController', 'state dom events ditaCore project authorSelection footnotes shell applyAuthorEdit setStatus toast', ['project', 'authorSelection', 'footnotes']),
      feature('authorBlocks', 'DitaAuthorBlocks', 'createController', 'state dom events authorSelection setStatus toast', ['authorSelection']),
      feature('editorTools', 'DitaEditorTools', 'createController', 'state dom api events authorSelection authorNotes resources authorBlocks setStatus setFileContent setMode toast', ['authorSelection', 'authorNotes', 'resources', 'authorBlocks']),
      feature('noteReuse', 'DitaNoteReuse', 'createController', 'state dom api events ditaCore manual notePresentation authorSelection setStatus', ['manual', 'notePresentation', 'authorSelection']),
      feature('authorContext', 'DitaAuthorContext', 'createController', 'state dom events authorSelection editorTools authorBlocks authorCommands resources noteReuse setStatus', ['authorSelection', 'editorTools', 'authorBlocks', 'authorCommands', 'resources', 'noteReuse']),
      feature('clipboard', 'DitaClipboard', 'createController', 'state dom ditaCore authorSelection setStatus toast', ['authorSelection'], {
        adapt: c => ({ state: c.state, dom: c.dom, core: c.ditaCore, selection: c.authorSelection, status: c.setStatus, toast: c.toast })
      }),
      feature('authorInput', 'DitaAuthorInput', 'createController', 'state dom events authorSelection authorCommands setStatus toast', ['authorSelection', 'authorCommands']),
      feature('shell', 'DitaWorkspaceShell', 'createController', 'state dom events footnotes inspector setMode', ['footnotes', 'inspector'])
    ]);
  }
  const api = { compose, start };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaApplication = api;
})(typeof window === 'undefined' ? globalThis : window);
