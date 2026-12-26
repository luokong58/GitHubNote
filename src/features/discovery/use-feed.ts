import { useMemo } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { githubClient } from '@/services/github';
import { backend } from '@/services/backend';
import { OfflineError, RateLimitError, SecondaryRateLimitError, retryGitHubQuery } from '@/services/errors';
import { mergeRepositories } from './recommendation';
import type { Repository, SearchFilters, SearchPage, StaleReason } from '@/types';

/** Only the first screen's worth of cards is re-ranked; later pages keep their arrival order. */
export const FIRST_BATCH_SIZE = 48;

export type FeedSource = SearchFilters | SearchFilters[];
type Cursor = { batch: number; next: Record<string, number> };
type FeedPage = SearchPage & { cursor: Cursor };

function isLimited(error: unknown) {
  return error instanceof RateLimitError || error instanceof SecondaryRateLimitError;
}

export interface FeedStatus {
  /** True when every loaded page came from the local cache. */
  fromCache: boolean;
  /** Why GitHub could not be asked for fresh data, when an older copy was served instead. */
  staleReason?: StaleReason;
  /** A background refresh of the first page is in flight. */
  revalidating: boolean;
}

export interface RepositoryFeed {
  pages: SearchPage[];
  repositories: Repository[];
  status: FeedStatus;
  totalCount: number;
  incomplete: boolean;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  isRateLimited: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  fetchNextPage: () => void;
  refetch: () => void;
}

export type SortableField = 'createdAt' | 'updatedAt' | 'pushedAt' | 'stars' | 'forks';

/**
 * Infinite, de-duplicated repository feed. Each page may combine several search
 * queries (the mixed "All" channel) into one result.
 */
export function useRepositoryFeed(
  key: unknown[],
  sourceForPage: (page: number) => FeedSource,
  options: { field?: SortableField; order?: 'asc' | 'desc'; enabled?: boolean; cycle?: number } = {},
): RepositoryFeed {
  const { field, order = 'desc', enabled = true } = options;
  const query = useInfiniteQuery({
    queryKey: ['feed', ...key],
    // A disabled feed never touches the network, so an empty search form costs no quota.
    enabled,
    initialPageParam: { batch: 1, next: {} } as Cursor,
    staleTime: 5 * 60_000,
    retry: retryGitHubQuery,
    queryFn: async ({ pageParam, signal }): Promise<FeedPage> => {
      const { batch } = pageParam;
      const next = { ...pageParam.next };
      const sources = sourceForPage(batch);
      const streams = Array.isArray(sources) ? sources : [sources];
      const settled = await Promise.allSettled(streams.map(async (filters) => {
        const id = JSON.stringify(filters);
        // Feed batches alternate between streams. Each GitHub query has its own page number.
        const result = await githubClient.search(filters, next[id] ?? 1, signal);
        next[id] = result.hasMore ? result.page + 1 : 0;
        return result;
      }));
      const results = settled.flatMap((entry) => entry.status === 'fulfilled' ? [entry.value] : []);
      const failed = settled.find((entry) => entry.status === 'rejected');
      if (signal.aborted || !results.length) throw failed?.reason ?? signal.reason;
      const partial = failed && (isLimited(failed.reason) ? 'rate-limit' : failed.reason instanceof OfflineError ? 'offline' : 'error');
      // Skip exhausted streams, stopping once a full rotation has no pages left.
      let upcoming = batch + 1;
      const last = batch + (options.cycle ?? 1);
      for (; upcoming <= last; upcoming++) {
        const candidate = sourceForPage(upcoming);
        if ((Array.isArray(candidate) ? candidate : [candidate]).some((filter) => next[JSON.stringify(filter)] !== 0)) break;
      }
      const [first, ...rest] = results;
      return {
        items: mergeRepositories([], results.flatMap((result) => result.items)),
        totalCount: Math.max(first.totalCount, ...rest.map((result) => result.totalCount)),
        page: batch,
        cursor: { batch: upcoming, next },
        hasMore: upcoming <= last,
        incompleteResults: Boolean(failed) || results.some((result) => result.incompleteResults),
        source: results.every((result) => result.source === 'cache') ? 'cache' : 'github',
        staleReason: partial ?? results.find((result) => result.staleReason)?.staleReason,
        revalidating: results.some((result) => result.revalidating),
      };
    },
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.cursor : undefined),
  });

  const pages = query.data?.pages ?? [];
  const repositories = useMemo(() => {
    const merged = mergeRepositories([], pages.flatMap((page) => page.items));
    if (!field) return merged;
    // GitHub cannot sort search by creation or push date, so those orders are applied to the loaded results.
    const direction = order === 'asc' ? 1 : -1;
    const compare = typeof merged[0]?.[field] === 'number'
      ? (a: Repository, b: Repository) => (Number(a[field]) - Number(b[field])) * direction
      : (a: Repository, b: Repository) => String(a[field]).localeCompare(String(b[field])) * direction;
    return [...merged].sort(compare);
  }, [pages, field, order]);

  const status = useMemo<FeedStatus>(() => ({
    fromCache: pages.length > 0 && pages.every((page) => page.source === 'cache'),
    staleReason: pages.find((page) => page.staleReason)?.staleReason,
    revalidating: pages.some((page) => page.revalidating),
  }), [pages]);

  return {
    pages,
    repositories,
    status,
    totalCount: pages[0]?.totalCount ?? 0,
    incomplete: pages.some((page) => page.incompleteResults),
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    isRateLimited: isLimited(query.error),
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: Boolean(query.hasNextPage),
    fetchNextPage: () => void query.fetchNextPage({ cancelRefetch: false }),
    refetch: () => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch()),
  };
}

