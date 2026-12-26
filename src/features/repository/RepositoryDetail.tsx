import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import {
  ArrowUpRight, BookOpen, BrainCircuit, Check, CircleDot, Clock3, Eye, FileText, GitBranch,
  GitFork, Globe, Star, Users, X,
} from 'lucide-react';
import { backend } from '@/services/backend';
import { githubClient } from '@/services/github';
import { RateLimitError, retryGitHubQuery, userFacingError } from '@/services/errors';
import { useAppStore } from '@/stores/app-store';
import { compactNumber, fullDate, fullNumber, languageColor, relativeTime, safeExternalUrl } from '@/lib/utils';
import { openExternal } from '@/lib/open-external';
import type { LearningStatus, Repository, RepositoryLanguages } from '@/types';
import { AiPanel } from '@/features/ai/AiPanel';
import { AddToCollectionMenu } from '@/features/library/AddToCollectionMenu';
import { useBookmarkMutation } from '@/features/library/use-bookmark-mutation';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { StatePanel } from '@/components/ui/state-panel';
import { Select } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { Avatar } from '@/components/ui/avatar';

const loadMarkdown = () => import('./MarkdownView').then(({ MarkdownView }) => ({ default: MarkdownView }));
const MarkdownView = lazy(loadMarkdown);

type Tab = 'readme' | 'overview' | 'notes' | 'ai';

const tabs: Array<{ id: Tab; label: string; icon: typeof BookOpen }> = [
  { id: 'readme', label: 'README', icon: BookOpen },
  { id: 'overview', label: 'Overview', icon: FileText },
  { id: 'notes', label: 'Notes', icon: FileText },
  { id: 'ai', label: 'AI insights', icon: BrainCircuit },
];

/**
 * Repository details in a side panel. The feed stays mounted underneath, so
 * closing the panel returns the reader to exactly where they were.
 */
