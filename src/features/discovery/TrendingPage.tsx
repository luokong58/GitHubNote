import { useCallback, useState } from 'react';
import { Flame, Info } from 'lucide-react';
import { useRepositoryFeed } from './use-feed';
import { EndOfFeed, FeedNotices, FeedStates, RefreshingIndicator, SectionHeading } from './FeedNotices';
import { baseFilters } from './recommendation';
import { Masonry } from '@/components/repository/Masonry';
import { RepositoryCard } from '@/components/repository/RepositoryCard';
import { InfiniteScrollSentinel } from '@/components/repository/InfiniteScrollSentinel';
import { useRecommendationSignals } from './use-feed';
import { isoDateDaysAgo } from '@/lib/utils';
import { useNetworkStore } from '@/stores/network-store';
import type { SearchFilters } from '@/types';

type Period = 'today' | 'week' | 'month';
type Sort = 'stars' | 'forks';

const periods: Array<{ id: Period; label: string; days: number }> = [
  { id: 'today', label: 'Today', days: 0 },
  { id: 'week', label: 'This week', days: 7 },
  { id: 'month', label: 'This month', days: 30 },
];
const sorts: Array<{ id: Sort; label: string }> = [{ id: 'stars', label: 'Stars' }, { id: 'forks', label: 'Forks' }];
const estimateHeight = () => 350;

/**
 * Popular projects with activity in the chosen window, ranked by total stars or
 * forks. GitHub's REST API exposes no historical star counts, so the page never
 * presents a total as if it were growth.
 */
export function TrendingPage() {
  const [period, setPeriod] = useState<Period>('week');
  const [sort, setSort] = useState<Sort>('stars');
  const online = useNetworkStore((state) => state.online);
  const { bookmarkedNames } = useRecommendationSignals();
  const days = periods.find((item) => item.id === period)?.days ?? 7;

  const source = useCallback((): SearchFilters => ({
    ...baseFilters,
    minStars: 50,
    updatedAfter: isoDateDaysAgo(days),
    sort,
    order: 'desc',
  }), [days, sort]);

  const feed = useRepositoryFeed(['trending', period, sort], source);

  return (
    <div className="mx-auto max-w-[1500px] px-7 pb-10 pt-8">
      <SectionHeading
        eyebrow={<><Flame className="size-4" />Community pulse</>}
        title="Popular and active"
        description="Widely adopted repositories that received pushes in the selected period."
        aside={<RefreshingIndicator active={feed.status.revalidating} />}
      />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Segmented options={periods} value={period} onChange={setPeriod} label="Period" />
        <Segmented options={sorts} value={sort} onChange={setSort} label="Rank by" />
      </div>
      <p className="mb-6 flex items-start gap-2 text-xs leading-relaxed text-fg-3" data-testid="trending-explainer">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        Ranked by the current total of {sort} among repositories pushed since {isoDateDaysAgo(days)}. GitHub's API provides no historical star counts, so GitHubNote does not estimate growth.
      </p>

      <FeedNotices feed={feed} online={online} />
      <FeedStates feed={feed} online={online} emptyTitle="No active projects found" emptyDescription="Nothing matched this period. Try a longer window." />
      {feed.repositories.length > 0 && (
        <>
          <Masonry
            data-testid="trending-feed"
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
    </div>
  );
}

function Segmented<T extends string>({ options, value, onChange, label }: {
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="flex rounded-xl border border-line bg-fill p-1" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.id} role="radio" aria-checked={value === option.id} className={`channel-tab ${value === option.id ? 'active' : ''}`} onClick={() => onChange(option.id)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}
