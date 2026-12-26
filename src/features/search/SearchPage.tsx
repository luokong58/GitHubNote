import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Search, SlidersHorizontal, X } from 'lucide-react';
import { useRepositoryFeed, useRecommendationSignals } from '@/features/discovery/use-feed';
import { EndOfFeed, FeedNotices, FeedStates, RefreshingIndicator, SectionHeading } from '@/features/discovery/FeedNotices';
import { Masonry } from '@/components/repository/Masonry';
import { RepositoryCard } from '@/components/repository/RepositoryCard';
import { InfiniteScrollSentinel } from '@/components/repository/InfiniteScrollSentinel';
import { Input, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { confirm } from '@/components/ui/confirm';
import { backend } from '@/services/backend';
import { useAppStore } from '@/stores/app-store';
import { useNetworkStore } from '@/stores/network-store';
import { useDebouncedValue } from '@/lib/use-debounced';
import { buildSearchQuery } from '@/services/github';
import { compactNumber } from '@/lib/utils';
import type { SearchFilters, SearchHistoryEntry, SearchSort } from '@/types';

const emptyFilters: SearchFilters = { query: '', language: '', minStars: 0, topics: [], sort: 'best-match', order: 'desc' };
const sortOptions: Array<{ value: SearchSort; label: string }> = [
  { value: 'best-match', label: 'Best match' },
  { value: 'stars', label: 'Most stars' },
  { value: 'forks', label: 'Most forks' },
  { value: 'updated', label: 'Recently updated' },
  { value: 'created', label: 'Recently created' },
];
/** Suggestions only; any language name can be typed. */
const commonLanguages = ['TypeScript', 'JavaScript', 'Python', 'Rust', 'Go', 'C++', 'C', 'C#', 'Java', 'Kotlin', 'Swift', 'Dart', 'Ruby', 'PHP', 'Shell', 'Vue', 'HTML', 'CSS', 'Lua', 'Zig', 'Elixir', 'Haskell', 'Objective-C', 'Jupyter Notebook'];
const filterKeys: Array<keyof SearchFilters> = ['language', 'minStars', 'maxStars', 'topics', 'updatedAfter', 'createdAfter'];
const estimateHeight = () => 350;

/** A search needs at least one meaningful term or filter; an empty request is not sent. */
export function isSearchEnabled(filters: SearchFilters): boolean {
  return Boolean(filters.query.trim() || filters.language || filters.minStars > 0 || (filters.maxStars !== undefined && filters.maxStars >= 0)
    || filters.topics.length > 0 || filters.updatedAfter || filters.createdAfter);
}

export function activeFilterCount(filters: SearchFilters): number {
  return filterKeys.filter((key) => {
    const value = filters[key];
    if (key === 'topics') return filters.topics.length > 0;
    if (key === 'minStars') return filters.minStars > 0;
    return value !== undefined && value !== null && value !== '';
  }).length;
}

/** Splits "cli, react" into clean topic names: empty pieces and stray quotes are dropped. */
export function parseTopics(text: string): string[] {
  return text.split(',').map((topic) => topic.trim().replace(/"/g, '')).filter(Boolean);
}

/** Short label for a history entry, e.g. `rust · language:Rust · ★≥500`. */
export function describeSearch(entry: Pick<SearchHistoryEntry, 'query' | 'filters'>): string {
  const parts: string[] = [];
  if (entry.query.trim()) parts.push(entry.query.trim());
  if (entry.filters.language) parts.push(`language:${entry.filters.language}`);
  if (entry.filters.minStars > 0) parts.push(`★≥${entry.filters.minStars}`);
  if (entry.filters.maxStars !== undefined) parts.push(`★≤${entry.filters.maxStars}`);
  if (entry.filters.topics.length) parts.push(entry.filters.topics.slice(0, 2).map((topic) => `#${topic}`).join(' '));
  return parts.join(' · ') || 'All repositories';
}

export function SearchPage() {
  const globalQuery = useAppStore((state) => state.searchQuery);
  const searchRequest = useAppStore((state) => state.searchRequest);
  const showFilters = useAppStore((state) => state.showFilters);
  const online = useNetworkStore((state) => state.online);
  const queryClient = useQueryClient();
  const { bookmarkedNames } = useRecommendationSignals();
  const [draft, setDraft] = useState<SearchFilters>({ ...emptyFilters, query: globalQuery });
  const [applied, setApplied] = useState<SearchFilters>({ ...emptyFilters, query: globalQuery });
  const [filtersOpen, setFiltersOpen] = useState(showFilters);
  const settledDraft = useDebouncedValue(draft, 400);

  // A search started from the global bar (Ctrl+K) takes over this page.
  // A repeated global query must also replace edits made in the local search field.
  useEffect(() => {
    if (showFilters) setFiltersOpen(true);
    if (globalQuery !== draft.query || globalQuery !== applied.query) {
      setDraft((current) => ({ ...current, query: globalQuery }));
      setApplied((current) => ({ ...current, query: globalQuery }));
    }
  }, [globalQuery, searchRequest]);

  // The topics field keeps its own text. Writing the parsed list straight back would swallow the
  // comma or space that was just typed, so a second topic could never be entered.
  const [topicsText, setTopicsText] = useState(() => draft.topics.join(', '));
  useEffect(() => {
    // Follow changes made elsewhere (reset, a recent search) but never our own typing.
    if (parseTopics(topicsText).join('\n') !== draft.topics.join('\n')) setTopicsText(draft.topics.join(', '));
  }, [draft.topics, topicsText]);

  // Every field applies after a short pause, never on each keystroke: a filter typed letter by letter
  // ("Rust", "Jupyter Notebook") must not spend one of the ten anonymous searches per key, nor fill the
  // recent list with fragments. The Search button applies what is typed at once.
  useEffect(() => {
    setApplied(settledDraft);
  }, [settledDraft]);

  const invalidRange = applied.maxStars !== undefined && applied.minStars > applied.maxStars;
  const enabled = isSearchEnabled(applied) && !invalidRange;
  const searches = useQuery({ queryKey: ['search-history'], queryFn: () => backend.listSearches() });

  // Remember executed searches so they can be re-run with one click: one record per distinct filter combination.
  const recorded = useMemo(() => JSON.stringify(applied), [applied]);
  useEffect(() => {
    if (!enabled) return;
    backend.recordSearch(applied.query, applied)
      .then(() => queryClient.invalidateQueries({ queryKey: ['search-history'] }))
      .catch((error: unknown) => console.warn('Search history could not be updated.', error));
  }, [recorded, enabled]);

  const source = useCallback(() => applied, [applied]);
  const feed = useRepositoryFeed(
    ['search', applied],
    source,
    applied.sort === 'created' ? { enabled, field: 'createdAt', order: applied.order } : { enabled },
  );

  const update = <K extends keyof SearchFilters>(key: K, value: SearchFilters[K]) => {
    setDraft((current) => ({ ...current, [key]: value }) as SearchFilters);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setApplied({ ...draft });
  };

  const applyEntry = (entry: Pick<SearchHistoryEntry, 'query' | 'filters'>) => {
    const next = { ...emptyFilters, ...entry.filters, query: entry.query, topics: [...(entry.filters.topics ?? [])] };
    setDraft(next);
    setApplied(next);
  };

  const reset = () => {
    setDraft(emptyFilters);
    setApplied(emptyFilters);
  };

  const activeFilters = activeFilterCount(applied);

  return (
    <div className="mx-auto max-w-[1500px] px-7 pb-10 pt-8">
      <SectionHeading
        eyebrow={<><Search className="size-4" />Precise discovery</>}
        title="Search GitHub repositories"
        description="Combine keywords, languages, topics and project metrics. Press Ctrl+K anywhere to start."
        aside={enabled ? <RefreshingIndicator active={feed.status.revalidating} /> : undefined}
      />

      <form onSubmit={submit} className="mb-6 rounded-2xl border border-line bg-surface p-4" role="search" aria-label="Repository search">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-[13px] size-4 text-fg-3" />
            <Input
              className="h-11 pl-10 text-sm"
              value={draft.query}
              onChange={(event) => update('query', event.target.value)}
              placeholder="e.g. local-first database, llm agent, design system…"
              aria-label="Search keywords"
              autoComplete="off"
            />
          </div>
          <Button type="submit" variant="primary" className="h-11"><Search className="size-4" />Search</Button>
          <Button type="button" variant={filtersOpen ? 'secondary' : 'outline'} className="h-11" onClick={() => setFiltersOpen((value) => !value)} aria-expanded={filtersOpen} aria-controls="search-filters">
            <SlidersHorizontal className="size-4" />Filters{activeFilters > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-accent-fg">{activeFilters}</span>}
          </Button>
          {(enabled || activeFilters > 0) && (
            <Button type="button" variant="ghost" className="h-11" onClick={reset}><X className="size-4" />Reset</Button>
          )}
        </div>

        {filtersOpen && (
          <div id="search-filters" className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="search-filters">
            <label className="field">
              <span className="field-label">Language</span>
              <Input list="language-options" value={draft.language} onChange={(event) => update('language', event.target.value)} placeholder="Any language" />
              <datalist id="language-options">{commonLanguages.map((language) => <option key={language} value={language} />)}</datalist>
            </label>
            <label className="field">
              <span className="field-label">Minimum stars</span>
              <Input type="number" min={0} step={1} value={draft.minStars || ''} onChange={(event) => update('minStars', Math.max(0, Math.floor(Number(event.target.value) || 0)))} placeholder="0" />
            </label>
            <label className="field">
              <span className="field-label">Maximum stars</span>
              <Input type="number" min={0} step={1} value={draft.maxStars ?? ''} onChange={(event) => update('maxStars', event.target.value === '' ? undefined : Math.max(0, Math.floor(Number(event.target.value))))} placeholder="No maximum" />
            </label>
            <label className="field">
              <span className="field-label">Topics</span>
              <Input value={topicsText} onChange={(event) => { setTopicsText(event.target.value); update('topics', parseTopics(event.target.value)); }} placeholder="cli, react, ai" />
            </label>
            <label className="field">
              <span className="field-label">Updated after</span>
              <Input type="date" value={draft.updatedAfter ?? ''} onChange={(event) => update('updatedAfter', event.target.value || undefined)} />
            </label>
            <label className="field">
              <span className="field-label">Created after</span>
              <Input type="date" value={draft.createdAfter ?? ''} onChange={(event) => update('createdAfter', event.target.value || undefined)} />
            </label>
            <label className="field">
              <span className="field-label">Sort by</span>
              <Select value={draft.sort} onChange={(event) => update('sort', event.target.value as SearchSort)}>
                {sortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </label>
            <label className="field">
              <span className="field-label">Order</span>
              <Select value={draft.order} onChange={(event) => update('order', event.target.value as 'asc' | 'desc')}>
                <option value="desc">Descending</option>
                <option value="asc">Ascending</option>
              </Select>
            </label>
          </div>
        )}
      </form>

      {invalidRange && <p role="alert" className="text-sm text-warning">Maximum stars must be at least the minimum.</p>}
      {!enabled && !invalidRange && (
        <section className="rounded-2xl border border-line bg-surface p-5" data-testid="recent-searches">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><History className="size-4 text-fg-3" />Recent searches</h2>
            {Boolean(searches.data?.length) && (
              <button className="text-xs text-fg-3 hover:text-foreground" onClick={async () => {
                if (!await confirm({ title: 'Clear recent searches?', description: 'This removes saved queries and filters from this device.', confirmLabel: 'Clear searches' })) return;
                await backend.clearSearches();
                await queryClient.invalidateQueries({ queryKey: ['search-history'] });
              }}>Clear</button>
            )}
          </div>
          {searches.data?.length ? (
            <div className="flex flex-wrap gap-2">
              {searches.data.slice(0, 12).map((entry) => (
                <button key={entry.id} className="badge h-8 max-w-full px-3 text-xs hover:bg-fill-hover hover:text-foreground" title={buildSearchQuery({ ...entry.filters, query: entry.query })} onClick={() => applyEntry(entry)}>
                  <span className="truncate">{describeSearch(entry)}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[13px] text-fg-3">Searches you run on this device are remembered here, locally only, so you can re-run them.</p>
          )}
        </section>
      )}

      {enabled && (
        <>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 text-[13px] text-fg-2" data-testid="search-summary">
            <span>
              {feed.isLoading ? 'Searching GitHub…' : feed.repositories.length ? (
                <>
                  {/* The total is what GitHub reports; the access cap is disclosed instead of being rounded to "1,000+". */}
                  <strong className="font-semibold text-foreground">{compactNumber(feed.totalCount)}</strong> repositories found
                  {feed.totalCount > 1000 && <span className="ml-1 text-fg-3" data-testid="search-cap-note">· GitHub search can show at most 1,000 of them</span>}
                  {feed.incomplete && <span className="ml-1 text-fg-3">· GitHub marked these results as incomplete</span>}
                </>
              ) : feed.isError ? 'Search unavailable' : 'No repositories matched'}
            </span>
            <code className="max-w-full truncate rounded-md bg-fill px-2 py-1 text-xs text-fg-3" title="The exact query sent to GitHub's search API">{buildSearchQuery(applied)}</code>
            {applied.sort === 'created' && (
              // Said plainly, so the reader knows this order is ours and not GitHub's.
              <p className="w-full text-xs text-fg-3" data-testid="created-sort-note">
                GitHub's search API cannot sort by creation date, so the projects loaded so far are ordered by it here. Choose another sort to follow GitHub's own ranking.
              </p>
            )}
          </div>
          <FeedNotices feed={feed} online={online} />
          <FeedStates feed={feed} online={online} emptyTitle="No matching repositories" emptyDescription="Try fewer filters, a wider star range or a different keyword." />
          {feed.repositories.length > 0 && (
            <>
              <Masonry
                data-testid="search-feed"
                estimateHeight={estimateHeight}
                items={feed.repositories.map((repository) => ({
                  key: String(repository.id),
                  node: <RepositoryCard repository={repository} bookmarked={bookmarkedNames.has(repository.fullName.toLowerCase())} />,
                }))}
              />
              <InfiniteScrollSentinel
                enabled={feed.hasNextPage && !feed.isFetchingNextPage && !feed.isError}
                loading={feed.isFetchingNextPage}
                error={feed.isError && feed.hasNextPage}
                onRetry={feed.refetch}
                onIntersect={feed.fetchNextPage}
              />
              {!feed.hasNextPage && !feed.isError && <EndOfFeed shown={feed.repositories.length} total={feed.totalCount} incomplete={feed.incomplete} />}
            </>
          )}
        </>
      )}
    </div>
  );
}
