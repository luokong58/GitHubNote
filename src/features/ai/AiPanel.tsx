import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BrainCircuit, Check, KeyRound, ShieldCheck, Sparkles } from 'lucide-react';
import { backend } from '@/services/backend';
import { githubClient } from '@/services/github';
import { retryGitHubQuery, userFacingError } from '@/services/errors';
import type { AiAnalysis, Repository } from '@/types';
import { fullDate, fullNumber } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * AI project analysis. Nothing runs until the reader picks a provider, reviews
 * exactly what will be sent, ticks the confirmation and presses the button.
 */
export function AiPanel({ repository }: { repository: Repository }) {
  const [providerId, setProviderId] = useState('');
  const [consent, setConsent] = useState<string | null>(null);
  const [result, setResult] = useState<AiAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);

  const readme = useQuery({
    queryKey: ['readme', repository.fullName],
    queryFn: ({ signal }) => githubClient.readme(repository.fullName, signal),
    staleTime: 60 * 60_000,
    retry: retryGitHubQuery,
  });
  const providers = useQuery({ queryKey: ['ai-providers'], queryFn: () => backend.listAiProviders() });
  const available = (providers.data ?? []).filter((provider) => provider.kind === 'mock' || (provider.keyConfigured && provider.enabled));
  const selected = available.find((provider) => provider.id === providerId) ?? available[0];
  const excerpt = useMemo(() => readme.data ? Array.from(readme.data).slice(0, 60_000) : [], [readme.data]);
  const scope = JSON.stringify([repository.id, selected?.id, selected?.baseUrl, selected?.model, readme.dataUpdatedAt]);
  const confirmed = consent === scope;

  const analysis = useMutation({
    mutationFn: () => backend.analyzeRepository(repository, excerpt.length ? excerpt.join('') : null, selected?.id ?? 'mock'),
    onMutate: () => { setResult(null); setError(null); setConsent(null); },
    onSuccess: (data) => { setResult(data); setError(null); },
    onError: (cause) => setError(userFacingError(cause)),
  });

  return (
    <div className="mx-auto max-w-4xl" data-testid="ai-panel">
      <div className="mb-6 flex items-start gap-4">
        <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
          <BrainCircuit className="size-5" />
        </div>
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Understand this project with AI</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-fg-3">A structured read of its purpose, features, stack, installation, learning curve and limitations.</p>
        </div>
      </div>

      <section className="section-card p-5">
        <label className="field max-w-md">
          <span className="field-label">AI provider</span>
          <Select value={selected?.id ?? ''} onChange={(event) => { setProviderId(event.target.value); setConsent(null); setResult(null); setError(null); }} disabled={providers.isLoading || analysis.isPending}>
            {available.map((provider) => (
              <option key={provider.id} value={provider.id}>{provider.name} · {provider.model}</option>
            ))}
          </Select>
          <span className="field-hint">Real providers need a key saved in Settings → AI Providers. The Mock Provider always works offline.</span>
        </label>

        <div className="mt-5 rounded-xl border border-line bg-fill p-4">
          <div className="flex items-center gap-2 text-[13px] font-medium"><ShieldCheck className="size-4 text-success" />Review before sending</div>
          <p className="mt-2 text-[13px] leading-relaxed text-fg-2">
            {selected?.kind === 'mock'
              ? 'The Mock Provider runs entirely on this device. Nothing is sent over the network.'
              : <>This sends the repository name, owner, description, language, topics, license, dates, stars, forks and {excerpt.length ? `${fullNumber(excerpt.length)} README characters` : 'no README'} to <strong className="break-all font-semibold text-foreground">{selected?.name} · {selected?.baseUrl}</strong>. Your notes, favorites and history stay private. Provider charges may apply.</>}
          </p>
          <label className="mt-3 flex cursor-pointer items-center gap-2.5 text-[13px] text-foreground">
            <input type="checkbox" checked={confirmed} disabled={!selected || analysis.isPending || readme.isLoading} onChange={(event) => setConsent(event.target.checked ? scope : null)} className="size-4 accent-[var(--accent)]" />
            I reviewed this and want to run the analysis
          </label>
        </div>

        <div className="mt-5 flex justify-end">
          <Button variant="primary" onClick={() => analysis.mutate()} loading={analysis.isPending} disabled={!confirmed || !selected} data-testid="run-analysis">
            <Sparkles className="size-4" />Generate analysis
          </Button>
        </div>
      </section>

      {error && (
        <div className="feed-banner mt-5" data-tone="danger" role="alert">
          <KeyRound className="mt-0.5 size-4 shrink-0" />
          <div>
            <div className="font-medium">The analysis could not be generated</div>
            <div>{error}</div>
          </div>
        </div>
      )}

      {analysis.isPending && (
        <div className="mt-6 space-y-4" aria-label="Generating analysis">
          <Skeleton className="h-32 w-full rounded-2xl" />
          <div className="grid gap-4 md:grid-cols-2"><Skeleton className="h-44 rounded-2xl" /><Skeleton className="h-44 rounded-2xl" /></div>
        </div>
      )}

      {result && (
        <div className="mt-6 space-y-4" data-testid="analysis-result">
          <section className="rounded-2xl border border-accent/20 bg-accent-soft p-6">
            <div className="eyebrow text-accent">Executive summary</div>
            <p className="mt-3 text-[15px] leading-7 text-foreground">{result.summary}</p>
          </section>
          <div className="grid gap-4 md:grid-cols-2">
            <AnalysisCard title="Project purpose" text={result.purpose} />
            <AnalysisCard title="Learning difficulty" text={result.difficulty} />
            <AnalysisList title="Core features" items={result.coreFeatures} />
            <AnalysisList title="Technology stack" items={result.techStack} />
            <AnalysisList title="Installation overview" items={result.installation} />
            <AnalysisCard title="Who is it for?" text={result.audience} />
          </div>
          <AnalysisList title="Risks & limitations" items={result.risks} />
          <div className="flex flex-wrap justify-between gap-2 text-xs text-fg-3">
            <span>{result.provider} · {result.model}{result.cached ? ' · restored from your local cache' : ''}</span>
            <span>{fullDate(result.generatedAt)}</span>
          </div>
          <p className="text-xs leading-relaxed text-fg-3">AI output can be wrong or incomplete. Verify important claims against the README and source. GitHubNote never executes commands suggested by a model.</p>
        </div>
      )}
    </div>
  );
}

function AnalysisCard({ title, text }: { title: string; text: string }) {
  return (
    <section className="section-card p-5">
      <h3 className="mb-2 text-[13px] font-semibold">{title}</h3>
      <p className="text-[13px] leading-6 text-fg-2">{text || 'Not reported.'}</p>
    </section>
  );
}

function AnalysisList({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="section-card p-5">
      <h3 className="mb-3 text-[13px] font-semibold">{title}</h3>
      {items.length === 0 ? <p className="text-[13px] text-fg-3">Not reported.</p> : (
        <ul className="space-y-2">
          {items.map((item, index) => (
            <li key={index} className="flex gap-2 text-[13px] leading-6 text-fg-2"><Check className="mt-1 size-3.5 shrink-0 text-accent" />{item}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
