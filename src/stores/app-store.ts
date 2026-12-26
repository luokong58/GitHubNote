import { create } from 'zustand';
import type { AppPage, Repository } from '@/types';

interface AppState {
  page: AppPage;
  /** Repository shown in the detail panel. The page underneath stays mounted. */
  selectedRepository: Repository | null;
  searchQuery: string;
  searchRequest: number;
  showFilters: boolean;
  /** Section to open when Settings is shown next; read by the settings page when it mounts. */
  settingsSection: string | null;
  /** Scroll offset per page, so switching pages (or closing the detail panel) never loses the reader's place. */
  scrollPositions: Partial<Record<AppPage, number>>;
  setPage: (page: AppPage) => void;
  openRepository: (repository: Repository) => void;
  closeRepository: () => void;
  setSearchQuery: (query: string) => void;
  startSearch: (query: string, showFilters?: boolean) => void;
  openSettings: (section?: string | null) => void;
  saveScroll: (page: AppPage, top: number) => void;
}

export const useAppStore = create<AppState>((set) => ({
  page: 'discover',
  selectedRepository: null,
  searchQuery: '',
  searchRequest: 0,
  showFilters: false,
  settingsSection: null,
  scrollPositions: {},
  // Plain navigation opens Settings on its first section; only `openSettings(section)` chooses one,
  // and it must not linger and hijack a later visit.
  setPage: (page) => set({ page, selectedRepository: null, settingsSection: null, showFilters: false }),
  openRepository: (repository) => set({ selectedRepository: repository }),
  closeRepository: () => set({ selectedRepository: null }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  startSearch: (query, showFilters = false) => set((state) => ({
    page: 'search', searchQuery: query, selectedRepository: null, searchRequest: state.searchRequest + 1, showFilters,
  })),
  openSettings: (section = null) => set({ page: 'settings', settingsSection: section, selectedRepository: null }),
  saveScroll: (page, top) => set((state) => ({ scrollPositions: { ...state.scrollPositions, [page]: top } })),
}));
