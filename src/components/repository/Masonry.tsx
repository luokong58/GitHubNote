import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { columnCount, columnWidthFor, computeMasonryLayout, isInRange, knownHeight, recordHeight } from './masonry-layout';

interface MasonryItem { key: string; node: ReactNode }

interface MasonryProps {
  items: MasonryItem[];
  minColumnWidth?: number;
  gap?: number;
  /** Rough height for items that have never been measured at this width. */
  estimateHeight?: (key: string) => number;
  className?: string;
  'data-testid'?: string;
}

/** Pixels of cards kept mounted above and below the viewport so fast scrolling never shows gaps. */
const RENDER_BUFFER = 1400;

/** The scrollable element that contains the page, provided by the app shell. */
export const ScrollContainerContext = createContext<HTMLElement | null>(null);

export function useScrollContainer(): HTMLElement | null {
  return useContext(ScrollContainerContext);
}

/**
 * True masonry: every card is measured and placed into the shortest column, so
 * cards of different heights interlock instead of lining up in a uniform grid.
 *
 * Only cards near the viewport stay mounted, which keeps a feed of several
 * hundred repositories as smooth as the first screen.
 */
export function Masonry({ items, minColumnWidth = 300, gap = 18, estimateHeight, className, 'data-testid': testId }: MasonryProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const scroller = useContext(ScrollContainerContext);
  const [width, setWidth] = useState(0);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [range, setRange] = useState({ top: Number.NEGATIVE_INFINITY, bottom: Number.POSITIVE_INFINITY });

  const columns = useMemo(() => columnCount(width, minColumnWidth, gap), [width, minColumnWidth, gap]);
  const columnWidth = columnWidthFor(width, columns, gap);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    // Give the container height before the first IntersectionObserver delivery.
    // Otherwise the sentinel briefly sits at the top and spends another search.
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Re-measure whenever fonts finish loading or text metrics shift for another reason.
  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => { if (alive) setLayoutVersion((version) => version + 1); });
    return () => { alive = false; };
  }, []);

  // Measure mounted cards before paint. A changed height invalidates the layout once, then settles.
  useLayoutEffect(() => {
    if (!columnWidth) return;
    let changed = false;
    nodes.current.forEach((node, key) => {
      const height = node.offsetHeight;
      if (height > 0 && recordHeight(key, columnWidth, height)) changed = true;
    });
    if (changed) setLayoutVersion((version) => version + 1);
  });

  // Track what part of the content is visible inside the scroll container.
  useEffect(() => {
    if (!scroller) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const container = containerRef.current;
      if (!container) return;
      const rootBounds = scroller.getBoundingClientRect();
      const offset = container.getBoundingClientRect().top - rootBounds.top + scroller.scrollTop;
      setRange({
        top: scroller.scrollTop - offset - RENDER_BUFFER,
        bottom: scroller.scrollTop + scroller.clientHeight - offset + RENDER_BUFFER,
      });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    scroller.addEventListener('scroll', schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', schedule);
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scroller, layoutVersion]);

  const layout = useMemo(() => computeMasonryLayout(
    items.map((item) => ({ key: item.key, ...knownHeight(item.key, columnWidth, estimateHeight?.(item.key) ?? 320) })),
    columns,
    columnWidth,
    gap,
  ), [items, columns, columnWidth, gap, estimateHeight, layoutVersion]);

  const byKey = useMemo(() => new Map(items.map((item) => [item.key, item.node])), [items]);

  const register = useCallback((key: string) => (node: HTMLDivElement | null) => {
    if (node) nodes.current.set(key, node);
    else nodes.current.delete(key);
  }, []);

  // Cards measured a moment ago glide when a resize moves them; a card's very first placement
  // must land where it belongs. Measuring it already forces a style computation, so without this
  // the first screen would slide every card from its estimated position across its neighbours.
  const animatedKeys = useRef(new Set<string>());

  useLayoutEffect(() => {
    animatedKeys.current = new Set(layout.items.filter((placed) => placed.measured).map((placed) => placed.key));
  });

  return (
    <div
      ref={containerRef}
      className={cn('relative w-full', className)}
      style={{ height: layout.height }}
      data-testid={testId}
      data-total-items={items.length}
      data-columns={columns}
    >
      {layout.items.map((placed) => {
        // A mounted card must size itself naturally so it can be measured; only an
        // unmounted placeholder reserves its space with an explicit height.
        const mounted = isInRange(placed, range.top, range.bottom);
        const glides = placed.measured && animatedKeys.current.has(placed.key);
        return (
          <div
            key={placed.key}
            ref={register(placed.key)}
            data-masonry-item={placed.key}
            className={cn('absolute left-0 top-0 ease-out', glides ? 'transition-[transform,opacity] duration-300' : 'transition-opacity duration-300')}
            style={{
              width: columnWidth,
              height: mounted ? undefined : placed.height,
              transform: `translate(${placed.x}px, ${placed.y}px)`,
              opacity: placed.measured ? 1 : 0,
            }}
          >
            {mounted ? byKey.get(placed.key) : null}
          </div>
        );
      })}
    </div>
  );
}
