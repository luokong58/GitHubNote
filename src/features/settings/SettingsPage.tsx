import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BrainCircuit, Check, DatabaseBackup, Download, HardDrive, Info, Palette, RotateCcw, ShieldCheck, Sparkles, Trash2, Upload, Wifi,
} from 'lucide-react';
import { clearAllCaches, backend } from '@/services/backend';
import { githubClient } from '@/services/github';
import { userFacingError } from '@/services/errors';
import { secondsUntilReset, useNetworkStore } from '@/stores/network-store';
import { saveTextFile, pickTextFile } from '@/lib/file-transfer';
import { formatBytes, formatDuration, fullDate, fullNumber, fullTime } from '@/lib/utils';
import { useCountdownTicker } from '@/lib/use-countdown-ticker';
import { useAppStore } from '@/stores/app-store';
import { usePreferences } from './use-preferences';
import { INTEREST_TAGS, MAX_INTERESTS } from './interests';
import { AiSettings } from './AiSettings';
import type { BackupPreview } from '@/types';
import { Button } from '@/components/ui/button';
import { GitHubIcon } from '@/components/ui/GitHubIcon';
import { Modal } from '@/components/ui/modal';
import { confirm } from '@/components/ui/confirm';
import { toast } from '@/components/ui/toast';

/** Section icons accept either a Lucide icon or the project's own GitHub mark. */
type SectionIcon = ComponentType<{ className?: string }>;
type SectionId = 'appearance' | 'github' | 'ai' | 'storage' | 'backup' | 'about';

const sections: Array<{ id: SectionId; label: string; icon: SectionIcon }> = [
  { id: 'appearance', label: 'Appearance & interests', icon: Palette },
  { id: 'github', label: 'GitHub API', icon: GitHubIcon },
  { id: 'ai', label: 'AI providers', icon: BrainCircuit },
  { id: 'storage', label: 'Storage & history', icon: HardDrive },
  { id: 'backup', label: 'Backup & restore', icon: DatabaseBackup },
  { id: 'about', label: 'Privacy & about', icon: ShieldCheck },
];

function isSection(value: string | null): value is SectionId {
  return sections.some((section) => section.id === value);
}

export function SettingsPage() {
  // Another part of the app (status pill, sidebar AI card, topic chips) can request a section.
  const [section, setSection] = useState<SectionId>(() => {
    const requested = useAppStore.getState().settingsSection;
    return isSection(requested) ? requested : 'appearance';
  });

  return (
    <div className="mx-auto flex max-w-[1180px] gap-8 px-7 pb-12 pt-8">
      <aside className="w-56 shrink-0">
        <h1 className="mb-6 px-3 text-[26px] font-semibold tracking-tight">Settings</h1>
        <nav className="space-y-1" aria-label="Settings sections">
          {sections.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} className={`nav-item ${section === item.id ? 'active' : ''}`} onClick={() => setSection(item.id)} data-settings-section={item.id} aria-current={section === item.id ? 'page' : undefined}>
                <Icon className="size-4" />{item.label}
              </button>
            );
          })}
        </nav>
        <p className="mt-8 px-3 text-xs leading-relaxed text-fg-3">GitHubNote {APP_VERSION}<br />Local-first. Always yours.</p>
      </aside>
      <div className="min-h-0 flex-1">
        {section === 'appearance' && <AppearanceSettings />}
        {section === 'github' && <GitHubSettings />}
        {section === 'ai' && <AiSettings />}
        {section === 'storage' && <StorageSettings />}
        {section === 'backup' && <BackupSettings />}
        {section === 'about' && <AboutSettings />}
      </div>
    </div>
  );
}

/** Injected at build time from package.json, so the About box always matches the installed build. */
const APP_VERSION = __APP_VERSION__;

function Header({ icon: Icon, title, description }: { icon: SectionIcon; title: string; description: string }) {
  return (
    <div className="mb-2 border-b border-line py-5">
      <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Icon className="size-5 text-fg-3" />{title}</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-fg-2">{description}</p>
    </div>
  );
}