export function RepositoryDetail({ repository: initial }: { repository: Repository }) {
  const closeRepository = useAppStore((state) => state.closeRepository);
  const [tab, setTab] = useState<Tab>('readme');
  const panelRef = useRef<HTMLElement>(null);
  // Start parsing support in parallel with the README request.
  useEffect(() => { void loadMarkdown().catch(() => undefined); }, []);

  // Search responses normally alias watchers_count to stars. Older saved cards also
  // have that shape. Only a repository response can disambiguate equal counts.
  const needsSubscribers = initial.watchers === initial.stars;
  const repositoryQuery = useQuery({
    queryKey: ['repository', initial.fullName],
    queryFn: ({ signal }) => githubClient.repository(initial.fullName, signal),
    initialData: initial,
    initialDataUpdatedAt: needsSubscribers ? 0 : undefined,
    retry: retryGitHubQuery,
    staleTime: 10 * 60_000,
  });
  const repository = repositoryQuery.data;
  const watchersKnown = !needsSubscribers || repositoryQuery.dataUpdatedAt > 0;
  const bookmarks = useQuery({ queryKey: ['bookmarks'], queryFn: () => backend.listBookmarks() });
  const bookmark = bookmarks.data?.find((item) => item.repository.id === initial.id);
  const favorite = useBookmarkMutation(repository);

  const queryClient = useQueryClient();
  const startSearch = useAppStore((state) => state.startSearch);
  useEffect(() => {
    // Opening a repository records it once in browsing history. History is a convenience,
    // so a failed write is logged and must never keep the panel from opening.
    backend.recordHistory(initial)
      .then(() => queryClient.invalidateQueries({ queryKey: ['history'] }))
      .catch((error: unknown) => console.warn('Browsing history could not be updated.', error));
  }, [initial, queryClient]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) closeRepository();
    };
    window.addEventListener('keydown', onKeyDown);
    panelRef.current?.focus({ preventScroll: true });
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeRepository]);

  return (
    <>
      <motion.div
        className="repo-panel-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={closeRepository}
        aria-hidden="true"
      />
      <motion.aside
        ref={panelRef}
        className="repo-panel"
        role="dialog"
        aria-modal="true"
        aria-label={`${repository.fullName} details`}
        data-testid="repository-panel"
        tabIndex={-1}
        initial={{ x: 56, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: 56, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 460, damping: 42 }}
      >
        <header className="repo-panel-header">
          <Button variant="ghost" size="icon" onClick={closeRepository} aria-label="Close details" title="Close (Esc)">
            <X className="size-[18px]" />
          </Button>
          <nav className="ml-1 flex min-w-0 items-center gap-1.5 text-[13px]" aria-label="Breadcrumb">
            <button className="truncate text-fg-3 transition hover:text-foreground" onClick={() => void openExternal(`https://github.com/${repository.owner}`)} title="View the owner on GitHub">
              {repository.owner}
            </button>
            <span className="text-fg-4">/</span>
            <span className="truncate font-medium text-foreground">{repository.name}</span>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant={bookmark ? 'secondary' : 'primary'}
              onClick={() => favorite.mutate()}
              loading={favorite.isPending}
              aria-pressed={Boolean(bookmark)}
              data-testid="panel-save"
            >
              <Star className="size-4" fill={bookmark ? 'currentColor' : 'none'} />
              {bookmark ? 'Saved' : 'Save'}
            </Button>
            <AddToCollectionMenu repository={repository} />
            <Button variant="ghost" onClick={() => void openExternal(repository.htmlUrl)}>
              Open on GitHub<ArrowUpRight className="size-3.5" />
            </Button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto" data-testid="repository-panel-scroll">
          <div className="mx-auto max-w-[880px] px-8 pb-20 pt-9">
            <section className="mb-8">
              <div className="flex items-start gap-5">
                <Avatar src={repository.ownerAvatarUrl} name={repository.owner} className="size-16 shrink-0 rounded-[18px] border border-line-strong" />
                <div className="min-w-0 flex-1">
                  <h1 className="break-words text-[32px] font-semibold leading-[1.1] tracking-[-.035em]">{repository.name}</h1>
                  <p className="mt-1.5 text-sm text-fg-3">
                    Updated {relativeTime(repository.updatedAt)}
                    {repository.license ? ` · ${repository.license}` : ''}
                  </p>
                </div>
              </div>
              {repository.description && (
                <p className="mt-5 max-w-3xl text-[16px] leading-[1.6] text-fg-2">{repository.description}</p>
              )}
              {repository.homepage && safeExternalUrl(repository.homepage) && (
                <button
                  className="mt-3 inline-flex items-center gap-1.5 text-[13px] text-accent hover:underline"
                  onClick={() => void openExternal(repository.homepage as string)}
                >
                  <Globe className="size-3.5" />{repository.homepage.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                </button>
              )}
              <div className="mt-6 flex flex-wrap gap-2">
                <Stat icon={Star} value={compactNumber(repository.stars)} label="stars" detail={fullNumber(repository.stars)} />
                <Stat icon={GitFork} value={compactNumber(repository.forks)} label="forks" detail={fullNumber(repository.forks)} />
                <Stat icon={Eye} value={watchersKnown ? compactNumber(repository.watchers) : '—'} label="watchers" detail={watchersKnown ? fullNumber(repository.watchers) : 'Unavailable'} />
                <Stat icon={CircleDot} value={compactNumber(repository.openIssues)} label="issues" detail={fullNumber(repository.openIssues)} />
                {repository.language && (
                  <span className="stat-chip" title="Primary language">
                    <span className="size-2.5 rounded-full" style={{ background: languageColor(repository.language) }} />
                    {repository.language}
                  </span>
                )}
              </div>
              {repository.topics.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {repository.topics.map((topic) => (
                    <button
                      key={topic}
                      className="badge badge-accent hover:bg-accent-soft hover:text-accent"
                      title={`Search #${topic} on GitHub`}
                      onClick={() => startSearch(`topic:${topic}`)}
                    >
                      #{topic}
                    </button>
                  ))}
                </div>
              )}
            </section>

            <div className="sticky top-0 z-10 -mx-2 mb-6 flex items-center gap-1 overflow-x-auto border-b border-line bg-surface/90 px-2 backdrop-blur-xl" role="tablist">
              {tabs.map(({ id, label, icon: Icon }) => (
                <button key={id} role="tab" aria-selected={tab === id} data-active={tab === id} onClick={() => setTab(id)} className="tab-underline">
                  <Icon className="size-4" />{label}
                  {id === 'ai' && <span className="rounded-full bg-accent-soft px-1.5 text-[10px] font-semibold text-accent">AI</span>}
                </button>
              ))}
            </div>

            {tab === 'readme' && <ReadmeTab repository={repository} />}
            {tab === 'overview' && <OverviewTab repository={repository} />}
            {tab === 'notes' && <NotesTab repository={repository} note={bookmark?.note ?? ''} status={bookmark?.status ?? 'to_learn'} saved={Boolean(bookmark)} />}
            {tab === 'ai' && <AiPanel repository={repository} />}
          </div>
        </div>
      </motion.aside>
    </>
  );
}

