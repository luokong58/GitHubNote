import { z } from 'zod';
import type { Bookmark, Collection, HistoryEntry, Repository } from '@/types';

// The Rust backend performs the authoritative validation on restore; these
// fields are the ones a tampered file could otherwise use to smuggle links into the UI.
const httpsUrl = z.url({ protocol: /^https$/ });

const repositorySchema = z.object({
  id: z.number().int().positive(), name: z.string(), fullName: z.string(), owner: z.string(),
  ownerAvatarUrl: httpsUrl, description: z.string(), htmlUrl: httpsUrl,
  homepage: z.string().nullable(), language: z.string().nullable(), topics: z.array(z.string()),
  stars: z.number(), forks: z.number(), watchers: z.number(), openIssues: z.number(),
  license: z.string().nullable(), createdAt: z.string(), updatedAt: z.string(), pushedAt: z.string(),
  defaultBranch: z.string(), size: z.number(),
});

export const backupSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string(),
  app: z.literal('GitHubNote'),
  bookmarks: z.array(z.object({ repository: repositorySchema, note: z.string(), status: z.enum(['to_learn', 'learning', 'completed']), bookmarkedAt: z.string(), updatedAt: z.string() })),
  collections: z.array(z.object({ id: z.number(), name: z.string(), description: z.string(), createdAt: z.string(), updatedAt: z.string(), itemCount: z.number() })),
  collectionItems: z.array(z.object({ collectionId: z.number(), repositoryId: z.number(), position: z.number() })),
  history: z.array(z.object({ repository: repositorySchema, viewedAt: z.string() })),
  preferences: z.record(z.string(), z.unknown()).optional(),
});

export type BackupData = z.infer<typeof backupSchema>;

export function createBackup(input: Omit<BackupData, 'version' | 'exportedAt' | 'app'>): string {
  return JSON.stringify({ version: 1, app: 'GitHubNote', exportedAt: new Date().toISOString(), ...input }, null, 2);
}

export function parseBackup(json: string): BackupData {
  return backupSchema.parse(JSON.parse(json));
}

export function backupPreview(data: BackupData) {
  return {
    version: data.version, exportedAt: data.exportedAt, bookmarks: data.bookmarks.length,
    collections: data.collections.length, history: data.history.length,
    preferences: Boolean(data.preferences), valid: true, errors: [] as string[],
  };
}

export type LibrarySnapshot = {
  bookmarks: Bookmark[];
  collections: Collection[];
  collectionItems: Array<{ collectionId: number; repositoryId: number; position: number }>;
  history: HistoryEntry[];
  repositories: Repository[];
};