function Row({ title, description, children }: { title: ReactNode; description: ReactNode; children?: ReactNode }) {
  return (
    <div className="setting-row">
      <div className="min-w-0">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}

function AppearanceSettings() {
  const { preferences, patch } = usePreferences();
  if (!preferences) return null;
  const toggleInterest = (id: string) => {
    const current = preferences.interests;
    void patch({ interests: current.includes(id) ? current.filter((item) => item !== id) : current.length >= MAX_INTERESTS ? current : [...current, id] });
  };
  return (
    <>
      <Header icon={Palette} title="Appearance & interests" description="How GitHubNote looks, and what it emphasizes in your feed." />
      <Row title="Color theme" description="Dark is the default GitHubNote experience.">
        <Segmented options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]} value={preferences.theme} onChange={(theme) => void patch({ theme })} />
      </Row>
      <Row title="Motion" description="Animations follow your operating system's reduced-motion setting."><Info className="size-5 text-fg-3" /></Row>
      <div className="setting-row items-start">
        <div className="min-w-0">
          <h3>Your interests</h3>
          <p>Pick up to {MAX_INTERESTS}. GitHubNote uses these interests as GitHub search terms and ranks results locally.</p>
          <div className="mt-3 flex flex-wrap gap-2" data-testid="interest-picker">
            {INTEREST_TAGS.map((tag) => {
              const Icon = tag.icon;
              const active = preferences.interests.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  aria-pressed={active}
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${active ? 'border-accent/40 bg-accent-soft text-accent' : 'border-line text-fg-2 hover:bg-fill hover:text-foreground'}`}
                  onClick={() => toggleInterest(tag.id)}
                >
                  <Icon className="size-3.5" />{tag.label}{active && <Check className="size-3.5" />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}

function Segmented<T extends string>({ options, value, onChange }: { options: Array<{ value: T; label: string }>; value: T; onChange: (value: T) => void }) {
  return (
    <div className="flex rounded-xl border border-line bg-fill p-1" role="group">
      {options.map((option) => (
        <button key={option.value} role="radio" aria-checked={value === option.value} className={`channel-tab ${value === option.value ? 'active' : ''}`} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

function GitHubSettings() {
  const online = useNetworkStore((state) => state.online);
  const rateLimits = useNetworkStore((state) => state.rateLimits);
  const setRateLimit = useNetworkStore((state) => state.setRateLimit);
  const [state, setState] = useState<{ loading: boolean; error: string | null; checkedAt: number | null }>({ loading: false, error: null, checkedAt: null });
  useCountdownTicker(online);

  const refresh = async () => {
    setState((current) => ({ ...current, loading: true }));
    try {
      const infos = await githubClient.rateLimits();
      infos.forEach(setRateLimit);
      setState({ loading: false, error: null, checkedAt: Date.now() });
    } catch (error) {
      setState({ loading: false, error: userFacingError(error), checkedAt: null });
    }
  };

  // `/rate_limit` never counts against a quota, so it is safe to check on open.
  useEffect(() => { void refresh(); }, []);

  const resources = (['core', 'search'] as const).map((resource) => ({ resource, info: rateLimits[resource] }));
  const now = Math.floor(Date.now() / 1000);

  return (
    <>
      <Header icon={GitHubIcon} title="GitHub API" description="GitHubNote talks to the official GitHub REST API directly. No account is required to browse public repositories." />
      <Row title="Connection" description={online ? 'This device is online.' : 'This device is offline. Cached pages and your local library remain available.'}>
        <span className={`flex items-center gap-2 text-[13px] font-medium ${online ? 'text-success' : 'text-warning'}`}><Wifi className="size-4" />{online ? 'Online' : 'Offline'}</span>
      </Row>
      <div className="setting-row items-start">
        <div className="min-w-0 flex-1">
          <h3>Anonymous request quota</h3>
          <p>GitHub allows 60 core requests per hour and 10 searches per minute without an account. GitHubNote caches aggressively and shows countdowns instead of retrying.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2" data-testid="quota-grid">
            {resources.map(({ resource, info }) => {
              const wait = secondsUntilReset(info);
              return (
                <div key={resource} className="rounded-xl border border-line bg-fill p-3" data-quota={resource}>
                  <div className="flex items-center justify-between text-xs"><span className="font-medium capitalize text-foreground">{resource === 'search' ? 'Search' : 'Core'}</span><span className="text-fg-3">{info ? `${info.limit} / ${resource === 'search' ? 'minute' : 'hour'}` : 'not reported yet'}</span></div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="text-xl font-semibold tabular text-foreground">{info ? info.remaining : '–'}</span>
                    <span className="text-xs text-fg-3">remaining</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3">
                    <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${info ? Math.round((info.remaining / Math.max(1, info.limit)) * 100) : 0}%` }} />
                  </div>
                  <div className="mt-2 text-xs text-fg-3">{info ? (wait > 0 ? `Resets in ${formatDuration(info.reset - now)}` : `Window resets at ${fullTime(info.reset * 1000)}`) : 'Opens after the first request.'}</div>
                </div>
              );
            })}
          </div>
          {state.error && <p className="mt-2 text-xs text-danger" role="alert">{state.error}</p>}
        </div>
        <Button variant="outline" size="sm" loading={state.loading} onClick={() => void refresh()} className="ml-4 mt-6">Refresh quota</Button>
      </div>
      <Row title="GitHub sign-in" description={<>
        Not available in this version. Browsing never requires an account. Signing in would raise the quota, but it needs a GitHub App registered for this product (an OAuth device flow); GitHubNote will never ask for a password or bundle a client secret, and it does not prompt for personal access tokens.
      </>}>
        <span className="rounded-full bg-fill px-2.5 py-1 text-xs text-fg-3">Anonymous</span>
      </Row>
    </>
  );
}

