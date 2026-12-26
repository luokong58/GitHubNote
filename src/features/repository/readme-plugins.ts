/**
 * rehype plugins applied to README content after raw HTML is parsed and before
 * it is sanitized and rendered. They rewrite, never execute.
 */
import type { Element, ElementContent, Root } from 'hast';
import { resolveReadmeSrcSet, resolveReadmeUrl, slugifyHeading, type ReadmeContext } from '@/lib/readme-links';

function walk(node: Root | Element, enter: (element: Element) => void) {
  for (const child of node.children) {
    if (child.type === 'element') {
      enter(child);
      walk(child, enter);
    }
  }
}

/**
 * READMEs link to files and images relative to the repository root
 * (`docs/logo.png`, `CONTRIBUTING.md`). Those only make sense on github.com,
 * so they are resolved against the owning repository and branch here. Unsafe
 * targets lose their `href`/`src` and render as plain content.
 */
export function rehypeResolveReadmeLinks(context: ReadmeContext) {
  return (tree: Root) => {
    walk(tree, (element) => {
      const properties = element.properties as Record<string, unknown>;
      if (element.tagName === 'img' && typeof properties.src === 'string') {
        const resolved = resolveReadmeUrl(properties.src, context, 'image');
        if (resolved) properties.src = resolved;
        else delete properties.src;
      }
      if (element.tagName === 'source' && typeof properties.srcSet === 'string') {
        const resolved = resolveReadmeSrcSet(properties.srcSet, context);
        if (resolved) properties.srcSet = resolved;
        else delete properties.srcSet;
      }
      if (element.tagName === 'a' && typeof properties.href === 'string') {
        const resolved = resolveReadmeUrl(properties.href, context, 'link');
        if (resolved) properties.href = resolved;
        else delete properties.href;
      }
    });
  };
}

function textContent(nodes: ElementContent[]): string {
  return nodes.map((node) => {
    if (node.type === 'text') return node.value;
    if (node.type === 'element') return textContent(node.children);
    return '';
  }).join('');
}

/**
 * Gives headings stable anchors so a README's own table of contents works.
 * Ids are plain slugs here: the sanitizer that runs next prefixes every `id`
 * with `user-content-` (its DOM-clobbering protection), and `readmeAnchorTarget`
 * maps `#guide` links to that final id. Duplicate headings get a numeric suffix
 * like on github.com.
 */
export function rehypeHeadingIds() {
  return (tree: Root) => {
    const used = new Map<string, number>();
    walk(tree, (element) => {
      if (!/^h[1-6]$/.test(element.tagName)) return;
      const base = slugifyHeading(textContent(element.children)) || 'section';
      const seen = used.get(base) ?? 0;
      used.set(base, seen + 1);
      element.properties.id = base + (seen ? `-${seen}` : '');
    });
  };
}

/** Prefix the sanitizer puts on every `id`, so README content cannot shadow document APIs. */
export const README_ID_PREFIX = 'user-content-';

/**
 * DOM id that an in-page link refers to. READMEs point at their own headings as
 * `#guide`; the matching heading ends up in the document as `user-content-guide`.
 */
export function readmeAnchorTarget(href: string): string | null {
  if (!href.startsWith('#')) return null;
  let fragment = href.slice(1).trim();
  try {
    fragment = decodeURIComponent(fragment);
  } catch {
    // A malformed escape is used as written.
  }
  if (!fragment) return null;
  return fragment.startsWith(README_ID_PREFIX) ? fragment : README_ID_PREFIX + fragment;
}
