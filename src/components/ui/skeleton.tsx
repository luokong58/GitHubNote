import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import { COVER_HEIGHTS } from '../repository/RepositoryPreview';

export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div className={cn('skeleton', className)} style={style} aria-hidden="true" />;
}

/** Placeholder mirroring a repository card, including its cover height, so the layout doesn't jump. */
export function RepositoryCardSkeleton({ coverHeight = COVER_HEIGHTS[1], lines = 2, topics = 2 }: { coverHeight?: number; lines?: number; topics?: number }) {
  return (
    <div className="repo-card" aria-hidden="true">
      <Skeleton className="w-full rounded-b-none" style={{ height: coverHeight }} />
      <div className="p-4">
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="mt-2 h-3 w-1/4" />
        <div className="mt-3 space-y-2">
          {Array.from({ length: lines }, (_, index) => <Skeleton key={index} className="h-3.5" style={{ width: `${index === lines - 1 ? 58 : 100}%` }} />)}
        </div>
        {topics > 0 && (
          <div className="mt-3 flex gap-1.5">
            {Array.from({ length: topics }, (_, index) => <Skeleton key={index} className="h-5 rounded-full" style={{ width: 48 + index * 22 }} />)}
          </div>
        )}
        <div className="mt-3.5 flex gap-3 border-t border-line pt-3">
          <Skeleton className="h-3 w-14" />
          <Skeleton className="h-3 w-8" />
          <Skeleton className="ml-auto h-3 w-12" />
        </div>
      </div>
    </div>
  );
}

/** Loading grid shown before the first page arrives; its column count tracks the real feed's breakpoints. */
export function FeedSkeleton({ count = 9 }: { count?: number }) {
  return (
    <div
      data-testid="feed-skeleton"
      className="grid gap-[18px]"
      style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))' }}
      aria-busy="true"
      aria-label="Loading repositories"
    >
      {Array.from({ length: count }, (_, index) => (
        <RepositoryCardSkeleton key={index} coverHeight={COVER_HEIGHTS[index % COVER_HEIGHTS.length]} lines={index % 3} topics={index % 2} />
      ))}
    </div>
  );
}
