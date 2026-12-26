import { useCallback, useEffect, useMemo, useState } from 'react';
import { Compass, Info } from 'lucide-react';
import { channelLabels, recommendRepositories, sourcesForPage } from './recommendation';
import { FIRST_BATCH_SIZE, useRecommendationSignals, useRepositoryFeed, useStableRanking } from './use-feed';
import { EndOfFeed, FeedNotices, FeedStates, RefreshingIndicator, SectionHeading } from './FeedNotices';
import { FeedSkeleton } from '@/components/ui/skeleton';
import { Masonry, useScrollContainer } from '@/components/repository/Masonry';
import { RepositoryCard } from '@/components/repository/RepositoryCard';
import { estimateCardHeight } from '@/components/repository/RepositoryPreview';
import { InfiniteScrollSentinel } from '@/components/repository/InfiniteScrollSentinel';
import { usePreferences } from '@/features/settings/use-preferences';
import { INTEREST_TAGS, interestQuery } from '@/features/settings/interests';
import { useAppStore } from '@/stores/app-store';
import { useNetworkStore } from '@/stores/network-store';
import type { FeedChannel, Repository } from '@/types';

const NO_INTERESTS: string[] = [];

const signals = [
  ['Matches your interests', 'Tags you picked during setup or in Settings.'],
  ['Related to your favorites', 'Shares a language or topic with projects you saved.'],
  ['Recently pushed', 'Repositories with commits in the last weeks rank higher.'],
  ['Community adoption', 'More stars contribute, with diminishing returns.'],
  ['Complete information', 'A description and topics mean there is something to read.'],
  ['Already viewed', 'Projects you opened before are moved down, not hidden.'],
];

export function DiscoverPage() {
  const { preferences, patch } = usePreferences();
  // Stored interests are tag ids; ranking and searches use each tag's query text.
  const interestIds = useMemo(() => preferences?.interests ?? NO_INTERESTS, [preferences?.interests]);
  const interests = useMemo(() => interestIds.map(interestQuery), [interestIds]);
  const [channel, setChannel] = useState<FeedChannel>('all');
  const [explainer, setExplainer] = useState(false);
  const online = useNetworkStore((state) => state.online);
  const scroller = useScrollContainer();

  const feed = useRepositoryFeed(['discover', channel, interestIds], (page) => sourcesForPage(channel, interests, page), {
    cycle: channel === 'all' ? 2 * Math.max(1, interests.length) : 1,
  });
  const recommendation = useRecommendationSignals();

  const rankHead = useCallback(
    (head: Repository[]) => recommendRepositories(head, interests, recommendation.viewedNames, recommendation.bookmarked).map((entry) => entry.repository),
    [interests, recommendation.viewedNames, recommendation.bookmarked],
  );
  const ranked = useStableRanking(feed.repositories, rankHead, JSON.stringify([recommendation.ready, interestIds, channel]));

  // Reasons stay live even though the order is frozen, so a card explains itself after it is saved or viewed.
  const reasons = useMemo(
    () => new Map(recommendRepositories(feed.repositories.slice(0, FIRST_BATCH_SIZE), interests, recommendation.viewedNames, recommendation.bookmarked).map((entry) => [entry.repository.id, entry.reasons])),
    [feed.repositories, interests, recommendation.viewedNames, recommendation.bookmarked],
  );
  const estimates = useMemo(() => new Map(ranked.map((repository) => [String(repository.id), estimateCardHeight(repository)])), [ranked]);
  const estimateHeight = useCallback((key: string) => estimates.get(key) ?? 330, [estimates]);

  const items = useMemo(() => ranked.map((repository) => ({
    key: String(repository.id),
    node: (
      <RepositoryCard
        repository={repository}
        bookmarked={recommendation.bookmarkedNames.has(repository.fullName.toLowerCase())}
        reasons={reasons.get(repository.id)}
      />
    ),
  })), [ranked, recommendation.bookmarkedNames, reasons]);

  // The first screen is laid out once, in its final order. It waits for the reader's saved projects
  // and browsing history — two local reads that take a few milliseconds — instead of showing a
  // provisional order and reshuffling the cards a moment after they appear.
  const showFeed = recommendation.settled && feed.repositories.length > 0;

  // Switching channels starts a new feed from the top.
  useEffect(() => {
    if (scroller) scroller.scrollTop = 0;
    useAppStore.getState().saveScroll('discover', 0);
  }, [channel, scroller]);

  return (
    <div className="mx-auto max-w-[1600px] px-7 pb-10 pt-8">
      <SectionHeading
        eyebrow={<><Compass className="size-4" />Your open-source universe</>}
        title="Find something worth building."
        description="A living feed of remarkable projects, shaped by what you love."
        aside={(
          <button
            className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs text-fg-2 transition hover:bg-fill hover:text-foreground"
            onClick={() => setExplainer((value) => !value)}
            aria-expanded={explainer}
            aria-controls="recommendation-explainer"
          >
            <Info className="size-3.5" />Why these projects?
          </button>
        )}
      />

      {explainer && (
        <section id="recommendation-explainer" className="mb-6 grid gap-x-8 gap-y-3 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-2 lg:grid-cols-3" data-testid="recommendation-explainer">
          {signals.map(([title, detail]) => (
            <div key={title}>
              <div className="text-[13px] font-medium text-foreground">{title}</div>
              <p className="mt-0.5 text-xs leading-relaxed text-fg-3">{detail}</p>
            </div>
          ))}
          <div className="text-xs leading-relaxed text-fg-3 sm:col-span-2 lg:col-span-3">
            We give different owners room in the first batch. Ranking runs on this device using public repository metadata. GitHub receives search terms and project requests, including interests used as search terms.
            {interestIds.length === 0 && (
              <> <button className="text-accent hover:underline" onClick={() => useAppStore.getState().openSettings('appearance')}>Choose interests</button> to personalize the feed.</>
            )}
            {interestIds.length > 0 && (
              <> Personalized for: {interestIds.map((id) => (
                <button key={id} className="ml-1 text-accent hover:underline" title="Remove this interest" onClick={() => void patch({ interests: interestIds.filter((item) => item !== id) })}>
                  {INTEREST_TAGS.find((tag) => tag.id === id)?.label ?? id} ✕
                </button>
              ))}.</>
            )}
          </div>
        </section>
      )}

      <div className="sticky top-0 z-10 -mx-7 mb-6 flex items-center gap-2 overflow-x-auto border-b border-line bg-background/85 px-7 py-2.5 backdrop-blur-xl" role="tablist" aria-label="Discovery channels">
        {channelLabels.map((item) => (
          <button key={item.id} role="tab" aria-selected={channel === item.id} data-channel={item.id} className={`channel-tab ${channel === item.id ? 'active' : ''}`} onClick={() => setChannel(item.id)}>
            {item.label}
          </button>
        ))}
        <span className="ml-auto shrink-0 pl-3"><RefreshingIndicator active={feed.status.revalidating} /></span>
      </div>

      <FeedNotices feed={feed} online={online} />
      <FeedStates
        feed={feed}
        online={online}
        emptyTitle="No projects in this channel"
        emptyDescription="GitHub returned nothing for these filters. Try another channel."
      />

      {feed.repositories.length > 0 && !recommendation.settled && <FeedSkeleton />}
      {showFeed && (
        <>
          <Masonry items={items} estimateHeight={estimateHeight} data-testid="discover-feed" />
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
