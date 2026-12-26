import { useEffect, useState } from 'react';
import { Code2 } from 'lucide-react';
import type { Repository } from '@/types';
import { initials, languageColor, stableUnit } from '@/lib/utils';
import { Avatar } from '@/components/ui/avatar';

/** Three deterministic cover heights give the feed a varied, interlocking rhythm. */
export const COVER_HEIGHTS = [124, 156, 188] as const;

export function coverHeight(repository: Repository): number {
  return COVER_HEIGHTS[Math.min(COVER_HEIGHTS.length - 1, Math.floor(stableUnit(repository.id) * COVER_HEIGHTS.length))];
}

/** Rough card height before measurement; the masonry replaces it with the real value on first render. */
export function estimateCardHeight(repository: Repository): number {
  const lines = Math.min(3, Math.ceil(repository.description.length / 64));
  return coverHeight(repository) + 118 + lines * 20 + (repository.topics.length ? 34 : 0);
}

/**
 * GitHub renders a repository "social preview" card for every public repository.
 * It is the only project image the official API family offers without extra requests,
 * so it is used as a trusted preview and the designed placeholder shows whenever it
 * is missing or still loading.
 */
export function socialPreviewUrl(repository: Repository): string {
  return `https://opengraph.githubassets.com/githubnote/${repository.fullName}`;
}

export function RepositoryPreview({ repository }: { repository: Repository }) {
  const [preview, setPreview] = useState<'loading' | 'ready' | 'failed'>('loading');
  const color = languageColor(repository.language);
  const height = coverHeight(repository);

  // A different repository in the same card slot (recycled list keys) must restart the preview.
  useEffect(() => { setPreview('loading'); }, [repository.fullName]);

  return (
    <div
      className="repo-cover"
      style={{
        height,
        background: `linear-gradient(150deg, color-mix(in srgb, ${color} 18%, #17171b) 0%, color-mix(in srgb, ${color} 7%, #111114) 55%, #0f0f12 100%)`,
      }}
    >
      <div className="repo-cover-placeholder" aria-hidden="true">
        <div className="repo-cover-grid" />
        {/* The card actions occupy the top-right corner (two buttons and their margins); the language pill stays clear of them. */}
        <div className="relative flex items-center justify-between gap-2 pr-[84px]">
          <span className="flex min-w-0 items-center gap-2">
            <Avatar src={repository.ownerAvatarUrl} name={repository.owner} onDark className="size-7 shrink-0 rounded-lg ring-1 ring-white/15" />
            <span className="truncate text-xs font-medium text-[#c9c9d2]">{repository.owner}</span>
          </span>
          {repository.language && (
            <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-black/25 px-2 py-0.5 text-[11px] font-medium text-white/80 backdrop-blur-sm">
              <span className="size-1.5 rounded-full" style={{ background: color }} />
              {repository.language}
            </span>
          )}
        </div>
        <div className="relative flex items-end justify-between gap-2">
          <span className="truncate text-[22px] font-bold leading-none tracking-[-.04em] text-white/90">
            {repository.name}
          </span>
          <span className="repo-glyph hidden shrink-0 sm:grid" aria-hidden="true">
            {initials(repository.name) || <Code2 className="size-4" />}
          </span>
        </div>
      </div>
      {preview !== 'failed' && (
        <img
          src={socialPreviewUrl(repository)}
          alt=""
          loading="lazy"
          decoding="async"
          data-loaded={preview === 'ready'}
          className="repo-cover-preview"
          onLoad={() => setPreview('ready')}
          onError={() => setPreview('failed')}
        />
      )}
    </div>
  );
}
