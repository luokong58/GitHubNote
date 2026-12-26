/**
 * Pure helpers for turning README markup into safe, navigable content.
 * No React here so the rules can be unit-tested directly.
 */
import { defaultSchema } from 'rehype-sanitize';

/** A rehype-sanitize allow-list, typed from the library's own default. */
type Schema = typeof defaultSchema;

/** Where a README lives; relative URLs are resolved against its repository and branch. */
export interface ReadmeContext {
  owner: string;
  repo: string;
  branch: string;
}

/** Re-encodes a path without double-encoding segments that are already escaped. */
export function encodePath(path: string): string {
  return path
    .split('/')
    .map((segment) => (/%[0-9A-Fa-f]{2}/.test(segment) ? segment : encodeURIComponent(segment)))
    .join('/');
}

/**
 * Resolves a URL found in a README to an absolute HTTPS URL.
 *
 * - `#fragment` stays as-is (it targets a heading inside this README).
 * - Absolute `https:` URLs and `mailto:` links pass through.
 * - Protocol-relative `//host/x` becomes `https://host/x`.
 * - Relative paths point into the repository: links open the file on github.com,
 *   images load from raw.githubusercontent.com.
 * - Anything else (`javascript:`, `data:`, plain `http:`, unknown schemes) is dropped.
 */
export function resolveReadmeUrl(value: string | null | undefined, context: ReadmeContext, kind: 'link' | 'image'): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('#')) return trimmed;
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return /^mailto:/i.test(trimmed) ? trimmed : null;
  }

  const suffixIndex = trimmed.search(/[?#]/);
  const rawPath = suffixIndex === -1 ? trimmed : trimmed.slice(0, suffixIndex);
  const suffix = suffixIndex === -1 ? '' : trimmed.slice(suffixIndex);
  const path = rawPath.replace(/^\.?\//, '');
  if (!path) return null;
  const encoded = encodePath(path);
  const base = `https://github.com/${context.owner}/${context.repo}`;
  if (kind === 'image') return `https://raw.githubusercontent.com/${context.owner}/${context.repo}/${context.branch}/${encoded}${suffix}`;
  if (rawPath.endsWith('/')) return `${base}/tree/${context.branch}/${encoded}${suffix}`;
  return `${base}/blob/${context.branch}/${encoded}${suffix}`;
}

/** Resolves a `srcset` attribute, keeping only HTTPS or resolvable candidates. */
export function resolveReadmeSrcSet(value: string | null | undefined, context: ReadmeContext): string | null {
  if (!value) return null;
  const candidates = value
    .split(',')
    .map((candidate) => candidate.trim())
    .filter(Boolean)
    .map((candidate) => {
      const [url, ...descriptor] = candidate.split(/\s+/);
      const resolved = resolveReadmeUrl(url, context, 'image');
      return resolved ? [resolved, ...descriptor].join(' ') : null;
    })
    .filter((candidate): candidate is string => candidate !== null);
  return candidates.length ? candidates.join(', ') : null;
}

/** GitHub-style heading anchor: lowercase, punctuation removed, spaces become hyphens. */
export function slugifyHeading(text: string): string {
  return text
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

const BLOCK_ELEMENTS = ['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'td', 'th', 'tr', 'thead', 'tbody', 'table', 'li', 'ul', 'ol', 'section', 'header', 'footer', 'main', 'article', 'aside', 'figure', 'figcaption', 'blockquote', 'details', 'summary'];
const ALIGN = /^(left|center|right|justify)$/;
const base = defaultSchema;

/**
 * Allow-list applied to README HTML after raw markup is parsed and before React sees it.
 * Starts from the GitHub-derived `defaultSchema` and only widens it for harmless
 * presentational attributes READMEs commonly rely on.
 */
export const readmeSanitizeSchema: Schema = {
  ...base,
  tagNames: [...(base.tagNames ?? []), 'picture', 'source', 'figure', 'figcaption', 'center', 'font', 'span', 'section', 'header', 'footer', 'main', 'article', 'aside'],
  // Disallowed elements are normally unwrapped and their children kept. These hold text
  // that was never meant to be read (CSS, embed fallbacks, document titles), so they go entirely.
  strip: [...(base.strip ?? []), 'style', 'title', 'iframe', 'noembed', 'noframes', 'xmp', 'plaintext', 'textarea'],
  attributes: {
    ...base.attributes,
    '*': [...(base.attributes?.['*'] ?? []), 'align'],
    img: [...(base.attributes?.img ?? []), ['width', /^\d{1,5}%?$/], ['height', /^\d{1,5}%?$/], 'loading', 'decoding'],
    source: [['srcSet', /./], ['type', /^image\/[a-z0-9.+-]+$/i], 'media'],
    a: [...(base.attributes?.a ?? []), 'target'],
    ...Object.fromEntries(BLOCK_ELEMENTS.map((tag) => [tag, [...(base.attributes?.[tag] ?? []), ['align', ALIGN]]])),
    font: [...(base.attributes?.font ?? []), ['color', /^#[0-9a-f]{3,8}$/i], ['size', /^\d{1,2}$/]],
  },
  protocols: { ...base.protocols, src: ['https'], href: ['https', 'mailto'], srcSet: ['https'], cite: ['https'], poster: ['https'] },
};

/** True when a resolved URL is safe to hand to the OS browser. */
export function isSafeExternalUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}
