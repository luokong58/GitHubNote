import { useEffect, useRef } from 'react';
import { AlertCircle, LoaderCircle, RotateCw } from 'lucide-react';
import { Button } from '../ui/button';
import { useScrollContainer } from './Masonry';

interface InfiniteScrollSentinelProps {
  onIntersect: () => void;
  enabled: boolean;
  loading: boolean;
  /** Set when loading the next page failed, offering a retry instead of a silent stop. */
  error?: boolean;
  onRetry?: () => void;
}

/** Fires `onIntersect` when the end of the feed scrolls into view. */
export function InfiniteScrollSentinel({ onIntersect, enabled, loading, error, onRetry }: InfiniteScrollSentinelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const scroller = useScrollContainer();

  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;
    let active = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!active || !entry.isIntersecting) return;
        const bottom = scroller?.getBoundingClientRect().bottom ?? window.innerHeight;
        // A late observer entry can describe the end of the previous page.
        if (element.getBoundingClientRect().top > bottom + 901) return;
        observer.disconnect();
        onIntersect();
      },
      { root: scroller ?? null, rootMargin: '900px 0px' },
    );
    observer.observe(element);
    return () => { active = false; observer.disconnect(); };
  }, [enabled, onIntersect, scroller]);

  return (
    <div ref={ref} style={{ overflowAnchor: 'none' }} className="flex min-h-28 items-center justify-center py-8 text-xs text-fg-3" aria-live="polite" data-testid="feed-sentinel">
      {loading && (
        <span className="flex items-center gap-2">
          <LoaderCircle className="size-4 animate-spin" />Finding more remarkable projects…
        </span>
      )}
      {error && !loading && (
        <span className="flex flex-wrap items-center justify-center gap-2 text-fg-2">
          <AlertCircle className="size-4 text-warning" />Couldn't load more projects.
          {onRetry && <Button variant="outline" size="sm" onClick={onRetry}><RotateCw className="size-3.5" />Retry</Button>}
        </span>
      )}
    </div>
  );
}
