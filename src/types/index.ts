export interface Repository {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  ownerAvatarUrl: string;
  description: string;
  htmlUrl: string;
  homepage: string | null;
  language: string | null;
  topics: string[];
  stars: number;
  forks: number;
  watchers: number;
  openIssues: number;
  license: string | null;
  createdAt: string;
  updatedAt: string;
  pushedAt: string;
  defaultBranch: string;
  size: number;
}

export interface Contributor {
  login: string;
  avatarUrl: string;
  contributions: number;
  htmlUrl: string;
}

export interface RepositoryLanguages {
  languages: Record<string, number>;
  contributors: Contributor[];
}

export type FeedChannel =
  | 'all' | 'ai' | 'agent' | 'python' | 'cpp' | 'web' | 'devtools'
  | 'robotics' | 'trending' | 'updated';

export type SearchSort = 'best-match' | 'stars' | 'forks' | 'updated' | 'created' | 'help-wanted-issues';

export interface SearchFilters {
  query: string;
  language: string;
  minStars: number;
  maxStars?: number;
  updatedAfter?: string;
  createdAfter?: string;
  topics: string[];
  sort: SearchSort;
  order: 'asc' | 'desc';
}

/** Why a page was served from the local cache rather than a fresh GitHub response. */
export type StaleReason = 'rate-limit' | 'offline' | 'error';

export interface SearchPage {
  items: Repository[];
  totalCount: number;
  page: number;
  hasMore: boolean;
  incompleteResults: boolean;
  source: 'github' | 'cache';
  /** Set when GitHub could not be reached and an expired cache entry was served instead. */
  staleReason?: StaleReason;
  /** True when this cached page was returned instantly while a refresh runs in the background. */
  revalidating: boolean;
}

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  reset: number;
  used: number;
  resource: string;
}

export type LearningStatus = 'to_learn' | 'learning' | 'completed';

export const learningStatuses: LearningStatus[] = ['to_learn', 'learning', 'completed'];

export const learningStatusLabels: Record<LearningStatus, string> = {
  to_learn: 'To Learn',
  learning: 'Learning',
  completed: 'Completed',
};

export interface Bookmark {
  repository: Repository;
  note: string;
  status: LearningStatus;
  bookmarkedAt: string;
  updatedAt: string;
}

export interface Collection {
  id: number;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
}

export interface CollectionMembership {
  collectionId: number;
  collectionName: string;
}

export interface CacheStats {
  entries: number;
  bytes: number;
}

export interface HistoryEntry {
  repository: Repository;
  viewedAt: string;
}

export interface SearchHistoryEntry {
  id: number;
  query: string;
  filters: SearchFilters;
  searchedAt: string;
}

export type Theme = 'dark' | 'light';

export interface UserPreferences {
  theme: Theme;
  interests: string[];
  sidebarCollapsed: boolean;
  onboardingComplete: boolean;
  historyLimit: number;
  cacheLimitMb: number;
}

export type AiProviderKind = 'mock' | 'openai' | 'gemini' | 'claude' | 'custom';

export interface AiProviderConfig {
  id: string;
  kind: AiProviderKind;
  name: string;
  baseUrl: string;
  model: string;
  keyConfigured: boolean;
  keyMask: string | null;
  enabled: boolean;
}

export interface AiAnalysis {
  provider: string;
  model: string;
  summary: string;
  purpose: string;
  coreFeatures: string[];
  techStack: string[];
  installation: string[];
  difficulty: string;
  audience: string;
  risks: string[];
  generatedAt: string;
  cached: boolean;
}

export interface BackupPreview {
  version: number;
  exportedAt: string;
  bookmarks: number;
  collections: number;
  history: number;
  preferences: boolean;
  valid: boolean;
  errors: string[];
}

export type AppPage =
  | 'discover' | 'trending' | 'latest' | 'search' | 'favorites'
  | 'collections' | 'history' | 'settings';

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'dark',
  interests: [],
  sidebarCollapsed: false,
  onboardingComplete: false,
  historyLimit: 500,
  cacheLimitMb: 250,
};
