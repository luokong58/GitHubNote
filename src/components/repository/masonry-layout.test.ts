import { afterEach, describe, expect, it } from 'vitest';
import { clearMeasurements, columnCount, columnWidthFor, computeMasonryLayout, isInRange, knownHeight, recordHeight } from './masonry-layout';

const item = (key: string, height: number) => ({ key, height, measured: true });

describe('masonry layout math', () => {
  afterEach(clearMeasurements);

  it('derives column counts from the available width and never exceeds the cap', () => {
    expect(columnCount(0, 300, 18)).toBe(0);
    expect(columnCount(300, 300, 18)).toBe(1);
    expect(columnCount(1000, 300, 18)).toBe(3);
    expect(columnCount(1272, 300, 18)).toBe(4);
    expect(columnCount(5000, 300, 18)).toBe(8);
    expect(columnCount(5000, 300, 18, 4)).toBe(4);
  });

  it('spreads the width evenly so columns plus gaps fill the container', () => {
    expect(columnWidthFor(1000, 3, 18)).toBe((1000 - 36) / 3);
    expect(columnWidthFor(1000, 1, 18)).toBe(1000);
    expect(columnWidthFor(1000, 0, 18)).toBe(0);
    expect(columnWidthFor(0, 3, 18)).toBe(0);
  });

  it('places each item in the shortest column, with ties going to the left', () => {
    const layout = computeMasonryLayout([item('a', 300), item('b', 200), item('c', 100), item('d', 250)], 3, 200, 20);
    expect(layout.items.map((entry) => [entry.column, entry.x, entry.y])).toEqual([[0, 0, 0], [1, 220, 0], [2, 440, 0], [2, 440, 120]]);
    // The tallest column ends at 120 + 250 + 20 + 20; the trailing gap is not part of the height.
    expect(layout.height).toBe(370);
    expect(layout).toMatchObject({ columns: 3, columnWidth: 200 });
  });

  it('never moves an already placed item when more pages arrive', () => {
    const first = [item('a', 300), item('b', 200), item('c', 100)];
    const before = computeMasonryLayout(first, 2, 300, 18);
    const after = computeMasonryLayout([...first, item('d', 250), item('e', 50)], 2, 300, 18);
    expect(after.items.slice(0, 3)).toEqual(before.items);
  });

  it('returns an empty layout until a width is known', () => {
    expect(computeMasonryLayout([item('a', 300)], 0, 0, 18)).toEqual({ items: [], height: 0, columns: 0, columnWidth: 0 });
    expect(computeMasonryLayout([], 3, 200, 20).height).toBe(0);
  });

  it('mounts only measured items that overlap the visible range', () => {
    const visible = { y: 100, height: 200, measured: true };
    expect(isInRange(visible, 0, 300)).toBe(true);
    expect(isInRange(visible, 250, 400)).toBe(true);
    expect(isInRange(visible, 400, 600)).toBe(false);
    expect(isInRange(visible, 0, 50)).toBe(false);
    // Estimates must be mounted wherever they are so they can be measured.
    expect(isInRange({ ...visible, measured: false, y: 10_000 }, 0, 300)).toBe(true);
  });

  it('reuses measured heights at the same width and reports a new measurement once', () => {
    expect(knownHeight('a', 300, 400)).toEqual({ height: 400, measured: false });
    expect(recordHeight('a', 300, 372)).toBe(true);
    expect(recordHeight('a', 300, 372)).toBe(false);
    expect(recordHeight('a', 300.4, 372)).toBe(false);
    expect(recordHeight('a', 300, 380)).toBe(true);
    expect(knownHeight('a', 300, 400)).toEqual({ height: 380, measured: true });
    expect(knownHeight('a', 300.5, 400)).toEqual({ height: 380, measured: true });
  });

  it('scales stale measurements when the column width changes, within sane bounds', () => {
    recordHeight('b', 300, 400);
    // Narrower columns wrap more text, so the card grows.
    const narrower = knownHeight('b', 240, 400);
    expect(narrower.measured).toBe(true);
    expect(narrower.height).toBeGreaterThan(400);
    // Covers keep a fixed height, so only part of the card shrinks: 400 × (0.55 + 0.45 × 300 / 400).
    expect(knownHeight('b', 400, 400).height).toBeCloseTo(355);
    expect(knownHeight('b', 900, 400).height).toBeCloseTo(280);
    // A stale measurement is never trusted beyond twice, or below half, the estimate.
    recordHeight('c', 900, 400);
    expect(knownHeight('c', 100, 400).height).toBe(800);
    recordHeight('d', 300, 100);
    expect(knownHeight('d', 200, 400).height).toBe(200);
  });

  it('forgets measurements once the cache is full instead of growing forever', () => {
    for (let index = 0; index < 6000; index += 1) recordHeight(`k${index}`, 300, 300);
    recordHeight('overflow', 300, 300);
    expect(knownHeight('k0', 300, 999)).toEqual({ height: 999, measured: false });
    expect(knownHeight('overflow', 300, 999).measured).toBe(true);
  });
});
