import type { AppBackend, CollectionItemInput } from './backend';
import { createBackup, parseBackup, backupPreview } from './backup';
import { DEFAULT_PREFERENCES, learningStatuses, type AiAnalysis, type AiProviderConfig, type Bookmark, type Collection, type CollectionMembership, type HistoryEntry, type LearningStatus, type Repository, type SearchFilters, type SearchHistoryEntry, type UserPreferences } from '@/types';

/**
 * In-process backend for the browser development shell and automated tests.
 * It mirrors the Rust implementation's rules (limits, status values, cascade
 * behaviour) but persists to localStorage. It cannot store credentials, so real
 * AI providers are refused here; only the local Mock provider works.
 */
const STORAGE_KEY = 'githubnote:web-dev-state';
const SEARCH_HISTORY_LIMIT = 50;
const NOTE_LIMIT = 50_000;

const now = () => new Date().toISOString();

const defaultProviders: AiProviderConfig[] = [
  { id: 'mock', kind: 'mock', name: 'Mock Provider', baseUrl: '', model: 'mock-project-analyst', keyConfigured: false, keyMask: null, enabled: true },
  { id: 'openai', kind: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', keyConfigured: false, keyMask: null, enabled: false },
  { id: 'gemini', kind: 'gemini', name: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash', keyConfigured: false, keyMask: null, enabled: false },
  { id: 'claude', kind: 'claude', name: 'Claude', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5', keyConfigured: false, keyMask: null, enabled: false },
  { id: 'custom', kind: 'custom', name: 'OpenAI Compatible', baseUrl: 'http://localhost:11434/v1', model: 'your-model', keyConfigured: false, keyMask: null, enabled: false },
];

interface WebState {
  bookmarks: Record<string, Bookmark>;
  collections: Collection[];
  items: CollectionItemInput[];
  history: HistoryEntry[];
  searches: SearchHistoryEntry[];
  preferences: UserPreferences;
  providers: AiProviderConfig[];
}

function initialState(): WebState {
  return { bookmarks: {}, collections: [], items: [], history: [], searches: [], preferences: { ...DEFAULT_PREFERENCES }, providers: defaultProviders.map((provider) => ({ ...provider })) };
}

function load(): WebState {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<WebState>;
    return {
      ...initialState(),
      ...parsed,
      preferences: { ...DEFAULT_PREFERENCES, ...parsed.preferences },
      providers: defaultProviders.map((provider) => parsed.providers?.find((entry) => entry.id === provider.id) ?? provider),
    };
  } catch {
    return initialState();
  }
}

function save(state: WebState) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function validateNote(note: string, status: LearningStatus) {
  if (note.length > NOTE_LIMIT) throw new Error('Notes cannot exceed 50,000 characters.');
  if (!learningStatuses.includes(status)) throw new Error('Invalid learning status.');
}

function validateCollection(name: string, description: string) {
  if (!name.trim() || name.trim().length > 80 || description.length > 300) {
    throw new Error('Collection name must be 1–80 characters and description at most 300.');
  }
}

export class WebBackend implements AppBackend {
  async listBookmarks(query = '', sort: 'recent' | 'stars' = 'recent') {
    const needle = query.trim().toLowerCase();
    return Object.values(load().bookmarks)
      .filter((item) => !needle || `${item.repository.fullName} ${item.repository.description} ${item.note} ${item.repository.topics.join(' ')}`.toLowerCase().includes(needle))
      .sort((a, b) => sort === 'stars' ? b.repository.stars - a.repository.stars : b.bookmarkedAt.localeCompare(a.bookmarkedAt));
  }

  async toggleBookmark(repository: Repository, expected?: string | null) {
    const state = load();
    const key = repository.fullName.toLowerCase();
    if (expected !== undefined && (state.bookmarks[key]?.updatedAt ?? null) !== expected) {
      throw new Error('This favorite changed. Review it before trying again.');
    }
    if (state.bookmarks[key]) {
      delete state.bookmarks[key];
      state.items = state.items.filter((item) => item.repositoryId !== repository.id);
      save(state);
      return false;
    }
    const timestamp = now();
    state.bookmarks[key] = { repository, note: '', status: 'to_learn', bookmarkedAt: timestamp, updatedAt: timestamp };
    save(state);
    return true;
  }

  async saveNote(repository: Repository, note: string, status: LearningStatus) {
    validateNote(note, status);
    const state = load();
    const key = repository.fullName.toLowerCase();
    const updatedAt = now();
    state.bookmarks[key] = { repository, note, status, bookmarkedAt: state.bookmarks[key]?.bookmarkedAt ?? updatedAt, updatedAt };
    save(state);
  }

  async updateBookmark(fullName: string, note: string, status: LearningStatus) {
    validateNote(note, status);
    const state = load();
    const item = state.bookmarks[fullName.toLowerCase()];
    if (!item) throw new Error('Bookmark this repository before adding notes.');
    state.bookmarks[fullName.toLowerCase()] = { ...item, note, status, updatedAt: now() };
    save(state);
  }

  async listCollections() {
    return load().collections.map((collection) => ({
      ...collection,
      itemCount: load().items.filter((item) => item.collectionId === collection.id).length,
    }));
  }

  async createCollection(name: string, description: string) {
    validateCollection(name, description);
    const state = load();
    const timestamp = now();
    const collection: Collection = { id: Math.max(0, ...state.collections.map((item) => item.id)) + 1, name: name.trim(), description, createdAt: timestamp, updatedAt: timestamp, itemCount: 0 };
    state.collections.push(collection);
    save(state);
    return collection;
  }

  async updateCollection(id: number, name: string, description: string) {
    validateCollection(name, description);
    const state = load();
    const item = state.collections.find((entry) => entry.id === id);
    if (!item) throw new Error('Collection not found.');
    Object.assign(item, { name: name.trim(), description, updatedAt: now() });
    save(state);
  }

  // Deleting a collection removes only the grouping; favorites and notes are kept.
  async deleteCollection(id: number) {
    const state = load();
    state.collections = state.collections.filter((item) => item.id !== id);
    state.items = state.items.filter((item) => item.collectionId !== id);
    save(state);
  }

  async addToCollection(collectionId: number, repository: Repository) {
    const state = load();
    if (!state.collections.some((item) => item.id === collectionId)) throw new Error('Collection not found.');
    const key = repository.fullName.toLowerCase();
    if (!state.bookmarks[key]) {
      const timestamp = now();
      state.bookmarks[key] = { repository, note: '', status: 'to_learn', bookmarkedAt: timestamp, updatedAt: timestamp };
    }
    if (!state.items.some((item) => item.collectionId === collectionId && item.repositoryId === repository.id)) {
      const position = state.items.filter((item) => item.collectionId === collectionId).length;
      state.items.push({ collectionId, repositoryId: repository.id, position });
    }
    state.collections = state.collections.map((item) => item.id === collectionId ? { ...item, updatedAt: now() } : item);
    save(state);
  }

  async removeFromCollection(collectionId: number, repositoryId: number) {
    const state = load();
    state.items = state.items.filter((item) => !(item.collectionId === collectionId && item.repositoryId === repositoryId));
    save(state);
  }

  async listCollectionItems(collectionId: number) {
    const state = load();
    const ordered = state.items
      .filter((item) => item.collectionId === collectionId)
      .sort((a, b) => a.position - b.position)
      .map((item) => item.repositoryId);
    return ordered.flatMap((id) => Object.values(state.bookmarks).filter((item) => item.repository.id === id));
  }

  async listMemberships(repositoryId: number): Promise<CollectionMembership[]> {
    const state = load();
    return state.items
      .filter((item) => item.repositoryId === repositoryId)
      .flatMap((item) => state.collections.filter((collection) => collection.id === item.collectionId))
      .map((collection) => ({ collectionId: collection.id, collectionName: collection.name }));
  }

  async moveToCollection(repositoryId: number, fromId: number, toId: number) {
    const state = load();
    if (!state.collections.some((item) => item.id === toId)) throw new Error('Collection not found.');
    const entry = state.items.find((item) => item.repositoryId === repositoryId && item.collectionId === fromId);
    if (!entry) return;
    const position = state.items.filter((item) => item.collectionId === toId).length;
    Object.assign(entry, { collectionId: toId, position });
    save(state);
  }

  async reorderCollection(collectionId: number, repositoryIds: number[]) {
    const state = load();
    state.items
      .filter((item) => item.collectionId === collectionId)
      .forEach((item) => { item.position = repositoryIds.indexOf(item.repositoryId); });
    save(state);
  }

  async recordHistory(repository: Repository) {
    const state = load();
    const key = repository.fullName.toLowerCase();
    state.history = [{ repository, viewedAt: now() }, ...state.history.filter((item) => item.repository.fullName.toLowerCase() !== key)];
    state.history = state.history.slice(0, state.preferences.historyLimit);
    save(state);
  }

  async listHistory() { return load().history; }

  async clearHistory() { const state = load(); state.history = []; save(state); }

  async recordSearch(query: string, filters: SearchFilters) {
    const trimmed = query.trim();
    const state = load();
    const signature = JSON.stringify([trimmed, filters.language, filters.minStars, filters.maxStars ?? null, filters.topics]);
    state.searches = [{ id: Math.max(0, ...state.searches.map((item) => item.id)) + 1, query: trimmed, filters, searchedAt: now() }, ...state.searches.filter((item) => JSON.stringify([item.query, item.filters.language, item.filters.minStars, item.filters.maxStars ?? null, item.filters.topics]) !== signature)];
    state.searches = state.searches.slice(0, SEARCH_HISTORY_LIMIT);
    save(state);
  }

  async listSearches() { return load().searches; }

  async clearSearches() { const state = load(); state.searches = []; save(state); }

  async getPreferences() { return load().preferences; }

  async updatePreferences(preferences: UserPreferences) {
    if (!['dark', 'light'].includes(preferences.theme) || !Number.isInteger(preferences.historyLimit) || preferences.historyLimit < 1 || preferences.historyLimit > 5000) throw new Error('Invalid preferences.');
    const state = load();
    state.preferences = { ...preferences, interests: [...new Set(preferences.interests.map((interest) => interest.trim()).filter(Boolean))] };
    state.history = state.history.slice(0, preferences.historyLimit);
    save(state);
  }

  async cacheStats() { return { entries: 0, bytes: 0 }; }

  async clearCaches() { return 0; }

  async listAiProviders() { return load().providers; }

  async saveAiProvider(config: AiProviderConfig, apiKey?: string) {
    if (apiKey) throw new Error('Browser development mode cannot securely store API keys. Use the Windows app.');
    const state = load();
    state.providers = state.providers.map((item) => item.id === config.id ? { ...config } : item);
    save(state);
  }

  async deleteAiProvider(id: string) {
    const state = load();
    state.providers = state.providers.map((item) => item.id === id ? { ...item, keyConfigured: false, keyMask: null, enabled: item.kind === 'mock' } : item);
    save(state);
  }

  async testAiProvider(id: string) {
    const provider = load().providers.find((item) => item.id === id);
    if (!provider) throw new Error('AI provider not found.');
    if (provider.kind !== 'mock' && !provider.keyConfigured) throw new Error('Configure and securely save an API key first.');
    return true;
  }

  async analyzeRepository(repository: Repository, _readme: string | null, providerId: string): Promise<AiAnalysis> {
    const provider = load().providers.find((item) => item.id === providerId);
    if (!provider) throw new Error('AI provider not found.');
    if (provider.kind !== 'mock') throw new Error('Real AI requests are only available in the desktop app with a saved BYOK credential.');
    return {
      provider: provider.name,
      model: provider.model,
      summary: `${repository.fullName} is an open-source ${repository.language ?? 'software'} project. ${repository.description} This local Mock analysis is based on public metadata, not a semantic review of its complete source code.`,
      purpose: repository.description,
      coreFeatures: repository.topics.length
        ? repository.topics.slice(0, 6).map((topic) => `Metadata indicates a focus on ${topic}; verify details in project documentation.`)
        : ['No feature list inferred: consult the README for verified capabilities.'],
      techStack: [repository.language ?? 'multiple languages', ...repository.topics.slice(0, 4)],
      installation: [
        'Open the README section on installation or getting started; GitHubNote shows it verbatim.',
        'Verify prerequisites, release artifacts and checksums on the project\'s official release page.',
        'Run any command yourself in your own terminal — GitHubNote never executes README or AI output.',
      ],
      difficulty: repository.size > 100_000
        ? 'Advanced — the repository is large; begin with the architecture and official examples.'
        : repository.size > 10_000
          ? 'Intermediate — review the architecture, documentation and contribution guide.'
          : 'Beginner-friendly to intermediate — the codebase appears relatively focused.',
      audience: `Developers interested in ${repository.topics.join(', ') || repository.language || 'open source'}.`,
      risks: [
        'Mock output is deterministic metadata analysis, not a substitute for source-code review.',
        'Verify maintenance activity, license compatibility, dependency health and security advisories before adoption.',
      ],
      generatedAt: now(),
      cached: false,
    };
  }

  async exportBackup() {
    const state = load();
    return createBackup({
      bookmarks: Object.values(state.bookmarks),
      collections: state.collections,
      collectionItems: state.items,
      history: state.history,
      preferences: state.preferences as unknown as Record<string, unknown>,
    });
  }

  async previewBackup(json: string) { return backupPreview(parseBackup(json)); }

  async restoreBackup(json: string) {
    const data = parseBackup(json);
    const state = load();
    state.bookmarks = Object.fromEntries(data.bookmarks.map((item) => [item.repository.fullName.toLowerCase(), item]));
    state.collections = data.collections;
    state.items = data.collectionItems;
    state.history = data.history;
    if (data.preferences) {
      // Restoring a library never sends the reader back to the welcome screen unless the backup says so.
      const onboardingComplete = (data.preferences.onboardingComplete as boolean | undefined) ?? state.preferences.onboardingComplete;
      state.preferences = { ...DEFAULT_PREFERENCES, ...data.preferences, onboardingComplete } as unknown as UserPreferences;
    }
    save(state);
  }
}
