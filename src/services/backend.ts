import { invoke as invokeNative, isTauri, type InvokeArgs } from '@tauri-apps/api/core';
import type {
  AiAnalysis, AiProviderConfig, BackupPreview, Bookmark, CacheStats, Collection,
  CollectionMembership, HistoryEntry, LearningStatus, Repository, SearchFilters, SearchHistoryEntry,
  UserPreferences,
} from '@/types';
import { githubClient } from './github';
import { WebBackend } from './web-backend';

export interface CollectionItemInput {
  collectionId: number;
  repositoryId: number;
  position: number;
}

/**
 * The only surface the UI uses for local data. Desktop builds talk to the Rust
 * layer (SQLite + Windows Credential Manager); the browser development shell
 * uses an in-process implementation backed by localStorage.
 *
 * UI code never touches SQL, the filesystem or credential storage directly.
 */
export interface AppBackend {
  listBookmarks(query?: string, sort?: 'recent' | 'stars'): Promise<Bookmark[]>;
  toggleBookmark(repository: Repository, expected: string | null): Promise<boolean>;
  saveNote(repository: Repository, note: string, status: LearningStatus): Promise<void>;
  updateBookmark(fullName: string, note: string, status: LearningStatus): Promise<void>;
  listCollections(): Promise<Collection[]>;
  createCollection(name: string, description: string): Promise<Collection>;
  updateCollection(id: number, name: string, description: string): Promise<void>;
  deleteCollection(id: number): Promise<void>;
  addToCollection(collectionId: number, repository: Repository): Promise<void>;
  removeFromCollection(collectionId: number, repositoryId: number): Promise<void>;
  listCollectionItems(collectionId: number): Promise<Bookmark[]>;
  listMemberships(repositoryId: number): Promise<CollectionMembership[]>;
  moveToCollection(repositoryId: number, fromId: number, toId: number): Promise<void>;
  reorderCollection(collectionId: number, repositoryIds: number[]): Promise<void>;
  recordHistory(repository: Repository): Promise<void>;
  listHistory(): Promise<HistoryEntry[]>;
  clearHistory(): Promise<void>;
  recordSearch(query: string, filters: SearchFilters): Promise<void>;
  listSearches(): Promise<SearchHistoryEntry[]>;
  clearSearches(): Promise<void>;
  getPreferences(): Promise<UserPreferences>;
  updatePreferences(preferences: UserPreferences): Promise<void>;
  cacheStats(): Promise<CacheStats>;
  clearCaches(): Promise<number>;
  listAiProviders(): Promise<AiProviderConfig[]>;
  saveAiProvider(config: AiProviderConfig, apiKey?: string): Promise<void>;
  deleteAiProvider(id: string): Promise<void>;
  testAiProvider(id: string): Promise<boolean>;
  analyzeRepository(repository: Repository, readme: string | null, providerId: string): Promise<AiAnalysis>;
  exportBackup(): Promise<string>;
  previewBackup(json: string): Promise<BackupPreview>;
  restoreBackup(json: string): Promise<void>;
}

async function invoke<T>(command: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invokeNative<T>(command, args);
  } catch (cause) {
    // The desktop command layer returns bounded, user-facing errors as strings.
    if (typeof cause === 'string' && cause.length <= 400) throw new Error(cause);
    throw cause;
  }
}

class TauriBackend implements AppBackend {
  listBookmarks(query = '', sort: 'recent' | 'stars' = 'recent') { return invoke<Bookmark[]>('list_bookmarks', { query, sort }); }
  toggleBookmark(repository: Repository, expected: string | null) { return invoke<boolean>('toggle_bookmark', { repository, expected }); }
  saveNote(repository: Repository, note: string, status: LearningStatus) { return invoke<void>('save_note', { repository, note, status }); }
  updateBookmark(fullName: string, note: string, status: LearningStatus) { return invoke<void>('update_bookmark', { fullName, note, status }); }
  listCollections() { return invoke<Collection[]>('list_collections'); }
  createCollection(name: string, description: string) { return invoke<Collection>('create_collection', { name, description }); }
  updateCollection(id: number, name: string, description: string) { return invoke<void>('update_collection', { id, name, description }); }
  deleteCollection(id: number) { return invoke<void>('delete_collection', { id }); }
  addToCollection(collectionId: number, repository: Repository) { return invoke<void>('add_to_collection', { collectionId, repository }); }
  removeFromCollection(collectionId: number, repositoryId: number) { return invoke<void>('remove_from_collection', { collectionId, repositoryId }); }
  listCollectionItems(collectionId: number) { return invoke<Bookmark[]>('list_collection_items', { collectionId }); }
  listMemberships(repositoryId: number) { return invoke<CollectionMembership[]>('list_memberships', { repositoryId }); }
  moveToCollection(repositoryId: number, fromId: number, toId: number) { return invoke<void>('move_to_collection', { repositoryId, fromId, toId }); }
  reorderCollection(collectionId: number, repositoryIds: number[]) { return invoke<void>('reorder_collection', { collectionId, repositoryIds }); }
  recordHistory(repository: Repository) { return invoke<void>('record_history', { repository }); }
  listHistory() { return invoke<HistoryEntry[]>('list_history'); }
  clearHistory() { return invoke<void>('clear_history'); }
  recordSearch(query: string, filters: SearchFilters) { return invoke<void>('record_search', { query, filters }); }
  listSearches() { return invoke<SearchHistoryEntry[]>('list_searches'); }
  clearSearches() { return invoke<void>('clear_searches'); }
  getPreferences() { return invoke<UserPreferences>('get_preferences'); }
  updatePreferences(preferences: UserPreferences) { return invoke<void>('update_preferences', { preferences }); }
  cacheStats() { return invoke<CacheStats>('cache_stats'); }
  clearCaches() { return invoke<number>('clear_caches'); }
  listAiProviders() { return invoke<AiProviderConfig[]>('list_ai_providers'); }
  saveAiProvider(config: AiProviderConfig, apiKey?: string) { return invoke<void>('save_ai_provider', { config, apiKey }); }
  deleteAiProvider(id: string) { return invoke<void>('delete_ai_provider', { id }); }
  testAiProvider(id: string) { return invoke<boolean>('test_ai_provider', { id }); }
  analyzeRepository(repository: Repository, readme: string | null, providerId: string) { return invoke<AiAnalysis>('analyze_repository', { repository, readme, providerId }); }
  exportBackup() { return invoke<string>('export_backup'); }
  previewBackup(json: string) { return invoke<BackupPreview>('preview_backup', { json }); }
  restoreBackup(json: string) { return invoke<void>('restore_backup', { json }); }
}

export const backend: AppBackend = isTauri() ? new TauriBackend() : new WebBackend();

/**
 * Removes every disposable cache: stored GitHub responses plus AI analysis results.
 * Favorites, notes, collections, history and preferences are never touched.
 * Returns the number of cached GitHub responses that were dropped.
 */
export async function clearAllCaches(): Promise<number> {
  // On Windows both interfaces share http_cache. Clear it exactly once inside
  // the same SQLite transaction as the AI cache and unreferenced repositories.
  if (isTauri()) return githubClient.clearCache(() => backend.clearCaches());
  await backend.clearCaches();
  return githubClient.clearCache();
}
