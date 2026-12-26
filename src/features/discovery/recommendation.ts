import type { FeedChannel, Repository, SearchFilters } from '@/types';
import { fullNumber, isoDateDaysAgo } from '@/lib/utils';

export const channelLabels: Array<{ id: FeedChannel; label: string }> = [
  { id: 'all', label: 'All' }, { id: 'ai', label: 'AI' }, { id: 'agent', label: 'Agent' },
  { id: 'python', label: 'Python' }, { id: 'cpp', label: 'C++' }, { id: 'web', label: 'Web' },
  { id: 'devtools', label: 'DevTools' }, { id: 'robotics', label: 'Robotics' },
  { id: 'trending', label: 'Trending' }, { id: 'updated', label: 'Recently Updated' },
];

export const baseFilters: SearchFilters = { query: '', language: '', minStars: 0, topics: [], sort: 'best-match', order: 'desc' };

/** Official `/search/repositories` queries behind each discovery channel. */
export function filtersForChannel(channel: FeedChannel, interests: string[] = []): SearchFilters {
  switch (channel) {
    case 'ai': return { ...baseFilters, query: 'artificial intelligence', topics: ['machine-learning'], minStars: 100, sort: 'updated' };
    case 'agent': return { ...baseFilters, query: 'agent', topics: ['ai-agents'], minStars: 20, sort: 'updated' };
    case 'python': return { ...baseFilters, language: 'Python', minStars: 500, sort: 'stars' };
    case 'cpp': return { ...baseFilters, language: 'C++', minStars: 300, sort: 'stars' };
    case 'web': return { ...baseFilters, topics: ['web'], minStars: 300, sort: 'stars' };
    case 'devtools': return { ...baseFilters, topics: ['developer-tools'], minStars: 100, sort: 'stars' };
    case 'robotics': return { ...baseFilters, topics: ['robotics'], minStars: 20, sort: 'updated' };
    case 'trending': return { ...baseFilters, minStars: 500, updatedAfter: isoDateDaysAgo(30), sort: 'stars' };
    case 'updated': return { ...baseFilters, minStars: 1_000, sort: 'updated' };
    case 'all': {
      // "All" mixes recently updated projects with widely adopted ones; when interests exist the
      // first one narrows the fresh stream so the feed feels personal from the first screen.
      const interest = interests[0];
      return interest
        ? { ...baseFilters, query: interest, minStars: 50, sort: 'updated' }
        : { ...baseFilters, minStars: 1_000, sort: 'updated' };
    }
  }
}

/**
 * Sources to request for one feed page. The mixed "All" channel spends two
 * searches on the first page (fresh + popular) and then alternates, because
 * anonymous GitHub search allows only ten requests per minute.
 *
 * When the reader picked interests, they narrow the stream that is being mixed
 * in — starting with the fresh one on the very first screen, so the feed is
 * personal from the first card. The popular stream of the first page stays
 * general, so widely adopted projects are still discovered.
 */
export function sourcesForPage(channel: FeedChannel, interests: string[], page: number): SearchFilters[] {
  if (channel !== 'all') return [filtersForChannel(channel, interests)];
  const fresh = filtersForChannel('updated');
  const popular = filtersForChannel('trending');
  if (page <= 1) return [narrowToInterest(fresh, interests, 0), popular];
  // Pages after the first take one stream each: popular on even pages, fresh on odd ones.
  return [narrowToInterest(page % 2 === 0 ? popular : fresh, interests, page - 2)];
}

/** Points a stream at one of the reader's interests, keeping its ordering and date window. */
function narrowToInterest(filters: SearchFilters, interests: string[], index: number): SearchFilters {
  if (!interests.length) return filters;
  return { ...filters, query: interests[index % interests.length], minStars: Math.min(filters.minStars, 50) };
}

export interface ScoredRepository {
  repository: Repository;
  score: number;
  /** Human-readable reasons, shown on the card so recommendations can be explained. */
  reasons: string[];
}

const MAX_REASON_CHARS = 48;

/**
 * Local, explainable ranking. Every point a repository gains corresponds to a
 * sentence the reader can see — there is no hidden model.
 */
