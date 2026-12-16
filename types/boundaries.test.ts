import { createDocument, snapshotDocument, createSaveCoordinator, createProposal, applyProposal } from '../public/document-store';
import { createSnapshot } from '../public/snapshot-data';
import { createRecord } from '../public/delivery/delivery-data';
import type { ManualSnapshot, CompiledDelivery, WorkspaceState, HistoryMeta, ReviewKey, ReviewDecision } from '../public/data-contracts';
const reviewHistory: HistoryMeta = { reviewDecisionsBefore: new Map<ReviewKey, ReviewDecision>([[1, 'accept'], ['topics/a.dita::1', 'reject']]) };
// @ts-expect-error Review decisions captured in history are read-only.
reviewHistory.reviewDecisionsBefore?.set(2, 'accept');
const file = createDocument({ path: 'a.dita', content: '<topic/>' });
const snapshot = snapshotDocument(file);
// @ts-expect-error Captured buffers cannot be edited.
snapshot.current = '<changed/>';
// @ts-expect-error A save response must contain XML text, not a boolean.
createSaveCoordinator(async () => ({ content: false }));
// @ts-expect-error Optimistic saving requires the exact disk comparison content.
createSaveCoordinator(async request => ({ content: request.content }))(file, { path: file.path, content: file.current });
const proposal = createProposal({ file, workspaceToken: 'w', content: '<next/>' }, () => {});
// @ts-expect-error Proposals are immutable values.
proposal.after = '<changed/>';
// @ts-expect-error A proposal status cannot be invented.
applyProposal({ ...proposal, status: 'accepted' }, { file, workspaceToken: 'w' }, () => {}, () => {});
declare const manual: ManualSnapshot;
createSnapshot(manual);
// @ts-expect-error Dependencies are read-only snapshot data.
manual.files.set('b.dita', { path: 'b.dita', current: '<topic/>' });
// @ts-expect-error Project model lists are detached read-only values.
manual.project.models.push('M100');
// @ts-expect-error A manual capture needs its workspace identity.
createSnapshot({ ...manual, workspace: 123 });
declare const data: CompiledDelivery;
const request = { snapshot: manual, source: {}, data, model: '', version: '', filename: 'manual.html', prefixes: false, unsavedPaths: [] };
createRecord({ ...request, format: 'html' }, async () => 'hash');
// @ts-expect-error Supported delivery formats form a closed contract.
createRecord({ ...request, format: 'word' }, async () => 'hash');
// @ts-expect-error Delivery bytes must be text or a Blob.
createRecord({ ...request, format: 'pdf', data: { ...data, output: 42 } }, async () => 'hash');
// @ts-expect-error Template delivery metadata cannot contain nontext fields.
createRecord({ ...request, format: 'pdf', data: { ...data, template: { id: 'brand', name: 'Brand', version: '1.0.0', renderer: 'manual-v1', sha256: 'hash', fields: { 'manual.title': false } } } }, async () => 'hash');

declare const workspace: WorkspaceState;
// @ts-expect-error Workspace identity changes through session operations.
workspace.root = '/other';
// @ts-expect-error The document registry is a read-only view.
workspace.filesMap.clear();

import { load } from '../public/feature-loader';
import { table } from '../public/delivery/document-structure';
import type { SaveScope } from '../public/data-contracts';
declare const scope: SaveScope;
declare const tableSource: Element;
load('knowledge');
// @ts-expect-error Feature names must come from the packaged manifest.
load('remote-script');
// @ts-expect-error Save membership stays pinned until a new scope is captured.
scope.candidates.push(snapshot);
const projected = table(tableSource).groups[0].rows[0].cells[0];
// @ts-expect-error An implicit gap has no authored XML element.
projected.node.getAttribute('id');
// @ts-expect-error Column coordinates must be numeric.
projected.column = 'c1';

import { preparePublication } from '../public/publication-core';
import { resolveConrefsDetailed } from '../public/publication-resolver';
import { renderDitaNode } from '../public/author-renderer';
import type { CapturePublication } from '../public/data-contracts';
const prepared: CapturePublication = preparePublication({ map: manual.map, files: manual.files });
resolveConrefsDetailed(prepared.files, null, (path, node) => node.attrs.conref ? path : undefined);
// @ts-expect-error Reference guards must provide a diagnostic or allow the reuse.
resolveConrefsDetailed(prepared.files, null, () => true);
// @ts-expect-error Rules identify source offsets by number within each file.
preparePublication({ map: manual.map, files: manual.files, ruleConfirmed: new Map([['a.dita', new Set(['3'])]]) });
// @ts-expect-error A rendered text node has no XML attributes, and some nodes are omitted.
renderDitaNode(tableSource, document).getAttribute('product');
