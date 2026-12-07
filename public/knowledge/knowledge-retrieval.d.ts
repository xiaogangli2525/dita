export interface SdkRecord { id: string; url: string; title: string; text: string; manualId: string; docTitle: string;
  mode: string; module: string; kind: string; aliases: readonly string[]; symbols: readonly string[]; definedSymbols: readonly string[] }
export interface SdkHit { record: SdkRecord; score: number; reason: string; matchedTerms: string[] }
export interface SdkEngine { search(query: string, settings?: { limit?: number; module?: string; mode?: string; manualId?: string }): SdkHit[];
  scopedPositions(settings: { module?: string; mode?: string; manualId?: string }): number[];
  suggest(query: string, limit?: number, settings?: {manualId?: string; mode?: string; module?: string}): string[]; readonly indexStatus: string }
export function createSdkSearch(): { readonly version: string; normalize(value: string): string; compile(records: readonly SdkRecord[], options?: object): object;
  normalizeTechnicalTerms(value: string, aliases: Record<string, string>): string;
  queryConstraints(query:string): {numeric:boolean;symbol:boolean;codes:string[];requiresLexical:boolean};
  create(records: readonly SdkRecord[], options?: object): SdkEngine };
