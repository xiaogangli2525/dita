import type { AiTarget, AiResult, AiAppliedResult } from './ai-contracts';
export const LIMITS: Readonly<{ source: number; text: number; instruction: number; edits: number }>;
export function target(source: string, start: number, end: number, blocks?: ReturnType<typeof inspect>): AiTarget;
export function documentTarget(source: string, query?: string): AiTarget;
export function inspect(source: string): { start: number; end: number; xmlPath: string; kind: string; conditions: string[]; node: import('../data-contracts').XmlSourceElement }[];
export function candidates(source: string, query?: string): { start: number; end: number; xmlPath: string; text: string; kind: string; score: number; title: string; conditions: string[] }[];
export function applyResult(scope: AiTarget, result: AiResult): AiAppliedResult;
export function partition(scope: AiTarget, result: AiResult, ids: ReadonlySet<string>): { accepted: AiAppliedResult } & (
  { next: AiTarget; remaining: AiResult; result: AiAppliedResult } | { next?: never; remaining?: never; result?: never }
);
