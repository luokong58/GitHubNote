import { describe, expect, it } from 'vitest';
import { WebBackend } from './web-backend';
import { createBackup } from './backup';
import { DEFAULT_PREFERENCES } from '@/types';
import { repositoryFixture } from '@/test/fixtures';

describe('browser backend (development shell)', () => {
  it('persists favorites, notes, collections and history across instances', async () => {
    const backend = new WebBackend();
    const repository = repositoryFixture();
    expect(await backend.toggleBookmark(repository)).toBe(true);
    await backend.updateBookmark(repository.fullName, 'Evaluate for next project', 'learning');
    const collection = await backend.createCollection('Learn', 'Local-first projects');
    await backend.addToCollection(collection.id, repository);
    await backend.recordHistory(repository);

    const reopened = new WebBackend();
    expect((await reopened.listBookmarks())[0].note).toBe('Evaluate for next project');
    expect((await reopened.listCollectionItems(collection.id))[0].repository.id).toBe(repository.id);
    expect(await reopened.listMemberships(repository.id)).toEqual([{ collectionId: collection.id, collectionName: 'Learn' }]);
    expect((await reopened.listHistory())[0].repository.fullName).toBe(repository.fullName);
    expect((await reopened.listCollections())[0].itemCount).toBe(1);
  });

  it('deleting a collection never deletes repository favorites or notes', async () => {
    const backend = new WebBackend();
    const repository = repositoryFixture();
    await backend.toggleBookmark(repository);
    await backend.updateBookmark(repository.fullName, 'Important', 'to_learn');
    const collection = await backend.createCollection('Temporary', '');
    await backend.addToCollection(collection.id, repository);
    await backend.deleteCollection(collection.id);
    expect(await backend.listCollectionItems(collection.id)).toEqual([]);
    expect(await backend.listMemberships(repository.id)).toEqual([]);
    expect((await backend.listBookmarks())[0].note).toBe('Important');
  });

  it('removing a favorite drops its collection memberships, not the other way around', async () => {
    const backend = new WebBackend();
    const repository = repositoryFixture();
    await backend.addToCollection((await backend.createCollection('A', '')).id, repository);
    await backend.toggleBookmark(repository);
    expect((await backend.listCollections())[0].itemCount).toBe(0);
    expect(await backend.listBookmarks()).toEqual([]);
  });

  it('moves and reorders collection items', async () => {
    const backend = new WebBackend();
    const first = repositoryFixture(1);
    const second = repositoryFixture(2);
    const a = await backend.createCollection('A', '');
    const b = await backend.createCollection('B', '');
    await backend.addToCollection(a.id, first);
    await backend.addToCollection(a.id, second);
    await backend.reorderCollection(a.id, [second.id, first.id]);
    expect((await backend.listCollectionItems(a.id)).map((item) => item.repository.id)).toEqual([2, 1]);
    await backend.moveToCollection(first.id, a.id, b.id);
    expect((await backend.listCollectionItems(a.id)).map((item) => item.repository.id)).toEqual([2]);
    expect((await backend.listCollectionItems(b.id)).map((item) => item.repository.id)).toEqual([1]);
    await expect(backend.moveToCollection(second.id, a.id, 999)).rejects.toThrow('Collection not found');
  });

  it('honors the history limit and clearing history preserves favorites', async () => {
    const backend = new WebBackend();
    await backend.updatePreferences({ ...DEFAULT_PREFERENCES, historyLimit: 2 });
    await backend.toggleBookmark(repositoryFixture(1));
    for (let id = 1; id <= 3; id += 1) await backend.recordHistory(repositoryFixture(id));
    expect(await backend.listHistory()).toHaveLength(2);
    await backend.clearHistory();
    expect(await backend.listHistory()).toEqual([]);
    expect(await backend.listBookmarks()).toHaveLength(1);
  });

  it('de-duplicates search history, caps it and keeps its filters', async () => {
    const backend = new WebBackend();
    const filters = { ...DEFAULT_PREFERENCES, ...{ query: '', language: 'Rust', minStars: 500, topics: [], sort: 'best-match' as const, order: 'desc' as const } };
    await backend.recordSearch('local first', { ...filters, language: 'Rust' });
    await backend.recordSearch('agents', { ...filters, language: '' });
    await backend.recordSearch('local first', { ...filters, language: 'Rust' });
    expect((await backend.listSearches()).map((entry) => entry.query)).toEqual(['local first', 'agents']);
    expect((await backend.listSearches())[0].filters.minStars).toBe(500);
    for (let index = 0; index < 60; index += 1) await backend.recordSearch(`query ${index}`, filters);
    expect(await backend.listSearches()).toHaveLength(50);
    await backend.clearSearches();
    expect(await backend.listSearches()).toEqual([]);
  });

  it('rejects invalid notes, statuses and preferences instead of storing them', async () => {
    const backend = new WebBackend();
    const repository = repositoryFixture();
    await backend.toggleBookmark(repository);
    await expect(backend.updateBookmark(repository.fullName, 'x'.repeat(50_001), 'learning')).rejects.toThrow('50,000');
    await expect(backend.updateBookmark(repository.fullName, 'ok', 'done' as never)).rejects.toThrow('Invalid learning status');
    await expect(backend.updateBookmark('octocat/unknown', 'ok', 'learning')).rejects.toThrow('Bookmark this repository');
    await expect(backend.updatePreferences({ ...DEFAULT_PREFERENCES, historyLimit: 0 })).rejects.toThrow('Invalid preferences');
    await expect(backend.createCollection('   ', '')).rejects.toThrow('1–80');
    await expect(backend.createCollection('Valid name', 'd'.repeat(301))).rejects.toThrow('at most 300');
    expect(await backend.listCollections()).toEqual([]);
  });

  it('exports and validates a restorable backup', async () => {
    const backend = new WebBackend();
    const repository = repositoryFixture();
    await backend.toggleBookmark(repository);
    await backend.updateBookmark(repository.fullName, 'Backup me', 'completed');
    const json = await backend.exportBackup();
    expect(json).not.toContain('apiKey');
    expect((await backend.previewBackup(json)).bookmarks).toBe(1);
    await backend.updateBookmark(repository.fullName, 'Changed', 'learning');
    await backend.restoreBackup(json);
    expect((await backend.listBookmarks())[0].note).toBe('Backup me');
    await expect(backend.previewBackup('{"version":9}')).rejects.toThrow();
  });

  it('restores preferences without sending the reader back to the welcome screen', async () => {
    const backend = new WebBackend();
    await backend.updatePreferences({ ...DEFAULT_PREFERENCES, onboardingComplete: true, theme: 'dark' });
    const json = createBackup({ bookmarks: [], collections: [], collectionItems: [], history: [], preferences: { theme: 'light' } });
    await backend.restoreBackup(json);
    expect(await backend.getPreferences()).toMatchObject({ theme: 'light', onboardingComplete: true });
  });

  it('provides a complete AI Mock flow without a key or network, and refuses real keys', async () => {
    const backend = new WebBackend();
    const result = await backend.analyzeRepository(repositoryFixture(), '# Readme', 'mock');
    expect(result.provider).toBe('Mock Provider');
    expect(result.coreFeatures.length).toBeGreaterThan(0);
    expect(result.installation.join(' ')).toContain('GitHubNote never executes');
    await expect(backend.saveAiProvider((await backend.listAiProviders())[1], 'sk-real')).rejects.toThrow('cannot securely store');
    await expect(backend.analyzeRepository(repositoryFixture(), '# Readme', 'openai')).rejects.toThrow('only available in the desktop app');
  });

  it('searches favorites literally, including wildcard characters', async () => {
    const backend = new WebBackend();
    await backend.toggleBookmark(repositoryFixture(1));
    await backend.updateBookmark('octocat/project-1', '100% done', 'learning');
    expect(await backend.listBookmarks('100%')).toHaveLength(1);
    expect(await backend.listBookmarks('nothing-here')).toHaveLength(0);
    expect((await backend.listBookmarks('', 'stars'))[0].repository.id).toBe(1);
  });
});
