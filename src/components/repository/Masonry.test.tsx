import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { clearMeasurements } from './masonry-layout';
import { Masonry } from './Masonry';

const item = (key: string) => ({ key, node: <article>{key}</article> });
const settled = () => [...document.querySelectorAll<HTMLElement>('[data-masonry-item]')];
const glides = (element: HTMLElement) => element.classList.contains('transition-[transform,opacity]');

describe('masonry placement', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearMeasurements();
  });

  it('lands every card where it belongs on first placement and glides only afterwards', async () => {
    // jsdom has no layout; cards report a fixed height so measuring them changes the layout.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-masonry-item') ? 300 : 0;
    });
    const estimate = () => 420;
    const items = [item('a'), item('b'), item('c')];
    const view = render(<Masonry items={items} estimateHeight={estimate} />);

    await vi.waitFor(() => expect(settled().length).toBe(3));
    // Measuring moved the cards from their estimated to their real heights, which must not
    // start a slide across the neighbours: they simply appear where they belong.
    expect(settled().every((element) => element.style.opacity === '1' && !glides(element))).toBe(true);

    // A later re-layout moves cards that were already on screen; those glide.
    view.rerender(<Masonry items={[item('first'), ...items]} estimateHeight={estimate} />);
    const byKey = new Map(settled().map((element) => [element.dataset.masonryItem, element]));
    expect(['a', 'b', 'c'].every((key) => glides(byKey.get(key)!))).toBe(true);
    // jsdom may shorten a zero second coordinate, so compare the position rather than its spelling.
    expect(byKey.get('first')!.style.transform.replace(', 0px', '')).toBe('translate(0px)');
    expect(glides(byKey.get('first')!)).toBe(false);
  });
});