function StorageSettings() {
  const { preferences, patch } = usePreferences();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const stats = useQuery({
    queryKey: ['cache-stats'],
    queryFn: async () => {
      const [persistent, client] = await Promise.all([backend.cacheStats(), githubClient.cache.sizeBytes()]);
      return { entries: persistent.entries, bytes: Math.max(persistent.bytes, client) };
    },
  });
  const clear = useMutation({
    mutationFn: clearAllCaches,
    onSuccess: (count) => {
      setConfirming(false);
      for (const key of ['feed', 'repository', 'readme', 'overview']) queryClient.removeQueries({ queryKey: [key] });
      void queryClient.invalidateQueries({ queryKey: ['cache-stats'] });
      toast(`Cleared ${count} cached GitHub responses. Favorites and notes were not touched.`, 'success');
    },
    onError: (error) => toast(userFacingError(error), 'error'),
  });
  if (!preferences) return null;

  return (
    <>
      <Header icon={HardDrive} title="Storage & history" description="Control disposable data without ever risking your personal library." />
      <Row
        title="GitHub response cache"
        description={stats.data ? `${formatBytes(stats.data.bytes)} · ${fullNumber(stats.data.entries)} stored responses (pages, details, READMEs). Served first so pages open instantly and stay readable offline.` : 'Measuring cached data…'}
      >
        <Button variant="outline" onClick={() => setConfirming(true)} data-testid="clear-cache"><Trash2 className="size-4" />Clear cache</Button>
      </Row>
      <Row title="Cache size limit" description="Older cached responses are discarded automatically once the limit is reached.">
        <select className="input w-36" value={preferences.cacheLimitMb} onChange={(event) => void patch({ cacheLimitMb: Number(event.target.value) })} aria-label="Cache size limit">
          {[100, 250, 500, 1024, 2048, 5120].map((megabytes) => <option key={megabytes} value={megabytes}>{megabytes >= 1024 ? `${megabytes / 1024} GB` : `${megabytes} MB`}</option>)}
        </select>
      </Row>
      <Row title="Browsing history limit" description="Older entries are removed automatically. History never leaves this device.">
        <select className="input w-36" value={preferences.historyLimit} onChange={async (event) => {
          const historyLimit = Number(event.target.value);
          if (historyLimit < preferences.historyLimit && !await confirm({
            title: 'Reduce browsing history?', description: `Only the latest ${historyLimit} visits will be kept. Older entries will be removed now.`, confirmLabel: 'Reduce limit',
          })) return;
          if (await patch({ historyLimit })) await queryClient.invalidateQueries({ queryKey: ['history'] });
        }} aria-label="Browsing history limit">
          {[100, 500, 1000, 5000].map((entries) => <option key={entries} value={entries}>{fullNumber(entries)} entries</option>)}
        </select>
      </Row>
      <Row title="Personal data" description="Favorites, notes, collections and preferences are stored separately from the cache and always survive cache clearing."><ShieldCheck className="size-5 text-success" /></Row>
      <Modal open={confirming} onOpenChange={setConfirming} title="Clear the GitHub cache?" description="Stored pages, details and READMEs will be removed and fetched again when needed. Favorites, notes, collections, history and preferences are not affected.">
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
          <Button variant="danger" loading={clear.isPending} onClick={() => clear.mutate()}><Trash2 className="size-4" />Clear cache</Button>
        </div>
      </Modal>
    </>
  );
}

