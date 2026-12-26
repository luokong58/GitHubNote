import { useCallback, useState } from 'react';
import { ArrowDownWideNarrow, ArrowUpWideNarrow, Clock3, Info } from 'lucide-react';
import { useRepositoryFeed, useRecommendationSignals, type SortableField } from './use-feed';
import { EndOfFeed, FeedNotices, FeedStates, RefreshingIndicator, SectionHeading } from './FeedNotices';
import { baseFilters } from './recommendation';
import { Masonry } from '@/components/repository/Masonry';
import { RepositoryCard } from '@/components/repository/RepositoryCard';
import { InfiniteScrollSentinel } from '@/components/repository/InfiniteScrollSentinel';
import { isoDateDaysAgo } from '@/lib/utils';
import { useNetworkStore } from '@/stores/network-store';
import type { SearchFilters } from '@/types';

type Mode = 'updated' | 'created' | 'pushed';

interface ModeDefinition {
  id: Mode;
  label: string;
  field: SortableField;
  description: string;
  filters: () => SearchFilters;
}

const modes: ModeDefinition[] = [
  {
    id: 'created',
    label: 'Recently created',
    field: 'createdAt',
    description: 'New repositories from the last 30 days that already caught some attention, newest first.',
    filters: () => ({ ...baseFilters, minStars: 3, createdAfter: isoDateDaysAgo(30), sort: 'updated' }),
  },
  {
    id: 'updated',
    label: 'Recently updated',
    field: 'updatedAt',
    description: 'Established repositories whose metadata changed most recently.',
    filters: () => ({ ...baseFilters, minStars: 100, sort: 'updated' }),
  },
  {
    id: 'pushed',
    label: 'Recently pushed',
    field: 'pushedAt',
    description: 'Repositories with code pushed in the last two weeks, most recent commit first.',
    filters: () => ({ ...baseFilters, minStars: 100, updatedAfter: isoDateDaysAgo(14), sort: 'updated' }),
  },
];

const estimateHeight = () => 350;

/**
 * GitHub's repository search cannot sort by creation or push date, so each mode
 * narrows the API query with a date qualifier and orders the loaded results locally.
 */
export function LatestPage() {
  const [modeId, setModeId] = useState<Mode>('created');
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');
  const online = useNetworkStore((state) => state.online);
  const { bookmarkedNames } = useRecommendationSignals();
  const mode = modes.find((item) => item.id === modeId) ?? modes[0];

  const source = useCallback((): SearchFilters => ({ ...mode.filters(), order }), [mode, order]);
  const feed = useRepositoryFeed(['latest', mode.id, order], source, { field: mode.field, order });

  return (
    <div className="mx-auto max-w-[1500px] px-7 pb-10 pt-8">
      <SectionHeading
        eyebrow={<><Clock3 className="size-4" />Fresh from the community</>}
        title="New code. New possibilities."
        description={mode.description}
        aside={<RefreshingIndicator active={feed.status.revalidating} />}
      />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap rounded-xl border border-line bg-fill p-1" role="group" aria-label="Latest mode">
          {modes.map((item) => (
            <button key={item.id} role="radio" aria-checked={mode.id === item.id} data-mode={item.id} className={`channel-tab ${mode.id === item.id ? 'active' : ''}`} onClick={() => setModeId(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        <button
          className="button button-outline button-sm"
          onClick={() => setOrder((value) => (value === 'desc' ? 'asc' : 'desc'))}
          aria-label={`Change order, currently ${order === 'desc' ? 'newest first' : 'oldest first'}`}
        >
          {order === 'desc' ? <ArrowDownWideNarrow className="size-4" /> : <ArrowUpWideNarrow className="size-4" />}
          {order === 'desc' ? 'Newest first' : 'Oldest first'}
        </button>
      </div>
      <p className="mb-6 flex items-start gap-2 text-xs leading-relaxed text-fg-3">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        GitHub's search API cannot sort by this date directly, so the loaded results are ordered on this device.
      </p>

      <FeedNotices feed={feed} online={online} />
      <FeedStates feed={feed} online={online} emptyTitle="Nothing here yet" emptyDescription="No repositories matched. Try another mode." />
      {feed.repositories.length > 0 && (
        <>
          <Masonry
            data-testid="latest-feed"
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
