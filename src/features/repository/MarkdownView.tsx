import { useCallback, useMemo, useState, type ComponentPropsWithoutRef } from 'react';
import ReactMarkdown, { type Components, type ExtraProps, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import { Check, Copy, ImageOff } from 'lucide-react';
import type { Element, ElementContent } from 'hast';
import { readmeSanitizeSchema, type ReadmeContext } from '@/lib/readme-links';
import { openExternal } from '@/lib/open-external';
import { safeExternalUrl } from '@/lib/utils';
import { rehypeHeadingIds, rehypeResolveReadmeLinks, readmeAnchorTarget } from './readme-plugins';
import { toast } from '@/components/ui/toast';

type AnchorProps = ComponentPropsWithoutRef<'a'> & ExtraProps;
type ImageProps = ComponentPropsWithoutRef<'img'> & ExtraProps;
type InputProps = ComponentPropsWithoutRef<'input'> & ExtraProps;
type CodeBlockProps = ComponentPropsWithoutRef<'pre'> & ExtraProps;

function textOf(nodes: ElementContent[]): string {
  return nodes.map((node) => {
    if (node.type === 'text') return node.value;
    if (node.type === 'element') return textOf(node.children);
    return '';
  }).join('');
}

/** Everything react-markdown passes for an element except the AST node that accompanies it. */
function sanitizedAttributes(props: Record<string, unknown>): Record<string, unknown> {
  const attributes = { ...props };
  delete attributes.node;
  return attributes;
}

function Anchor({ href, children, ...rest }: AnchorProps) {
  const attributes = sanitizedAttributes(rest);
  if (!href) {
    return <span className="text-fg-3" title="This link is not shown because it is not a safe web address.">{children}</span>;
  }
  const anchor = readmeAnchorTarget(href);
  if (anchor) {
    return (
      <a
        {...attributes}
        href={href}
        title="Jump to this section of the README"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      >
        {children}
      </a>
    );
  }
  const safe = safeExternalUrl(href);
  if (!safe) {
    return <span className="text-fg-3 underline decoration-dotted" title="Links that are not HTTPS are shown as text for your safety.">{children}</span>;
  }
  return (
    <a
      {...attributes}
      href={safe}
      title={`Opens in your browser: ${safe}`}
      onClick={(event) => {
        // Never navigate the application window itself to external content.
        event.preventDefault();
        openExternal(safe).catch(() => toast('The link could not be opened.', 'error'));
      }}
    >
      {children}
    </a>
  );
}

function Image({ src, alt, ...rest }: ImageProps) {
  // Only sanitizer-approved attributes arrive here; forwarding them keeps the author's
  // width, height and alignment, which stop small badges and logos from stretching.
  const attributes = sanitizedAttributes(rest) as ComponentPropsWithoutRef<'img'>;
  const [failedSource, setFailedSource] = useState<string | null>(null);
  if (typeof src !== 'string' || !src || failedSource === src) {
    return (
      <span className="my-2 inline-flex items-center gap-1.5 rounded-lg border border-line bg-fill px-2.5 py-1 text-xs text-fg-3">
        <ImageOff className="size-3.5" />{alt || 'Image unavailable'}
      </span>
    );
  }
  return (
    <img
      {...attributes}
      src={src}
      alt={alt ?? ''}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedSource(src)}
    />
  );
}

/** Task-list checkboxes are read-only status, not interactive controls. */
function TaskCheckbox({ checked }: InputProps) {
  return (
    <span className="task-checkbox" data-checked={checked ? 'true' : 'false'} role="img" aria-label={checked ? 'Completed task' : 'Open task'}>
      {checked ? <Check className="size-3" /> : null}
    </span>
  );
}

function CodeBlock({ node }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const codeNode = node?.children.find((child): child is Element => child.type === 'element' && child.tagName === 'code');
  const classNames = codeNode ? (codeNode.properties.className as string[] | undefined) ?? [] : [];
  const language = classNames.map((name) => /^language-(.+)$/.exec(name)?.[1]).find(Boolean) ?? null;
  // The Markdown tree ends every code block with a newline, which `<pre>` would show as an extra empty line.
  const text = (codeNode ? textOf(codeNode.children) : '').replace(/\n$/, '');

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast('Copying is not available right now.', 'error');
    }
  }, [text]);

  return (
    <div className="code-block group relative">
      <div className="code-block-bar">
        <span className="font-mono text-[11px] text-fg-3">{language ?? 'text'}</span>
        <button type="button" className="code-copy-button" onClick={() => void copy()} aria-label="Copy code to clipboard">
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre><code className={classNames.join(' ')}>{text}</code></pre>
    </div>
  );
}

interface MarkdownViewProps {
  markdown: string;
  /** Where this README lives, so relative links and images can be resolved. */
  context: ReadmeContext;
}

/**
 * Renders untrusted README markdown.
 *
 * Pipeline: GFM → raw HTML parsed into the tree → links resolved and headings
 * anchored → sanitized against an allow-list → React elements. No HTML string is
 * ever injected into the page, scripts/styles/iframes are stripped, and every
 * external navigation goes through the system browser after an HTTPS check.
 */
export function MarkdownView({ markdown, context }: MarkdownViewProps) {
  const rehypePlugins = useMemo<NonNullable<Options['rehypePlugins']>>(() => [
    rehypeRaw,
    // A plugin is an *attacher* that receives its settings and returns a transformer.
    // Pre-invoking `rehypeResolveReadmeLinks(context)` would pass the bare transformer
    // instead, and unified would call it with no tree at all.
    [rehypeResolveReadmeLinks, context],
    rehypeHeadingIds,
    [rehypeSanitize, readmeSanitizeSchema],
  ], [context.owner, context.repo, context.branch]);

  const components = useMemo<Components>(() => ({ a: Anchor, img: Image, pre: CodeBlock, input: TaskCheckbox }), []);

  return (
    <div className="markdown" data-testid="readme">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={rehypePlugins} components={components}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
