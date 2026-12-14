import { remoteBranches, saveExisting, workspaceAccess } from '../lib/api-operations';
import { writeXmlFile } from '../lib/document-files';
import { createRemoteRepositories } from '../lib/remote-repositories';

declare const remote: ReturnType<typeof createRemoteRepositories>;
const branches: Promise<{branches: string[], defaultBranch: string}> = remoteBranches(remote, 'https://example.invalid/manual', () => {});
const saved: Promise<void> = saveExisting(writeXmlFile, 'manual.dita', '<topic/>', '<topic/>');
const access: 'none' | 'read' | 'write' = workspaceAccess('POST', '/api/remotes/branches');
// @ts-expect-error An overwrite baseline must be document text.
writeXmlFile('manual.dita', '<topic/>', { expectedContent: 0 });
// @ts-expect-error A remote listing must carry its default branch as well as the branch names.
remoteBranches({ listBranches: async () => ['main'] }, 'https://example.invalid/manual', () => {});

import { parseXml, childElement } from '../lib/xml-tree';
import { createMapReader } from '../lib/map-reader';
import { listFootnotes, updateFootnote } from '../public/footnotes-core';
const map = parseXml('<map><topicref/></map>');
const first = childElement(map.root, 'topicref');
if (first) createMapReader().children(first, 'manual.ditamap');
// @ts-expect-error Text nodes cannot be traversed as Map elements.
createMapReader().children({ type: 'text', value: 'chapter' }, 'manual.ditamap');
const sample = '<p><fn>note</fn></p>';
// @ts-expect-error Updating an inline note requires text, not just a model.
updateFootnote(sample, listFootnotes(sample)[0], { products: 'M1' });
