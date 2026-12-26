import { memo, type KeyboardEvent } from 'react';
import { Bookmark, GitFork, Star } from 'lucide-react';
import type { Repository } from '@/types';
import { compactNumber, fullDate, fullNumber, languageColor, relativeTime } from '@/lib/utils';
import { useAppStore } from '@/stores/app-store';
import { RepositoryPreview } from './RepositoryPreview';
import { AddToCollectionMenu } from '@/features/library/AddToCollectionMenu';
import { useBookmarkMutation } from '@/features/library/use-bookmark-mutation';

interface RepositoryCardProps {
  repository: Repository;
  bookmarked?: boolean;
  /** Recommendation explanations shown on the cover ("Matches rust · Actively maintained"). */
  reasons?: string[];
}

/**
 * One feed card: trusted preview, name, owner, description, topics, language,
 * stars, forks, last update, plus save and organize actions.
 */
export const RepositoryCard = memo(function RepositoryCard({ repository, bookmarked = false, reasons }: RepositoryCardProps) {
  const openRepository = useAppStore((state) => state.openRepository);
  const favorite = useBookmarkMutation(repository);
  const description = repository.description.trim();

  const open = () => openRepository(repository);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  };

  return (
    <article
      className="repo-card"
      role="button"
      tabIndex={0}
      aria-label={`Open ${repository.fullName}`}
      data-repository={repository.fullName}
      data-bookmarked={bookmarked}
      onClick={open}
      onKeyDown={onKeyDown}
    >
      <RepositoryPreview repository={repository} />
      <div className="repo-card-actions" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
        <AddToCollectionMenu repository={repository} compact />
        <button
          type="button"
          className="card-icon-button"
          data-saved={bookmarked}
          aria-pressed={bookmarked}
          aria-label={bookmarked ? `Remove ${repository.fullName} from favorites` : `Save ${repository.fullName} to favorites`}
          title={bookmarked ? 'Remove from favorites' : 'Save to favorites'}
          disabled={favorite.isPending}
          onClick={() => favorite.mutate()}
        >
          <Bookmark className="size-4" fill={bookmarked ? 'currentColor' : 'none'} />
        </button>
      </div>
      <div className="p-4">
        {reasons && reasons.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-1" data-testid="recommendation-reasons">
            {reasons.slice(0, 2).map((reason) => (
              <span key={reason} className="badge badge-accent">{reason}</span>
            ))}
          </div>
        )}
        <h3 className="truncate text-[15px] font-semibold tracking-[-.01em] text-foreground" title={repository.name}>
          {repository.name}
        </h3>
        <p className="mt-0.5 truncate text-xs text-fg-3">{repository.owner}</p>
        {description ? (
          <p className="mt-2.5 line-clamp-3 text-[13px] leading-[1.55] text-fg-2" lang={/[\u3040-\u30ff\u3400-\u9fff\uff70-\uffef]/.test(description) ? 'zh' : undefined}>
            {description}
          </p>
        ) : (
          <p className="mt-2.5 text-[13px] italic leading-[1.55] text-fg-4">No description provided.</p>
        )}
        {repository.topics.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {repository.topics.slice(0, 4).map((topic) => (
              <span key={topic} className="badge" title={`#${topic}`}>#{topic}</span>
            ))}
            {repository.topics.length > 4 && <span className="badge">+{repository.topics.length - 4}</span>}
          </div>
        )}
        <div className="mt-3.5 flex items-center gap-3 border-t border-line pt-3 text-xs text-fg-3">
          {repository.language && (
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="size-2 shrink-0 rounded-full" style={{ background: languageColor(repository.language) }} />
              <span className="truncate">{repository.language}</span>
            </span>
          )}
          <span className="flex shrink-0 items-center gap-1" title={`${fullNumber(repository.stars)} stars`}>
            <Star className="size-3" />{compactNumber(repository.stars)}
          </span>
          <span className="flex shrink-0 items-center gap-1" title={`${fullNumber(repository.forks)} forks`}>
            <GitFork className="size-3" />{compactNumber(repository.forks)}
          </span>
          <span className="ml-auto shrink-0 truncate" title={`Updated ${fullDate(repository.updatedAt)}`}>
            {relativeTime(repository.updatedAt)}
          </span>
        </div>
      </div>
    </article>
  );
}, (previous, next) => previous.repository === next.repository && previous.bookmarked === next.bookmarked && previous.reasons === next.reasons);
