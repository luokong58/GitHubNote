import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CloudOff, Search, SlidersHorizontal, TimerReset } from 'lucide-react';
import { useAppStore } from '@/stores/app-store';
import { secondsUntilReset, useNetworkStore } from '@/stores/network-store';
import { cn, formatDuration } from '@/lib/utils';
import { openExternal } from '@/lib/open-external';
import { GitHubIcon } from '../ui/GitHubIcon';
import { useCountdownTicker } from '@/lib/use-countdown-ticker';

/**
 * Connectivity and GitHub quota at a glance — the two things that stop a feed
 * from loading. Anonymous use has a small per-minute search allowance, so the
 * remaining count is always visible before it runs out.
 */
export function GitHubStatus() {
  const online = useNetworkStore((state) => state.online);
  const rateLimits = useNetworkStore((state) => state.rateLimits);
  const search = rateLimits.search;
  const core = rateLimits.core;
  const searchWait = secondsUntilReset(search);
  const coreWait = secondsUntilReset(core);
  useCountdownTicker(searchWait > 0 || coreWait > 0);

  if (!online) {
    return (
      <StatusPill tone="warning" icon={CloudOff} title="Reconnect to load new projects. Your library stays available.">
        Offline · local library available
      </StatusPill>
    );
  }
  if (searchWait > 0 || coreWait > 0) {
    return (
      <StatusPill
        tone="warning"
        icon={TimerReset}
        testId="rate-limit-status"
        title="GitHub enforces a request quota for anonymous use. It resets automatically; cached pages stay readable."
      >
        {searchWait > 0 ? 'search' : 'API'} limit reached · {formatDuration(searchWait > 0 ? searchWait : coreWait)}
      </StatusPill>
    );
  }
  const low = search ? search.remaining <= 2 : false;
  return (
    <StatusPill
      tone={low ? 'warning' : 'neutral'}
      testId="github-status"
      // Until GitHub has answered once there is no quota to show; the label must not claim a connection that has not been proven.
      title={search ? `${search.remaining} of ${search.limit} anonymous searches left this minute` : 'Anonymous GitHub access — no account needed'}
    >
      {search ? `${search.remaining} search${search.remaining === 1 ? '' : 'es'} left` : 'Anonymous access'}
    </StatusPill>
  );
}

function StatusPill({ tone, icon: Icon, title, children, testId }: {
  tone: 'warning' | 'neutral';
  icon?: typeof CloudOff;
  title: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <button
      className={cn(
        'flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition hover:bg-fill-hover',
        tone === 'warning' ? 'border-warning/25 bg-warning/10 text-warning' : 'border-line text-fg-3',
      )}
      onClick={() => useAppStore.getState().openSettings('github')}
      title={title}
      data-testid={testId}
      data-tone={tone}
    >
      {Icon ? <Icon className="size-3.5" /> : null}
      {children}
    </button>
  );
}

export function Topbar() {
  const searchQuery = useAppStore((state) => state.searchQuery);
  const startSearch = useAppStore((state) => state.startSearch);
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(searchQuery);

  useEffect(() => setValue(searchQuery), [searchQuery]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    startSearch(value);
    inputRef.current?.blur();
  };

  return (
    <header className="topbar">
      <form className="search-shell w-full min-w-0 max-w-[620px]" onSubmit={submit} role="search">
        <Search className="size-4 shrink-0 text-fg-3" />
        <input
          ref={inputRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="Search repositories, topics or technologies…"
          aria-label="Search GitHub repositories"
          autoComplete="off"
          spellCheck={false}
        />
        {value ? (
          <button type="button" className="rounded-md px-1.5 text-xs text-fg-3 hover:text-foreground" onClick={() => { setValue(''); inputRef.current?.focus(); }}>
            Clear
          </button>
        ) : (
          <kbd className="kbd">Ctrl K</kbd>
        )}
      </form>
      <button
        className="grid size-9 place-items-center rounded-lg text-fg-3 transition hover:bg-fill hover:text-foreground"
        aria-label="Advanced search"
        title="Advanced search"
        onClick={() => startSearch(value, true)}
        data-testid="advanced-search"
      >
        <SlidersHorizontal className="size-4" />
      </button>
      <div className="ml-auto flex items-center gap-2">
        <GitHubStatus />
        <button
          className="grid size-9 place-items-center rounded-lg text-fg-3 transition hover:bg-fill hover:text-foreground"
          aria-label="Open github.com in your browser"
          title="Open GitHub"
          onClick={() => void openExternal('https://github.com')}
        >
          <GitHubIcon className="size-[18px]" />
        </button>
      </div>
    </header>
  );
}
