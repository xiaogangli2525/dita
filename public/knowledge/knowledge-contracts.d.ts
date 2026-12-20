export interface FrameSetting { readonly kind:string; readonly value:number }
import type { DeliveryReport } from '../data-contracts';
export interface KnowledgeCatalog {
  root: string; branch: string; revision?: string; commit: string; dirty: boolean;
  refs?: {label: string; value: string}[]; maps: {path: string; title: string}[]; filters: string[];
}
export interface FrontCandidate { scopeSummary?:string; title:string; anchor:string; html:string; signature:string; display:string; ids:string[]; positions:number[] }
export interface CommonChapter { title:string; body:string; sources:{ manualId:string; ids:string[]; positions:number[] }[] }
export interface KnowledgeEntry { readonly revisionHistory?: boolean; readonly sharedKey?: string; readonly structure?: import('./knowledge-structure').KnowledgeStructure; readonly anchor: string; readonly title: string; readonly text: string;
  readonly sourcePath?: string; readonly fingerprint?: string; readonly kind?: string; readonly aliases?: readonly string[];
  readonly symbols?: readonly string[]; readonly definedSymbols?: readonly string[] }
export interface SearchRecord { readonly sharedKey?: string; readonly structure?: import('./knowledge-structure').KnowledgeStructure; readonly sourcePath?:string; readonly title: string; readonly text: string; readonly manualId: string; readonly manualTitle?: string;
  readonly anchor?: string; readonly kind?: string; readonly mode?: string; readonly module?: string;
  readonly aliases?: readonly string[]; readonly symbols?: readonly string[]; readonly definedSymbols?: readonly string[] }
export interface ReaderSearchControls {
  kbSearch: HTMLInputElement; kbSubmit: HTMLButtonElement; kbSuggestions: HTMLElement;
  kbScope: HTMLSelectElement; kbModule: HTMLSelectElement; kbMode: HTMLSelectElement;
  kbLocalSemantic: HTMLInputElement | null; kbResults: HTMLElement; kbSearchTitle: HTMLElement;
  kbSearchMeta: HTMLElement; kbResultList: HTMLElement; kbBack: HTMLButtonElement; kbSymbols: HTMLElement;
}
export interface SearchIndex { readonly schema: 2; readonly compiled: object }
export interface EntryOverride { readonly fingerprint: string; readonly kind: string; readonly aliases: readonly string[]; readonly definedSymbols: readonly string[] }
export interface KnowledgeRecipe {
  readonly revision?: string; readonly repositoryRoot: string; readonly repository: string; readonly branch: string; readonly path: string; readonly title: string;
  readonly version: string; readonly filterPath: string; readonly prefixes: boolean; readonly mode: 'OC'|'AT'|'other'; readonly module: string;
  readonly overrides: Readonly<Record<string, EntryOverride>>; readonly previous?: { readonly path?: string; readonly manualId?: string; readonly referenceRoot?: string; readonly htmlSha256: string; readonly capturedAt: string };
}
export interface KnowledgePlan { readonly semantic?: boolean; readonly compact?: boolean; readonly mergeFrontMatter?: boolean; readonly schema: 1; readonly id: string; readonly title: string; readonly model: string;
  readonly sdkVersion: string; readonly sources: readonly KnowledgeRecipe[] }
export interface KnowledgeSource {
  readonly revision?: string; readonly assets?: readonly {readonly path:string; readonly sha256:string|null}[]; readonly repository: string; readonly branch: string; readonly commit: string | null; readonly dirty: boolean | null;
  readonly manualPath: string; readonly documents: readonly { readonly path: string; readonly sha256: string }[];
  readonly filterPath: string; readonly filterSha256: string | null; readonly projectSha256: string | null;
  readonly noteRulesSha256: string | null; readonly modelNotePolicy: 'explicit-prefix-v1' | 'sidecar-only';
}
export interface KnowledgeManual { readonly frontCandidates?: readonly FrontCandidate[];
  readonly id: string; readonly model: string; readonly title: string; readonly version: string; readonly capturedAt: string;
  readonly mode?: string; readonly module?: string; readonly staleMetadata?: readonly string[];
  readonly html: string; readonly htmlSha256: string; readonly body: string;
  readonly toc: readonly { readonly anchor: string; readonly title: string }[]; readonly entries: readonly KnowledgeEntry[];
  readonly source: KnowledgeSource; readonly report: DeliveryReport & { readonly oxygenRevisions?: number };
}
export type KnowledgeBookManual = Pick<KnowledgeManual, 'id' | 'title' | 'version' | 'body' | 'toc' | 'entries' | 'mode' | 'module'> & {
  readonly scopeSummary?: string; readonly source: Pick<KnowledgeSource, 'repository' | 'commit' | 'dirty'>;
};
export interface KnowledgeBook { readonly searchRulesVersion?: string; readonly commonChapters?: readonly CommonChapter[];
  readonly schema: 1; readonly title: string; readonly model: string; readonly sdkVersion: string; readonly generatedAt: string;
  readonly manuals: readonly KnowledgeBookManual[];
  index: SearchIndex;
}
export interface KnowledgeRequest { readonly mergeFrontMatter?: boolean; readonly title: string; readonly model: string; readonly sdkVersion: string;
  readonly manuals: readonly KnowledgeManual[]; readonly generatedAt?: string; readonly semantic?: import('./knowledge-semantic').SemanticIndex }
