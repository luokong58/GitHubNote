import { describe, expect, it } from 'vitest';
import type { Element, Root } from 'hast';
import { README_ID_PREFIX, readmeAnchorTarget, rehypeHeadingIds } from './readme-plugins';

function heading(level: number, text: string): Element {
  return { type: 'element', tagName: `h${level}`, properties: {}, children: [{ type: 'text', value: text }] };
}

describe('README heading anchors', () => {
  it('assigns plain slugs and numbers duplicates, leaving the safety prefix to the sanitizer', () => {
    const tree: Root = {
      type: 'root',
      children: [heading(1, 'Project'), heading(2, 'Getting Started'), heading(3, 'Getting started'), heading(2, '配置 說明'), heading(2, '🚀')],
    };
    rehypeHeadingIds()(tree);
    const ids = tree.children.map((child) => (child as Element).properties.id);
    expect(ids).toEqual(['project', 'getting-started', 'getting-started-1', '配置-說明', 'section']);
    // The sanitizer prepends its prefix unconditionally, so it must not be present yet.
    expect(ids.some((id) => String(id).startsWith(README_ID_PREFIX))).toBe(false);
  });

  it('maps in-page links onto the id the sanitizer will produce', () => {
    expect(readmeAnchorTarget('#guide')).toBe('user-content-guide');
    // READMEs that copy GitHub's rendered href must not end up with a doubled prefix.
    expect(readmeAnchorTarget('#user-content-guide')).toBe('user-content-guide');
    expect(readmeAnchorTarget('#getting-started-1')).toBe('user-content-getting-started-1');
    expect(readmeAnchorTarget('#%E9%85%8D%E7%BD%AE')).toBe('user-content-配置');
    expect(readmeAnchorTarget('#%E0%A4%A')).toBe(`user-content-%E0%A4%A`);
  });

  it('ignores everything that is not an in-page link', () => {
    expect(readmeAnchorTarget('#')).toBeNull();
    expect(readmeAnchorTarget('#   ')).toBeNull();
    expect(readmeAnchorTarget('https://github.com/octocat/project#guide')).toBeNull();
    expect(readmeAnchorTarget('mailto:hi@example.com')).toBeNull();
    expect(readmeAnchorTarget('guide')).toBeNull();
  });
});
