import { describe, expect, it } from 'vitest';
import { createBackup, parseBackup } from './backup';
import { DEFAULT_PREFERENCES } from '@/types';
import { repositoryFixture } from '@/test/fixtures';

describe('backup validation', () => {
  it('round-trips user content without credential fields', () => {
    const bookmark = { repository: repositoryFixture(), note: 'Keep this private', status: 'learning' as const, bookmarkedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    const json = createBackup({ bookmarks: [bookmark], collections: [], collectionItems: [], history: [], preferences: DEFAULT_PREFERENCES as unknown as Record<string, unknown> });
    expect(json).not.toContain('apiKey'); expect(json).not.toContain('api_key');
    const parsed = parseBackup(json);
    expect(parsed.bookmarks[0].note).toBe('Keep this private');
  });
  it('rejects unsupported or tampered backups', () => {
    expect(() => parseBackup('{"version":2}')).toThrow();
    expect(() => parseBackup('not json')).toThrow();
  });
});
