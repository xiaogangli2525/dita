import type { SearchRecord } from './knowledge-contracts';
export type SemanticProfile = Readonly<{id:string; model:string; revision:string; dimensions:number; dtype:'q8'; pooling:'cls';
  normalize:boolean; normalization:string; tokenLimit:number; manualTitleTokens:number; titleTokens:number; maxChunkChars:number; overlap:number; queryPrefix:string; structure?:string; maxInputChars?:number}>;
export const LEGACY_PROFILE: SemanticProfile;
export const PROFILE: SemanticProfile & {readonly maxInputChars:number; readonly structure:string};
export const COMPACT_SCHEMA: 2;
export interface SemanticChunk { readonly position:number; readonly manualId:string; readonly anchor?:string; readonly start:number; readonly end:number;
  readonly context:readonly string[]; readonly tokenCount:number; readonly text:string; readonly unitId?:string; readonly unitFingerprint?:string; readonly sourcePath?:string; readonly sourceAnchor?:string; readonly kind?:string; readonly section?:readonly string[]; readonly noteIds?:readonly string[]; readonly split?:boolean }
export interface SemanticIndex { readonly schema:1|2; readonly profile:SemanticProfile; readonly chunks:readonly SemanticChunk[]; readonly vectors:string }
export function sourceText(value:unknown):string;
export function normalizeInput(text:string):string;
export function compatible(index:unknown):boolean;
export function chunksFor(records:readonly SearchRecord[], countTokens:(text:string)=>Promise<number>|number):Promise<SemanticChunk[]>;
export function createIndex(chunks:readonly SemanticChunk[], vectors:readonly number[][], profile?:SemanticProfile):SemanticIndex;
export function validate(records:readonly SearchRecord[], index:SemanticIndex):Float32Array;
export function compactIndex(records:readonly SearchRecord[], index:SemanticIndex):SemanticIndex;
export function encodedVectorLength(chunks:number, schema?:SemanticIndex['schema']):number;
export function vectorEncoding(schema:SemanticIndex['schema']):'float32'|'int8';

export function legacyChunksFor(records:readonly SearchRecord[], countTokens:(text:string)=>Promise<number>|number):Promise<SemanticChunk[]>;

export function combineIndexes(groups:readonly (readonly SearchRecord[])[], indexes:readonly SemanticIndex[]):SemanticIndex;

export function createAssembly(count:number, compact?:boolean): {
  append(records:readonly SearchRecord[], index:SemanticIndex):void;
  finish():SemanticIndex;
};
