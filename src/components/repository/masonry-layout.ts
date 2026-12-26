/**
 * Pure masonry layout math. Items flow in order into the currently shortest
 * column, so appending items never moves the ones already placed.
 */
export interface LayoutInput {
  key: string;
  /** Measured or estimated height in pixels. */
  height: number;
  /** False when `height` is an estimate that still needs measuring on screen. */
  measured: boolean;
}

export interface PlacedItem extends LayoutInput {
  x: number;
  y: number;
  column: number;
}

export interface MasonryLayout {
  items: PlacedItem[];
  /** Total height of the laid-out container, or 0 while no column width is known. */
  height: number;
  columns: number;
  columnWidth: number;
}

export const MAX_COLUMNS = 8;

export function columnCount(width: number, minColumnWidth: number, gap: number, maxColumns = MAX_COLUMNS): number {
  if (width <= 0) return 0;
  return Math.max(1, Math.min(maxColumns, Math.floor((width + gap) / (minColumnWidth + gap))));
}

export function columnWidthFor(width: number, columns: number, gap: number): number {
  if (columns <= 0 || width <= 0) return 0;
  return (width - gap * (columns - 1)) / columns;
}

export function computeMasonryLayout(items: LayoutInput[], columns: number, columnWidth: number, gap: number): MasonryLayout {
  if (columns <= 0 || columnWidth <= 0) return { items: [], height: 0, columns: 0, columnWidth: 0 };
  const columnHeights = new Array<number>(columns).fill(0);
  const placed: PlacedItem[] = items.map((item) => {
    let column = 0;
    for (let index = 1; index < columns; index += 1) {
      // Ties go to the leftmost column so the layout stays stable between renders.
      if (columnHeights[index] < columnHeights[column] - 0.01) column = index;
    }
    const entry: PlacedItem = { ...item, x: column * (columnWidth + gap), y: columnHeights[column], column };
    columnHeights[column] += item.height + gap;
    return entry;
  });
  const tallest = columnHeights.reduce((max, value) => Math.max(max, value), 0);
  return { items: placed, height: placed.length ? Math.max(0, tallest - gap) : 0, columns, columnWidth };
}

/** Items overlapping the visible range must be rendered; everything else can stay unmounted. */
export function isInRange(item: Pick<PlacedItem, 'y' | 'height' | 'measured'>, top: number, bottom: number): boolean {
  if (!item.measured) return true;
  return item.y + item.height >= top && item.y <= bottom;
}

interface Measurement {
  width: number;
  height: number;
}

const measurements = new Map<string, Measurement>();
const MEASUREMENT_LIMIT = 6000;

function remember(key: string, value: Measurement) {
  if (measurements.size >= MEASUREMENT_LIMIT) measurements.clear();
  measurements.set(key, value);
}

/**
 * Best known height for an item at the given column width. When an item was last
 * measured at a different width its height is scaled: narrower columns wrap more
 * text. It counts as known (so it need not be force-mounted), and is re-measured
 * exactly as soon as it scrolls into view.
 */
export function knownHeight(key: string, columnWidth: number, fallback: number): { height: number; measured: boolean } {
  const entry = measurements.get(key);
  if (!entry) return { height: fallback, measured: false };
  if (Math.abs(entry.width - columnWidth) <= 1) return { height: entry.height, measured: true };
  const ratio = entry.width / Math.max(1, columnWidth);
  // Card covers keep a fixed height, so only part of the card scales with the column width.
  const scaled = entry.height * (0.55 + 0.45 * ratio);
  return { height: Math.max(fallback * 0.5, Math.min(scaled, fallback * 2)), measured: true };
}

export function recordHeight(key: string, columnWidth: number, height: number): boolean {
  const entry = measurements.get(key);
  const rounded = Math.round(columnWidth);
  if (entry && entry.width === rounded && entry.height === height) return false;
  remember(key, { width: rounded, height });
  return true;
}

/** Test helper: forget every measurement. */
export function clearMeasurements(): void {
  measurements.clear();
}