export interface ArchiveFile { readonly name: string; readonly content: string | Uint8Array<ArrayBuffer> }
export interface SemanticEstimate {
  readonly profile: import('./knowledge-semantic').SemanticIndex['profile'];
  readonly schema?: import('./knowledge-semantic').SemanticIndex['schema'];
  readonly chunks: number; readonly bytes: number;
}

export interface KnowledgeReceipt { readonly repositoryRoot: string; readonly branch: string; readonly revision: string; readonly commit: string;
  readonly files: readonly {readonly path: string; readonly sha256: string|null}[] }
export interface KnowledgeBundle { readonly schema: 1;
  readonly snapshot: Omit<import('../data-contracts').ManualSnapshot,'files'|'buffers'> & {readonly files: readonly (readonly [string,import('../data-contracts').FileContent])[];readonly buffers:readonly []};
  readonly texts: readonly (readonly [string,string])[]; readonly assets: readonly (readonly [string,string])[];
  readonly provenance: {readonly repositoryId?:string|null;readonly commit:string;readonly branch:string;readonly dirty:boolean};readonly receipt:KnowledgeReceipt }

export interface PublishProgress {
  readonly stage: string; readonly done?: number; readonly total?: number;
  readonly bytes?: number; readonly limit?: number;
}

export interface VectorStats {
  readonly reusedManuals: number; readonly rebuiltManuals: number;
  readonly totalManuals: number; readonly totalChunks: number;
}
export interface VectorProgress extends Partial<VectorStats> {
  readonly manual?: string; readonly position?: number; readonly source?: string;
  readonly done?: number; readonly total?: number;
}
export interface VectorOptions {
  readonly api: Pick<import('../contracts').WorkspaceApi, 'request' | 'error'>;
  readonly manuals: readonly Pick<KnowledgeManual, 'id' | 'title' | 'entries'>[];
  readonly model: string; readonly force?: boolean; readonly signal?: AbortSignal;
  readonly current?: () => boolean; readonly onProgress?: (progress: VectorProgress) => void;
}
export interface PublishIndexOptions extends Omit<VectorOptions, 'onProgress'> {
  readonly archiveOverhead: number; readonly compact?: boolean;
  readonly onEstimate?: (estimate: SemanticEstimate) => void;
  readonly onProgress?: (progress: PublishProgress & VectorProgress) => void;
}
export interface PublishOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: PublishProgress & VectorProgress) => void;
}
export interface DownloadRequest {
  readonly semantic: boolean; readonly token: string; readonly compact?: boolean; readonly force?: boolean;
}
type Prepared = ReturnType<typeof import('./knowledge-package').preparePackage>;
type Size = ReturnType<Prepared['measure']>;
export interface PublishJobs {
  prepare: { payload: KnowledgeRequest; result: Size & { title: string; model: string; sdkVersion: string; manuals: number; chapters: number } };
  preview: { payload: null; result: Size & { html: string } };
  download: { payload: DownloadRequest; result: Pick<ReturnType<Prepared['build']>, 'zip'|'filename'|'manifest'> & { stats?: VectorStats; warnings?: string[] } };
}
export type PublishMessage = { [K in keyof PublishJobs]: { id: number; action: K; payload: PublishJobs[K]['payload']; type?: never } }[keyof PublishJobs] | { type: 'cancel' };
export interface PublishMetric { stage: string; milliseconds: number }

type Snapshot = import('../data-contracts').ManualSnapshot;
export type CapturePublication = import('../data-contracts').CapturePublication;
export interface CapturePorts {
  api: import('../contracts').WorkspaceApi;
  manual: {
    capture(path:string, options:{filterPath:string; model:string; includeTopic:(path:string)=>boolean}):Promise<Snapshot>;
    current(snapshot:Snapshot):boolean;
    saveCandidates(snapshot:Snapshot):readonly {path:string}[];
    prepare(snapshot:Snapshot, model:string, validateProject:true, options:{prefixes:boolean; requireNoteReview:true}):CapturePublication;
    verifyRules(snapshot:Snapshot):Promise<void>;
    verifyProject?(snapshot:Snapshot, signal?:AbortSignal):Promise<void>;
  };
  ditaCore: {
    parseXml(content:string):Document;
    exportMapToHtml(options:{ map:Snapshot['map']; files:Snapshot['files']; title:string; model:string; version:string;
      publicationData:CapturePublication; loadImageBytes:(path:string)=>Promise<string> }):Promise<string>;
  };
}

export interface RankOptions { manualId?:string; module?:string; mode?:string; limit?:number; semanticOnly?:boolean }
export interface SearchHit {
  position:number; score:number; matchedTerms:readonly string[]; reason:string; referenceOnly?:boolean;
  semanticScore?:number; complete?:boolean; excerpt?:string; focus?:string;
  chunk?: {unitId?:string; sourceAnchor?:string; sourcePath?:string; start?:number; end?:number;
    kind?:string; section?:readonly string[]; noteIds?:readonly string[]};
}
