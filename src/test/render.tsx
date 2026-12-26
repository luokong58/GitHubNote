import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { DEFAULT_PREFERENCES, type Bookmark, type Collection, type LearningStatus, type Repository, type SearchFilters, type UserPreferences } from '@/types';

export const WEB_STATE_KEY = 'githubnote:web-dev-state';

/** Fresh query client per test: no retries to wait for, and local data works regardless of connectivity. */
export function renderWithProviders(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always' }, mutations: { retry: false, networkMode: 'always' } } });
  const result = render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return { ...result, client };
}

/** A saved repository exactly as the backend stores it. */
export function bookmarkFixture(repository: Repository, note = '', status: LearningStatus = 'to_learn', savedAt = '2026-01-02T03:04:05.000Z'): Bookmark {
  return { repository, note, status, bookmarkedAt: savedAt, updatedAt: savedAt };
}

/** A collection plus the membership rows that put the given repositories in it, in order. */
export function collectionFixture(id: number, name: string, repositories: Repository[] = [], description = ''): {
  collection: Collection;
  items: Array<{ collectionId: number; repositoryId: number; position: number }>;
} {
  const stamp = '2026-01-05T09:00:00.000Z';
  return {
    collection: { id, name, description, createdAt: stamp, updatedAt: stamp, itemCount: repositories.length },
    items: repositories.map((repository, position) => ({ collectionId: id, repositoryId: repository.id, position })),
  };
}

/** Pre-seeds the browser development backend exactly the way a returning user's state would look. */
export function seedWebState(state: Record<string, unknown> = {}, preferences: Partial<UserPreferences> = {}) {
  const defaults = {
    bookmarks: {}, collections: [], items: [], history: [], searches: [],
    preferences: { ...DEFAULT_PREFERENCES, onboardingComplete: true, ...preferences },
  };
  localStorage.setItem(WEB_STATE_KEY, JSON.stringify({ ...defaults, ...state }));
}

export function readWebState() {
  return JSON.parse(localStorage.getItem(WEB_STATE_KEY) ?? '{}') as {
    bookmarks: Record<string, Bookmark>;
    collections: Collection[];
    items: Array<{ collectionId: number; repositoryId: number; position: number }>;
    history: unknown[];
    searches: Array<{ id: number; query: string; filters: SearchFilters }>;
    providers: Array<{ id: string; model: string; enabled: boolean; keyConfigured: boolean; keyMask: string | null }>;
    preferences: UserPreferences;
  };
}
