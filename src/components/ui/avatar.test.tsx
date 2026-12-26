import { describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { Avatar } from './avatar';

describe('avatar', () => {
  it('shows the account picture while it loads and an initial tile when it cannot be loaded', () => {
    const { container, rerender } = render(<Avatar src="https://avatars.githubusercontent.com/u/1?v=4" name="morluto" className="size-10 rounded-lg" />);
    const picture = container.querySelector('img');
    expect(picture).toHaveAttribute('src', 'https://avatars.githubusercontent.com/u/1?v=4');
    // Decorative: the account is named right next to it.
    expect(picture).toHaveAttribute('alt', '');

    fireEvent.error(picture!);
    expect(container.querySelector('img')).toBeNull();
    const tile = container.querySelector('span')!;
    expect(tile).toHaveTextContent('M');
    expect(tile).toHaveAttribute('aria-hidden', 'true');
    expect(tile.className).toContain('size-10');

    // Another account in the same slot gets a fresh attempt at its own picture.
    rerender(<Avatar src="https://avatars.githubusercontent.com/u/2?v=4" name="octocat" className="size-10 rounded-lg" />);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://avatars.githubusercontent.com/u/2?v=4');
  });

  it('never renders an image without an address', () => {
    const { container } = render(<Avatar src="" name="octocat" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container).toHaveTextContent('O');
  });
});