function Stat({ icon: Icon, value, label, detail }: { icon: typeof Star; value: string; label: string; detail: string }) {
  return (
    <span className="stat-chip" title={`${detail} ${label}`}>
      <Icon className="size-3.5 text-fg-3" /><strong>{value}</strong>{label}
    </span>
  );
}

function ReadmeTab({ repository }: { repository: Repository }) {
  const readme = useQuery({
    queryKey: ['readme', repository.fullName],
    queryFn: ({ signal }) => githubClient.readme(repository.fullName, signal),
    staleTime: 60 * 60_000,
    retry: retryGitHubQuery,
  });

  if (readme.isLoading) {
    return (
      <div data-testid="readme-loading">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="mt-4 h-4 w-full" />
        <Skeleton className="mt-3 h-4 w-5/6" />
        <Skeleton className="mt-3 h-4 w-4/6" />
        <Skeleton className="mt-8 h-40 w-full rounded-xl" />
      </div>
    );
  }
  if (readme.isError) {
    const limited = readme.error instanceof RateLimitError;
    return (
      <StatePanel
        type={limited ? 'rate-limit' : 'error'}
        title={limited ? 'GitHub needs a short break' : 'README could not be loaded'}
        description={userFacingError(readme.error)}
        actionLabel="Try again"
        onAction={() => void readme.refetch()}
      />
    );
  }
  const text = readme.data;
  if (text === null || text === undefined || text.trim() === '') {
    return (
      <StatePanel
        title="No README available"
        description="This repository does not publish a README through the GitHub API."
        actionLabel="Open repository on GitHub"
        onAction={() => void openExternal(repository.htmlUrl)}
      />
    );
  }
  return <Suspense fallback={<Skeleton className="h-40 w-full rounded-xl" />}>
    <MarkdownView markdown={text} context={{ owner: repository.owner, repo: repository.name, branch: repository.defaultBranch }} />
  </Suspense>;
}

