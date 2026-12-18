export {};
declare global {
  var DitaMarkdownStructures: typeof import('../public/delivery/markdown-structures');
  var DitaDeliveryImages: typeof import('../public/delivery/delivery-images');
  var DitaEditorFind: typeof import('../public/editor/editor-find');
  var DitaWorkspaceView: typeof import('../public/workspace/workspace-view');
  var DitaKnowledgeChunkPreview: typeof import('../public/knowledge/knowledge-chunk-preview');
  var DitaKnowledgeSources: typeof import('../public/knowledge/knowledge-sources');
  var DitaKnowledgeBulkSources: typeof import('../public/knowledge/knowledge-bulk-sources');
  var DitaFootnotePresentation: typeof import('../public/footnote-presentation');
  var DitaInspector: typeof import('../public/inspector');
  var DitaClipboard: typeof import('../public/editor/clipboard');
  var DitaAuthorBlocks: typeof import('../public/editor/author-blocks');
  var DitaAuthorNotes: typeof import('../public/author-notes');
  var DitaNoteReuse: typeof import('../public/note-reuse');
  var DitaAuthorContext: typeof import('../public/author-context');
  var DitaAuthorSelection: typeof import('../public/editor/author-selection');
  var DitaAuthorInput: typeof import('../public/editor/author-input');
  var DitaAuthorCommands: typeof import('../public/editor/author-commands');
  var DitaNoteScope: typeof import('../public/note-scope');
  var DitaAppearance: typeof import('../public/appearance/appearance-controller');
  var DitaMapController: typeof import('../public/map-controller');
  var DitaBodyNavigation: typeof import('../public/body-navigation');
  var DitaSearch: typeof import('../public/search');
  // docx 9.15 references the bundler's glob type in its layout test declarations.
  // The workbench does not supply a runtime glob loader.
  interface ImportGlobFunction {
    <T = unknown>(pattern: string | string[]): Record<string, () => Promise<T>>;
  }
  var DitaModelNoteText: typeof import('../public/model-note-text');
  var DitaTemplatePdf: typeof import('../public/delivery/template-pdf');
  var DitaTemplatePdfV1: typeof import('../public/delivery/template-pdf-v1');
  var DitaTemplateCore: typeof import('../public/delivery/template-core');
  var DitaAiComposer: typeof import('../public/ai/ai-composer');
  var DitaAiScanFilters: typeof import('../public/ai/ai-scan-filters');
  var DitaAiScanView: typeof import('../public/ai/ai-scan-view');
  var DitaAiProposalView: typeof import('../public/ai/ai-proposal-view');
  var DitaPublicationResources: typeof import('../public/delivery/publication-resources');
  var DitaMarkdownLiterals: typeof import('../public/delivery/markdown-literals');
  var DitaKnowledgeHighlights: typeof import('../public/knowledge/knowledge-highlights');
  var DitaKnowledgeMetadataUI: typeof import('../public/knowledge/knowledge-metadata-ui');
  var DitaDeliveryView: typeof import('../public/delivery/delivery-view');
  var DitaMarkdownPreview: typeof import('../public/delivery/markdown-preview');
  var DitaKnowledgeRanking: typeof import('../public/knowledge/knowledge-ranking');
  var DitaNoteRuleStore: typeof import('../public/note-rule-store');
  var DitaVisualCore: typeof import('../public/app-core');
  var DitaDeliveryCore: typeof import('../public/delivery/delivery-core');
  var DitaNoteRulesCore: typeof import('../public/note-rules-core');
  var DitaProject: typeof import('../public/project');
  var DitaDrafts: typeof import('../public/drafts');
  var DitaDraftStore: typeof import('../public/draft-store');
  var DitaMenuController: typeof import('../public/menu-controller');
  var DitaWorkspaceController: typeof import('../public/workspace/workspace-controller');
  var DitaWorkspaceSession: typeof import('../public/workspace/workspace-session');
  var DitaAiScanStore: typeof import('../public/ai/ai-scan-store');
  var DitaAiScanEvidence: typeof import('../public/ai/ai-scan-evidence');
  var DitaAiScanPlan: typeof import('../public/ai/ai-scan-plan');
  var DitaAiScanCore: typeof import('../public/ai/ai-scan-core');
  var DitaAiConnection: typeof import('../public/ai/ai-connection');
  var DitaNoteReuseCore: typeof import('../public/note-reuse-core');
  var DitaFootnotesCore: typeof import('../public/footnotes-core');
  var DitaReferencePaths: typeof import('../public/reference-paths');
  var DitaAiScanQueue: typeof import('../public/ai/ai-scan-queue');
  var DitaKnowledgeBatch: typeof import('../public/knowledge/knowledge-batch');
  var DitaKnowledgeCapture: typeof import('../public/knowledge/knowledge-capture');
  var DitaKnowledgePlansUI: typeof import('../public/knowledge/knowledge-plans-ui');
  var DitaModelDiscovery: typeof import('../public/model-discovery');
  function importScripts(...urls:string[]): void;
  var DitaKnowledgePublisher: typeof import('../public/knowledge/knowledge-publisher');
  var DitaKnowledgeIndex: typeof import('../public/knowledge/knowledge-index');
  var DitaDocumentTabs: typeof import('../public/workspace/document-tabs');
  var DitaAssetCore: typeof import('../public/asset-core');
  var DitaDocumentTemplates: typeof import('../public/document-templates');
  var DitaTableCore: typeof import('../public/table-core');
  var DitaMapContext: typeof import('../public/map-context');
  var DitaAppDom: typeof import('../public/app-dom');
  var fflate: Pick<typeof import('fflate'), 'deflateSync'>;
  var DitaKnowledgeSourceData: typeof import('../public/knowledge/knowledge-source-data');
  var DitaKnowledgeRetrieval: typeof import('../public/knowledge/knowledge-retrieval');
  var DitaKnowledgePlan: typeof import('../public/knowledge/knowledge-plan');
  var DitaKnowledgeBaud: typeof import('../public/knowledge/knowledge-baud');
  var DitaKnowledgeEvidence: typeof import('../public/knowledge/knowledge-evidence');
  var DitaKnowledgeSearch: typeof import('../public/knowledge/knowledge-search');
  var DitaKnowledgeSemantic: typeof import('../public/knowledge/knowledge-semantic');
  var DitaKnowledgePackage: typeof import('../public/knowledge/knowledge-package');
  var DitaKnowledgeReaderSearch: typeof import('../public/knowledge/knowledge-reader-search');
  var DitaKnowledgeReader: typeof import('../public/knowledge/knowledge-reader');
  var DitaKnowledgeLimits: typeof import('../public/knowledge/knowledge-limits');
  var DitaKnowledgeSearchProfile: typeof import('../public/knowledge/knowledge-search-profile');
  var DitaKnowledgeZip: typeof import('../public/knowledge/knowledge-zip');
  var DitaDiffCore: typeof import('../public/diff-core');
  var DitaReviewStore: typeof import('../public/review/review-store');
  var DitaReviewSession: typeof import('../public/review/review-session');
  var DitaReviewView: typeof import('../public/review/review-view');
  var DitaReviewMarkup: typeof import('../public/review/review-markup');
  var DitaReview: typeof import('../public/review/review');
  var DitaReviewLocations: typeof import('../public/review/review-locations');
  var DitaOxygenTracking: typeof import('../public/oxygen-tracking');
  var DitaOxygenCore: typeof import('../public/oxygen-core');
  var DitaTracking: typeof import('../public/editor/tracking');
  var DitaAiEditCore: typeof import('../public/ai/ai-edit-core');
  var DitaAiConversation: typeof import('../public/ai/ai-conversation');
  var DitaAiContext: typeof import('../public/ai/ai-context');
  var DitaAiTaskRecovery: typeof import('../public/ai/ai-task-recovery');
  var DitaKnowledgeCollection: typeof import('../public/knowledge/knowledge-collection');
  var DitaKnowledgeOperations: typeof import('../public/knowledge/knowledge-operations');
  var DitaAiTaskStore: typeof import('../public/ai/ai-task-store');
  var DitaSearchCore: typeof import('../public/search-core');
  var DitaBrowserFiles: typeof import('../public/browser-files');
  var DitaDocumentStore: typeof import('../public/document-store');
  var DitaDocumentLoader: typeof import('../public/workspace/document-loader');
  var DitaRemoteLibraries: typeof import('../public/workspace/remote-libraries');
  var DitaDocumentNavigation: typeof import('../public/workspace/document-navigation');
  var DitaWorkspaceClient: ReturnType<typeof import('../public/workspace/workspace-client').createWorkspaceClient>;
  var DitaSnapshotData: typeof import('../public/snapshot-data');
  var DitaDeliveryData: typeof import('../public/delivery/delivery-data');
  var DitaDeliveryDocument: typeof import('../public/delivery/delivery-document');
  var DitaReleaseStore: typeof import('../public/delivery/release-store');
  var DitaSave: typeof import('../public/save');
  var DitaManualService: typeof import('../public/manual-service');
  var DitaPublication: typeof import('../public/publication-core');
  var DitaPublicationResolver: typeof import('../public/publication-resolver');
  var DitaManualDomain: typeof import('../public/manual-domain');
  var DitaManualCore: typeof import('../public/manual-core');
  var DitaProfiling: typeof import('../public/profiling-core');
  var DitaConditionGroups: typeof import('../public/condition-groups');
  var DitaTheme: ReturnType<typeof DitaThemePreference.createPreference>;
  var DitaThemePreference: typeof import('../public/appearance/theme-preference');
  var sax: typeof import('../public/vendor/sax');
  var DitaFeatureLoader: typeof import('../public/feature-loader');
  var DitaXmlSource: typeof import('../public/xml-source');
  var DitaXmlDom: typeof import('../public/xml-dom');
  var DitaAuthorRenderer: typeof import('../public/author-renderer');
  var DitaAuthorSource: typeof import('../public/author-source');
  var DitaDocumentPresentation: typeof import('../public/document-presentation');
  var DitaDocumentStructure: typeof import('../public/delivery/document-structure');
  var DitaMapSource: typeof import('../public/editor/map-source');
  var DitaMapAuthorController: typeof import('../public/editor/map-author-controller');
  var DitaKnowledgeMetadata: typeof import('../public/knowledge/knowledge-metadata');
  var DitaKnowledgeStructure: typeof import('../public/knowledge/knowledge-structure');
  var DitaKnowledgeDocument: typeof import('../public/knowledge/knowledge-document');
  interface HTMLElement {
    ditaSourceContent?: string;
    ditaReviewOriginal?: Text;
  }
  interface Node {
    ditaSourcePath?: string;
    ditaVisualNode?: Node;
  }
  interface Text { ditaSourceTextPath?: string; }
  interface ProcessingInstruction { oxyReviewIndex?: number; }
  interface Window {
    DitaOfficeExport: {printable(html:string):string; word(html:string,signal?:AbortSignal,publication?:ReturnType<typeof DitaTemplateCore.capture>|null):Promise<Blob>};
    DitaTemplateWord: { render(options: {doc: Document, signal?: AbortSignal, convertContent: (html:string, styles?:Record<string,string>, width?:number) =>
      {children:ReturnType<typeof import('docx/html').htmlToContent>, warnings:import('docx/html').HtmlWarning[]}}, publication: ReturnType<typeof DitaTemplateCore.capture>): Promise<Blob> };
    docxHtml: typeof import('docx/html');
    docx: typeof import('docx');
    DitaDocumentLabel: {
      documentLabel(file: import('../public/contracts').DocumentState, parsed?: Document): string;
      preserveTitle(file: import('../public/contracts').DocumentState, previous: string, next: string): void;
    };
    DitaInputHistory: typeof import('../public/editor/input-history');
    DitaGitCommit: { createController(ports: import('../public/data-contracts').GitCommitPorts, views: import('../public/data-contracts').GitCommitViews): object };
    DitaDocumentStore: typeof DitaDocumentStore; DitaSnapshotData: typeof DitaSnapshotData;
    DitaSave: typeof DitaSave; DitaDeliveryData: typeof DitaDeliveryData; DitaManualService: typeof DitaManualService;
    DitaPublicationResolver: typeof DitaPublicationResolver; DitaManualDomain: typeof DitaManualDomain;
    DitaManualCore: typeof DitaManualCore; DitaProfiling: typeof DitaProfiling;
  }
}
