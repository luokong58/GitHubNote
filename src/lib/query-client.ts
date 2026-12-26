import { QueryClient } from '@tanstack/react-query';

/**
 * The single TanStack Query client. It lives outside `App.tsx` so services can
 * invalidate queries without importing the component tree.
 *
 * `networkMode: 'always'` is essential: the default `online` mode pauses every
 * query while the OS reports no network, including the ones that only read the
 * local SQLite library. Offline handling is decided per query instead — local
 * data always runs, GitHub requests fall back to cache inside the client.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 60_000, networkMode: 'always' },
    mutations: { retry: 0, networkMode: 'always' },
  },
});