export function scoreRepository(repository: Repository, interests: string[], viewedNames: Set<string> = new Set(), bookmarked: Repository[] = []): ScoredRepository {
  let score = 0;
  const reasons: string[] = [];
  const haystack = `${repository.name} ${repository.fullName} ${repository.description} ${repository.topics.join(' ')} ${repository.language ?? ''}`.toLowerCase();
  const matched = interests.filter((interest) => interest.trim().length > 1 && haystack.includes(interest.trim().toLowerCase()));
  if (matched.length) {
    score += Math.min(36, matched.length * 18);
    reasons.push(`Matches your interest: ${matched[0]}`);
  }
  const sharedLanguage = repository.language && bookmarked.some((saved) => saved.language === repository.language);
  const sharedTopic = repository.topics.find((topic) => bookmarked.some((saved) => saved.topics.includes(topic)));
  if (sharedLanguage || sharedTopic) {
    score += sharedTopic && sharedLanguage ? 16 : sharedTopic ? 12 : 6;
    reasons.push(sharedTopic ? `Related to favorites tagged #${sharedTopic}` : `Written in ${repository.language}, like your favorites`);
  }
  const ageDays = Math.max(0, (Date.now() - new Date(repository.pushedAt).getTime()) / 86_400_000);
  if (Number.isFinite(ageDays)) {
    score += Math.max(0, 18 - Math.log2(ageDays + 1) * 3);
    if (ageDays < 30) reasons.push('Pushed within the last month');
  }
  score += Math.min(20, Math.log10(repository.stars + 1) * 4);
  if (repository.stars >= 10_000) reasons.push(`${fullNumber(repository.stars)} stars`);
  if (repository.description.trim()) score += 8;
  score += Math.min(5, repository.topics.length);
  if (viewedNames.has(repository.fullName.toLowerCase())) {
    score -= 22;
    reasons.push('Lowered because you already viewed it');
  }
  return { repository, score, reasons: dedupeReasons(reasons).map((reason) => reason.length > MAX_REASON_CHARS ? `${reason.slice(0, MAX_REASON_CHARS - 1)}…` : reason).slice(0, 3) };
}

function dedupeReasons(reasons: string[]): string[] {
  return reasons.filter((reason, index) => reasons.indexOf(reason) === index);
}

/**
 * Orders a batch by score while limiting how often one owner can dominate,
 * then drops duplicate repositories. Already-sorted batches are left untouched.
 */
export function recommendRepositories(repositories: Repository[], interests: string[], viewedNames = new Set<string>(), bookmarked: Repository[] = []): ScoredRepository[] {
  const unique = new Map<number, Repository>();
  repositories.forEach((repository) => { if (!unique.has(repository.id)) unique.set(repository.id, repository); });
  const scored = [...unique.values()].map((repository) => scoreRepository(repository, interests, viewedNames, bookmarked));
  // Stable sort keeps GitHub's own relevance order among equal scores.
  const ranked = scored.map((entry, index) => ({ entry, index })).sort((a, b) => b.entry.score - a.entry.score || a.index - b.index).map((item) => item.entry);
  const result: ScoredRepository[] = [];
  const ownerCounts = new Map<string, number>();
  const taken = new Set<Repository>();
  // Pass 1: at most two projects per owner; pass 2: everything that is left, still in score order.
  for (const limit of [2, Number.POSITIVE_INFINITY]) {
    for (const entry of ranked) {
      if (taken.has(entry.repository)) continue;
      if ((ownerCounts.get(entry.repository.owner) ?? 0) >= limit) continue;
      taken.add(entry.repository);
      ownerCounts.set(entry.repository.owner, (ownerCounts.get(entry.repository.owner) ?? 0) + 1);
      result.push(entry);
    }
  }
  return result;
}

/** Merges freshly loaded repositories into the feed without duplicates, preserving existing order. */
export function mergeRepositories(existing: Repository[], incoming: Repository[]): Repository[] {
  const seen = new Set(existing.map((repository) => repository.id));
  const additions = incoming.filter((repository) => {
    if (seen.has(repository.id)) return false;
    seen.add(repository.id);
    return true;
  });
  return [...existing, ...additions];
}