/** The reader's own signals: what is saved and what has been opened before. */
export function useRecommendationSignals() {
  const bookmarks = useQuery({ queryKey: ['bookmarks'], queryFn: () => backend.listBookmarks() });
  const history = useQuery({ queryKey: ['history'], queryFn: () => backend.listHistory() });
  const bookmarked = useMemo(() => (bookmarks.data ?? []).map((item) => item.repository), [bookmarks.data]);
  const bookmarkedNames = useMemo(() => new Set(bookmarked.map((repository) => repository.fullName.toLowerCase())), [bookmarked]);
  const viewedNames = useMemo(() => new Set((history.data ?? []).map((entry) => entry.repository.fullName.toLowerCase())), [history.data]);
  return {
    bookmarked,
    bookmarkedNames,
    viewedNames,
    ready: bookmarks.isSuccess && history.isSuccess,
    /** True once both reads have finished, successfully or not. */
    settled: (bookmarks.isSuccess || bookmarks.isError) && (history.isSuccess || history.isError),
  };
}

/**
 * Ranks the first screen only, and re-ranks it only when its contents change
 * or `signalsVersion` changes. Recommendations therefore respond to interests,
 * favorites and history without reshuffling cards while the reader is mid-scroll.
 */
export function useStableRanking(repositories: Repository[], rank: (head: Repository[]) => Repository[], signalsVersion: unknown) {
  const headKey = repositories.slice(0, FIRST_BATCH_SIZE).map((repository) => repository.id).join(',');
  // Freeze the order only. A refreshed DTO or a newly appended page must always reach the grid.
  const order = useMemo(() => rank(repositories.slice(0, FIRST_BATCH_SIZE)).map((repo) => repo.id), [headKey, signalsVersion]);
  return useMemo(() => {
    const head = new Map(repositories.slice(0, FIRST_BATCH_SIZE).map((repo) => [repo.id, repo]));
    return [...order.map((id) => head.get(id)!), ...repositories.slice(FIRST_BATCH_SIZE)];
  }, [repositories, order]);
}
