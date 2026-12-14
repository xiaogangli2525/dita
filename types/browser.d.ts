export {};
declare global {
  var DitaAiScanStore: typeof import('../public/ai/ai-scan-store');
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
    DitaDocumentLabel: { documentLabel(file: import('../public/contracts').DocumentState): string };
    DitaInputHistory: typeof import('../public/editor/input-history');
    DitaGitCommit: { createController(ports: import('../public/data-contracts').GitCommitPorts, views: import('../public/data-contracts').GitCommitViews): object };
    DitaDocumentStore: typeof DitaDocumentStore; DitaSnapshotData: typeof DitaSnapshotData;
    DitaSave: typeof DitaSave; DitaDeliveryData: typeof DitaDeliveryData; DitaManualService: typeof DitaManualService;
    DitaPublicationResolver: typeof DitaPublicationResolver; DitaManualDomain: typeof DitaManualDomain;
    DitaManualCore: typeof DitaManualCore; DitaProfiling: typeof DitaProfiling;
  }
}
