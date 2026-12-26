import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MarkdownView } from './MarkdownView';
import { openExternal } from '@/lib/open-external';
import { readmeMarkdown } from '@/test/fixtures';

vi.mock('@/lib/open-external', () => ({ openExternal: vi.fn() }));

const context = { owner: 'octocat', repo: 'project', branch: 'main' };

function renderReadme(markdown: string) {
  const view = render(<MarkdownView markdown={markdown} context={context} />);
  expect(view.container.firstChild).toHaveAttribute('data-testid', 'readme');
  return view.container;
}

const hostile = [
  readmeMarkdown,
  '<style>body { background: url(javascript:alert(1)) }</style>',
  '<iframe src="https://evil.example"></iframe>',
  '<form action="https://evil.example"><input type="text" name="pw"></form>',
  '<a href="https://evil.example" onclick="alert(1)">click</a>',
  '<div style="background: url(javascript:alert(1))" onmouseover="alert(1)">styled</div>',
  '',
  '![x](javascript:alert(1))',
].join('\n');

describe('README rendering', () => {
  it('strips active content from untrusted markup while keeping harmless HTML and code intact', () => {
    const container = renderReadme(hostile);

    // Nothing in this list may ever reach the document.
    expect(container.querySelector('script, style, iframe, object, embed, form, input, link, meta, base')).toBeNull();
    expect(container.innerHTML).not.toMatch(/onerror|onclick|onmouseover|javascript:|<script/i);
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();

    // Harmless inline HTML survives as real elements, not as escaped text.
    expect(screen.getByText('bold').tagName).toBe('B');
    expect(container.querySelector('p[align="center"]')).not.toBeNull();
    const logo = screen.getByAltText('logo');
    expect(logo).toHaveAttribute('src', 'https://raw.githubusercontent.com/octocat/project/main/docs/logo.png');
    expect(logo).toHaveAttribute('width', '120');
    expect(logo).not.toHaveAttribute('onerror');

    // Generics and comparisons inside code are the classic HTML-parsing casualties.
    const code = container.querySelector('pre code');
    expect(code?.textContent).toBe('const items: Array<string> = [];\nif (a < b && b > c) { run(); }');
    expect(within(container.querySelector('.code-block') as HTMLElement).getByText('ts')).toBeInTheDocument();
    // The harmless text survives, but neither its inline style nor its event handler does.
    const styled = screen.getByText('styled');
    expect(styled.tagName).toBe('DIV');
    expect(styled).not.toHaveAttribute('style');
    expect(styled).not.toHaveAttribute('onmouseover');
    // An image whose address cannot be resolved degrades to a labelled placeholder.
    expect(container.querySelector('img[src^="javascript:"]')).toBeNull();
    expect(screen.getByText('x')).toBeInTheDocument();
  });

  it('resolves relative links into the repository and neutralizes unsafe ones', () => {
    const container = renderReadme(readmeMarkdown);
    expect(screen.getByRole('link', { name: 'doc link' })).toHaveAttribute('href', 'https://github.com/octocat/project/blob/main/CONTRIBUTING.md');
    expect(screen.getByText('bad').tagName).toBe('SPAN');
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(container.querySelector('img[src^="javascript:"]')).toBeNull();
  });

  it('shows task lists as read-only state instead of interactive inputs', () => {
    const container = renderReadme(readmeMarkdown);
    expect(screen.getByRole('img', { name: 'Completed task' })).toHaveAttribute('data-checked', 'true');
    expect(screen.getByRole('img', { name: 'Open task' })).toHaveAttribute('data-checked', 'false');
    expect(container.querySelector('input')).toBeNull();
  });

  it('renders GitHub-Flavored Markdown tables, strikethrough and autolinks', () => {
    const container = renderReadme(['| Feature | Status |', '| ------- | :-----: |', '| Local   |   ✓   |', '', '~~old~~ <https://example.com/auto>'].join('\n'));
    expect(within(container.querySelector('table') as HTMLElement).getByRole('cell', { name: 'Local' })).toBeInTheDocument();
    expect(screen.getByText('old').tagName).toBe('DEL');
    expect(screen.getByRole('link', { name: 'https://example.com/auto' })).toHaveAttribute('href', 'https://example.com/auto');
  });
});

describe('README navigation', () => {
  it('hands external links to the system browser instead of navigating the app window', async () => {
    const user = userEvent.setup();
    vi.mocked(openExternal).mockResolvedValue(undefined);
    renderReadme('[Site](https://example.com/page?a=1)');
    const link = screen.getByRole('link', { name: 'Site' });
    expect(link).toHaveAttribute('title', 'Opens in your browser: https://example.com/page?a=1');
    await user.click(link);
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith('https://example.com/page?a=1');
  });

  it('scrolls to in-page anchors and gives duplicate headings unique ids', async () => {
    const user = userEvent.setup();
    const scroll = vi.mocked(Element.prototype.scrollIntoView);
    scroll.mockClear();
    // `#guide` is how READMEs link to their own headings; `#user-content-guide` is GitHub's rendered form.
    const container = renderReadme(['## Guide', '', '[Jump](#guide) and [Prefixed](#user-content-guide)', '', '### Guide'].join('\n'));
    // The sanitizer adds its safety prefix exactly once.
    expect(container.querySelector('#user-content-guide')?.tagName).toBe('H2');
    expect(container.querySelector('#user-content-guide-1')?.tagName).toBe('H3');
    expect(container.querySelector('#user-content-user-content-guide')).toBeNull();

    const heading = screen.getByRole('heading', { level: 2 });
    await user.click(screen.getByRole('link', { name: 'Jump' }));
    expect(scroll).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'start' });
    expect(scroll.mock.instances.at(-1)).toBe(heading);
    await user.click(screen.getByRole('link', { name: 'Prefixed' }));
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll.mock.instances.at(-1)).toBe(heading);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('matches anchors against headings in any script and ignores dead ones', async () => {
    const user = userEvent.setup();
    const scroll = vi.mocked(Element.prototype.scrollIntoView);
    scroll.mockClear();
    renderReadme(['## 配置 說明', '', `[A](#配置-說明) [B](#${encodeURIComponent('配置-說明')}) [C](#missing-section) [D](#配置)`].join('\n'));
    await user.click(screen.getByRole('link', { name: 'A' }));
    await user.click(screen.getByRole('link', { name: 'B' }));
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll.mock.instances.every((instance) => instance === screen.getByRole('heading', { level: 2 }))).toBe(true);
    // Dead anchors do nothing: not a missing heading, and not a prefix of a real one.
    await user.click(screen.getByRole('link', { name: 'C' }));
    await user.click(screen.getByRole('link', { name: 'D' }));
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it('explains a failed image load instead of showing a broken frame', () => {
    renderReadme('![Logo](docs/logo.png) ![Banner](https://example.com/a.png)');
    fireEvent.error(screen.getByAltText('Logo'));
    expect(screen.queryByAltText('Logo')).toBeNull();
    expect(screen.getByText('Logo')).toBeInTheDocument();
    expect(screen.getByAltText('Banner')).toBeInTheDocument();
  });

  it('copies code as text and confirms it', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    renderReadme('```ts\nconst answer = 42;\n```');
    const copy = screen.getByRole('button', { name: 'Copy code to clipboard' });
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith('const answer = 42;');
    await waitFor(() => expect(copy).toHaveTextContent('Copied'));
  });
});
