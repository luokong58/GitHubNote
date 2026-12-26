import type { ReactNode } from 'react';
import { CloudAlert, Info, LoaderCircle, TimerReset, WifiOff } from 'lucide-react';
import type { RepositoryFeed } from './use-feed';
import { secondsUntilReset, useNetworkStore } from '@/stores/network-store';
import { userFacingError } from '@/services/errors';
import { compactNumber, fullNumber, fullTime } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { FeedBanner, StatePanel } from '@/components/ui/state-panel';
import { FeedSkeleton } from '@/components/ui/skeleton';

/** Consistent handling of loading, failure and empty situations across every feed page. */
export function FeedStates({ feed, online, emptyTitle, emptyDescription, onRetry }: {
  feed: RepositoryFeed;
  online: boolean;
  emptyTitle: string;
  emptyDescription: string;
  onRetry?: () => void;
}) {
  if (feed.isLoading) return <FeedSkeleton />;
  if (feed.isError) {
    return (
      <StatePanel
        type={feed.isRateLimited ? 'rate-limit' : online ? 'error' : 'offline'}
        title={feed.isRateLimited ? 'GitHub needs a short break' : online ? 'Could not load projects' : 'No saved copy of this page'}
        description={userFacingError(feed.error)}
        actionLabel="Try again"
        onAction={() => (onRetry ? onRetry() : feed.refetch())}
      />
    );
  }
  if (feed.repositories.length === 0) {
    return <StatePanel title={emptyTitle} description={emptyDescription} />;
  }
  return null;
}

/** Banners shown above a feed that is displaying cached data because GitHub could not be reached. */
export function FeedNotices({ feed, online }: { feed: RepositoryFeed; online: boolean }) {
  const search = useNetworkStore((state) => state.rateLimits.search);
  const core = useNetworkStore((state) => state.rateLimits.core);
  if (!feed.repositories.length) return null;

  if (!online) {
    return (
      <FeedBanner
        tone="accent"
        icon={WifiOff}
        title="You're offline"
        description="Showing pages saved on this device. Reconnect to load new projects — your favorites, notes and history stay available."
      />
    );
  }
  if (feed.status.staleReason === 'rate-limit') {
    const reset = secondsUntilReset(search) > 0 ? search.reset : core?.reset;
    return (
      <FeedBanner
        tone="warning"
        icon={TimerReset}
        title="GitHub's rate limit was reached"
        description={reset
          ? <>Showing results saved earlier. The quota resets automatically at <strong>{fullTime(reset * 1000)}</strong>; nothing needs to be done.</>
          : 'Showing results saved earlier. The quota resets automatically within a few minutes.'}
      />
    );
  }
  if (feed.status.staleReason === 'error') {
    return (
      <FeedBanner
        icon={CloudAlert}
        title="GitHub could not be reached"
        description="Showing results saved earlier on this device."
        action={<Button size="sm" variant="outline" onClick={feed.refetch}>Retry</Button>}
      />
    );
  }
  return null;
}

/** Small inline indicator for a background refresh of cached content. */
export function RefreshingIndicator({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-fg-3" role="status">
      <LoaderCircle className="size-3 animate-spin" />Updating in the background
    </span>
  );
}

export function EndOfFeed({ shown, total, incomplete }: { shown: number; total: number; incomplete: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1.5 py-10 text-center text-xs text-fg-3" data-testid="end-of-feed">
      <Info className="size-4" />
      <span>You're all caught up — {fullNumber(shown)} projects shown{total > shown ? ` of ${compactNumber(total)} matching` : ''}.</span>
      {incomplete && <span>GitHub reported these results as incomplete. Try a more specific search.</span>}
    </div>
  );
}

export function SectionHeading({ eyebrow, title, description, aside }: { eyebrow: ReactNode; title: string; description: string; aside?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <div className="eyebrow flex items-center gap-2 text-accent">{eyebrow}</div>
        <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-[-.035em]">{title}</h1>
        <p className="mt-1.5 text-sm text-fg-2">{description}</p>
      </div>
      {aside}
    </div>
  );
}