function BackupSettings() {
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [pendingJson, setPendingJson] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();

  const exportData = async () => {
    setBusy(true);
    try {
      const json = await backend.exportBackup();
      const date = new Date().toISOString().slice(0, 10);
      if (!await saveTextFile(json, `githubnote-backup-${date}.json`)) return;
      toast('Backup exported. API keys are never included.', 'success');
    } catch (error) {
      toast(userFacingError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const importData = async () => {
    setBusy(true);
    try {
      const file = await pickTextFile();
      if (!file) return;
      const result = await backend.previewBackup(file.contents);
      setPreview(result);
      setPendingJson(file.contents);
    } catch (error) {
      setPreview(null);
      toast(`This file is not a valid GitHubNote backup: ${userFacingError(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    setBusy(true);
    try {
      await backend.restoreBackup(pendingJson);
      setConfirming(false);
      setPreview(null);
      setPendingJson('');
      await queryClient.invalidateQueries();
      toast('Backup restored', 'success');
    } catch (error) {
      toast(userFacingError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Header icon={DatabaseBackup} title="Backup & restore" description="Portable JSON backups of your library. API keys live in Windows Credential Manager and are never part of a backup." />
      <div className="grid gap-4 py-6 sm:grid-cols-2">
        <button className="rounded-2xl border border-line bg-fill p-5 text-left transition hover:border-line-strong disabled:opacity-50" onClick={() => void exportData()} disabled={busy} data-testid="export-backup">
          <Download className="mb-5 size-5 text-accent" />
          <h3 className="text-sm font-semibold">Export backup</h3>
          <p className="mt-2 text-xs leading-relaxed text-fg-2">Save favorites, notes, learning status, collections with their order, history and preferences.</p>
        </button>
        <button className="rounded-2xl border border-line bg-fill p-5 text-left transition hover:border-line-strong disabled:opacity-50" onClick={() => void importData()} disabled={busy} data-testid="import-backup">
          <Upload className="mb-5 size-5 text-accent" />
          <h3 className="text-sm font-semibold">Restore backup</h3>
          <p className="mt-2 text-xs leading-relaxed text-fg-2">Choose a backup file. It is validated and previewed before anything is replaced.</p>
        </button>
      </div>
      {preview && (
        <div className="mb-6 rounded-xl border border-accent/25 bg-accent-soft p-4" data-testid="backup-preview">
          <div className="text-[13px] font-medium text-foreground">Backup validated — ready to restore</div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-fg-2 sm:grid-cols-3">
            <dt>Exported</dt><dd className="text-foreground">{fullDate(preview.exportedAt)}</dd>
            <dt>Favorites</dt><dd className="text-foreground">{preview.bookmarks}</dd>
            <dt>Collections</dt><dd className="text-foreground">{preview.collections}</dd>
            <dt>History entries</dt><dd className="text-foreground">{preview.history}</dd>
            <dt>Preferences</dt><dd className="text-foreground">{preview.preferences ? 'Included' : 'Not included'}</dd>
            <dt>Format</dt><dd className="text-foreground">Version {preview.version}</dd>
          </dl>
          <Button className="mt-4" variant="primary" size="sm" onClick={() => setConfirming(true)}><RotateCcw className="size-3.5" />Review and restore…</Button>
        </div>
      )}
      <Modal
        open={confirming}
        onOpenChange={setConfirming}
        title="Replace your library with this backup?"
        description="Your current favorites, notes, collections, history and preferences will be replaced in one transaction. AI provider settings and API keys are not changed. Export a backup first if you are unsure."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
          <Button variant="danger" loading={busy} onClick={() => void restore()}><RotateCcw className="size-4" />Restore backup</Button>
        </div>
      </Modal>
    </>
  );
}

function AboutSettings() {
  return (
    <>
      <Header icon={ShieldCheck} title="Privacy & about" description="Your library belongs to you, not to a remote service." />
      <Row title="What stays on this device" description="Favorites, notes, collections, browsing and search history, preferences and cached public repository data are stored locally. There is no account, no cloud sync and no telemetry.">
        <ShieldCheck className="size-8 shrink-0 text-success" />
      </Row>
      <Row title="What leaves this device" description="GitHub receives searches, selected interests used as keywords and public project requests. Remote image hosts receive image requests. After you confirm, the selected AI provider receives public project metadata and up to 60,000 README characters." />
      <Row title="What GitHubNote never does" description="It never executes commands from a README or from an AI model, never clones or runs third-party repositories, and never stores API keys in its database, files or logs." />
      <Row title={<><Sparkles className="mr-1.5 inline size-4 text-accent" />GitHubNote</>} description={`Version ${APP_VERSION} · Discover · Explore · Collect · Build`} />
      <Row title="Built with" description="Windows x64 · Tauri 2 · React · Rust · SQLite" />
    </>
  );
}