function OverviewTab({ repository }: { repository: Repository }) {
  // Request economy: these two calls are only spent when the reader opens this tab.
  const overview = useQuery<RepositoryLanguages>({
    queryKey: ['overview', repository.fullName],
    queryFn: async ({ signal }) => {
      const [languages, contributors] = await Promise.all([
        githubClient.languages(repository.fullName, signal),
        githubClient.contributors(repository.fullName, signal),
      ]);
      return { languages, contributors };
    },
    staleTime: 60 * 60_000,
    retry: retryGitHubQuery,
  });
  const languages = Object.entries(overview.data?.languages ?? {}).sort(([, a], [, b]) => b - a);
  const total = languages.reduce((sum, [, bytes]) => sum + bytes, 0);
  const rows: Array<[string, ReactNode]> = [
    ['Created', fullDate(repository.createdAt)],
    ['Last updated', fullDate(repository.updatedAt)],
    ['Last push', fullDate(repository.pushedAt)],
    ['Default branch', <span className="mono">{repository.defaultBranch}</span>],
    ['License', repository.license ?? 'Not specified'],
    ['Open issues', fullNumber(repository.openIssues)],
    ['Repository size', `${compactNumber(repository.size)} KB`],
  ];

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_320px]" data-testid="overview-tab">
      <section className="section-card p-6">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><Clock3 className="size-4 text-fg-3" />Repository facts</h2>
        <dl className="divide-y divide-line">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-6 py-2.5 text-[13px]">
              <dt className="text-fg-3">{label}</dt>
              <dd className="text-right text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="section-card p-6">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><GitBranch className="size-4 text-fg-3" />Languages</h2>
        {overview.isLoading && <Skeleton className="h-28 w-full" />}
        {overview.isError && <p className="text-[13px] text-fg-3">{userFacingError(overview.error)}</p>}
        {overview.data && !total && <p className="text-[13px] text-fg-3">No language statistics were reported for this repository.</p>}
        {total > 0 && (
          <>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-fill" role="img" aria-label="Language distribution">
              {languages.map(([language, bytes]) => (
                <span key={language} style={{ width: `${(bytes / total) * 100}%`, background: languageColor(language) }} title={`${language} ${((bytes / total) * 100).toFixed(1)}%`} />
              ))}
            </div>
            <ul className="mt-4 space-y-2">
              {languages.slice(0, 8).map(([language, bytes]) => (
                <li key={language} className="flex items-center gap-2 text-[13px]">
                  <span className="size-2.5 rounded-full" style={{ background: languageColor(language) }} />
                  <span className="min-w-0 flex-1 truncate">{language}</span>
                  <span className="tabular text-fg-3">{((bytes / total) * 100).toFixed(1)}%</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section className="section-card p-6 lg:col-span-2">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Users className="size-4 text-fg-3" />Top contributors</h2>
          <button className="flex items-center gap-1 text-xs text-accent hover:underline" onClick={() => void openExternal(`${repository.htmlUrl}/graphs/contributors`)}>
            View all<ArrowUpRight className="size-3.5" />
          </button>
        </div>
        {overview.isLoading && <Skeleton className="h-20 w-full" />}
        {overview.data && overview.data.contributors.length === 0 && <p className="text-[13px] text-fg-3">Contributor information is not available for this repository.</p>}
        <div className="flex flex-wrap gap-5">
          {overview.data?.contributors.map((contributor) => (
            <button key={contributor.login} className="group flex w-16 flex-col items-center gap-1.5 text-center" onClick={() => void openExternal(contributor.htmlUrl)} title={`${contributor.login} · ${fullNumber(contributor.contributions)} contributions`}>
              <Avatar src={contributor.avatarUrl} name={contributor.login} className="size-12 rounded-full border border-line transition group-hover:border-line-strong" />
              <span className="w-full truncate text-xs text-fg-2">{contributor.login}</span>
              <span className="text-[11px] tabular text-fg-3">{compactNumber(contributor.contributions)}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function NotesTab({ repository, note: existingNote, status: existingStatus, saved }: { repository: Repository; note: string; status: LearningStatus; saved: boolean }) {
  const [note, setNote] = useState(existingNote);
  const [status, setStatus] = useState<LearningStatus>(existingStatus);
  const queryClient = useQueryClient();
  useEffect(() => { setNote(existingNote); setStatus(existingStatus); }, [existingNote, existingStatus]);
  const dirty = note !== existingNote || status !== existingStatus;

  const save = useMutation({
    mutationFn: async () => {
      await backend.saveNote(repository, note, status);
    },
    onSuccess: async () => {
      toast('Notes and learning status saved', 'success');
      for (const key of ['bookmarks', 'collections', 'memberships', 'collection-items']) await queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (error) => toast(userFacingError(error), 'error'),
  });

  return (
    <section className="section-card mx-auto max-w-3xl p-6" data-testid="notes-tab">
      <div className="mb-5">
        <h2 className="text-base font-semibold tracking-tight">Your private project notes</h2>
        <p className="mt-1 text-[13px] text-fg-3">
          {saved ? 'Stored only in your local library.' : 'Saving notes adds this project to your favorites.'} Nothing here is ever sent to GitHub or to an AI provider.
        </p>
      </div>
      <label className="field">
        <span className="field-label">Learning status</span>
        <Select value={status} onChange={(event) => setStatus(event.target.value as LearningStatus)}>
          <option value="to_learn">To Learn</option>
          <option value="learning">Learning</option>
          <option value="completed">Completed</option>
        </Select>
      </label>
      <label className="field mt-5">
        <span className="field-label">Notes</span>
        <textarea
          className="input mt-0 min-h-64 resize-y py-3 leading-relaxed"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && dirty) save.mutate(); }}
          placeholder="What did you learn? How might you use this project? Add links, ideas or setup reminders…"
          maxLength={50_000}
          aria-label="Notes"
        />
        <span className="field-hint tabular">{fullNumber(note.length)} / 50,000 · Ctrl+Enter to save</span>
      </label>
      <div className="mt-5 flex items-center justify-end gap-3">
        {dirty && <Button variant="ghost" onClick={() => { setNote(existingNote); setStatus(existingStatus); }}>Discard changes</Button>}
        <Button variant="primary" onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty} data-testid="save-notes">
          <Check className="size-4" />{saved ? 'Save notes' : 'Save & favorite'}
        </Button>
      </div>
    </section>
  );
}
