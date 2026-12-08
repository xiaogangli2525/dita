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
