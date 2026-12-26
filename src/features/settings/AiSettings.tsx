import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isTauri } from '@tauri-apps/api/core';
import { BrainCircuit, Check, KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import { backend } from '@/services/backend';
import { userFacingError } from '@/services/errors';
import type { AiProviderKind } from '@/types';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { toast } from '@/components/ui/toast';

const kindNotes: Record<AiProviderKind, string> = {
  mock: 'Runs entirely on this device. No key and no network — ideal for trying the analysis flow.',
  openai: 'OpenAI Chat Completions API. Default base URL: https://api.openai.com/v1',
  gemini: 'Google Gemini generateContent API. Default base URL: https://generativelanguage.googleapis.com/v1beta',
  claude: 'Anthropic Messages API. Default base URL: https://api.anthropic.com/v1',
  custom: 'Any OpenAI-compatible endpoint such as Ollama, LM Studio, vLLM or OpenRouter. localhost may use HTTP.',
};

type Busy = 'save' | 'test' | 'delete' | null;

/**
 * Bring-your-own-key provider management. Keys are handed to the Rust layer and
 * written straight to Windows Credential Manager; the interface only ever sees
 * whether a key exists and a masked hint of its shape.
 */
export function AiSettings() {
  const desktop = isTauri();
  const queryClient = useQueryClient();
  const providers = useQuery({ queryKey: ['ai-providers'], queryFn: () => backend.listAiProviders() });
  const [selectedId, setSelectedId] = useState('mock');
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const selected = providers.data?.find((provider) => provider.id === selectedId) ?? providers.data?.[0];
  const draftUrl = baseUrl ?? selected?.baseUrl ?? '';
  const draftModel = model ?? selected?.model ?? '';
  const isMock = selected?.kind === 'mock';

  const select = (id: string) => {
    setSelectedId(id);
    setBaseUrl(null);
    setModel(null);
    setApiKey('');
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['ai-providers'] });

  const run = async (flag: Exclude<Busy, null>, action: () => Promise<void>, successMessage: string) => {
    setBusy(flag);
    try {
      await action();
      toast(successMessage, 'success');
    } catch (error) {
      toast(userFacingError(error), 'error');
    } finally {
      setApiKey('');
      setBusy(null);
    }
  };

  const save = () => run('save', async () => {
    if (!selected) return;
    await backend.saveAiProvider({ ...selected, baseUrl: draftUrl.trim(), model: draftModel.trim(), enabled: true }, apiKey.trim() ? apiKey.trim() : undefined);
    setApiKey('');
    await refresh();
  }, apiKey ? 'Provider saved and key stored securely' : 'Provider settings saved');

  const test = () => run('test', async () => {
    await backend.testAiProvider(selected?.id ?? '');
  }, 'Connection test passed');

  const removeKey = () => run('delete', async () => {
    await backend.deleteAiProvider(selected?.id ?? '');
    setConfirmDelete(false);
    await refresh();
  }, 'API key removed from secure storage');

  if (providers.isError) {
    return <p className="py-8 text-center text-[13px] text-danger" role="alert">{userFacingError(providers.error)}</p>;
  }

  return (
    <>
      <div className="border-b border-line py-5">
        <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight"><BrainCircuit className="size-5 text-fg-3" />AI providers</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-fg-2">Bring your own key. AI runs only when you ask for an analysis, with your chosen provider and at your expense.</p>
      </div>

      {!desktop && (
        <p className="mt-4 rounded-xl border border-warning/25 bg-warning/10 px-3.5 py-2.5 text-xs leading-relaxed text-warning" role="status">
          You are in the browser development shell, which cannot store credentials securely. Keys can be saved in the Windows app.
        </p>
      )}

      <div className="grid gap-6 py-5 lg:grid-cols-[200px_1fr]">
        <div className="space-y-1.5" role="radiogroup" aria-label="AI providers">
          {providers.data?.map((provider) => (
            <button
              key={provider.id}
              role="radio"
              aria-checked={selected?.id === provider.id}
              className={`w-full rounded-xl border p-3 text-left transition ${selected?.id === provider.id ? 'border-accent/40 bg-accent-soft' : 'border-line hover:bg-fill'}`}
              onClick={() => select(provider.id)}
              disabled={busy !== null}
              data-provider={provider.id}
            >
              <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                <span className={`size-1.5 shrink-0 rounded-full ${provider.kind === 'mock' || provider.keyConfigured ? 'bg-success' : 'bg-fg-4'}`} />
                <span className="truncate">{provider.name}</span>
              </div>
              <div className="mt-1 truncate text-xs text-fg-3" title={provider.keyMask ?? undefined}>
                {provider.kind === 'mock' ? 'Local · no key needed' : provider.keyConfigured ? `Key saved · ${provider.keyMask}` : 'Not configured'}
              </div>
            </button>
          ))}
        </div>

        {selected && (
          <section className="rounded-2xl border border-line bg-surface p-5" data-testid="provider-editor">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">{selected.name}</h3>
                <p className="mt-1 max-w-lg text-xs leading-relaxed text-fg-3">{kindNotes[selected.kind]}</p>
              </div>
              <KeyRound className="size-5 shrink-0 text-fg-3" />
            </div>

            {isMock ? (
              <p className="rounded-xl border border-line bg-fill px-3.5 py-3 text-xs leading-relaxed text-fg-2">
                The Mock Provider builds a deterministic analysis from public repository metadata. It is clearly labelled as a mock wherever it appears and never contacts a network service.
              </p>
            ) : (
              <div className="space-y-4">
                <label className="field">
                  <span className="field-label">API base URL</span>
                  <input className="input font-mono text-xs" value={draftUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://…" spellCheck={false} autoComplete="off" aria-label="API base URL" disabled={selected.keyConfigured || busy !== null} />
                  <span className="field-hint">{selected.keyConfigured ? 'Delete the saved key before changing its destination.' : 'Check this address before saving. The provider receives your key. Never include it in the URL.'}</span>
                </label>
                <label className="field">
                  <span className="field-label">Model</span>
                  <input className="input font-mono text-xs" value={draftModel} onChange={(event) => setModel(event.target.value)} placeholder="model name" spellCheck={false} autoComplete="off" aria-label="Model" maxLength={200} />
                </label>
                <label className="field">
                  <span className="field-label">API key</span>
                  <div className="relative">
                    <input
                      className="input pr-10 font-mono text-xs"
                      type="password"
                      value={apiKey}
                      onChange={(event) => setApiKey(event.target.value)}
                      placeholder={selected.keyConfigured ? `A key is saved (${selected.keyMask}). Enter a new one to replace it.` : 'Paste your key — it goes straight to Windows Credential Manager'}
                      autoComplete="off"
                      spellCheck={false}
                      aria-label="API key"
                      disabled={!desktop || busy !== null}
                    />
                  </div>
                  <span className="field-hint flex items-start gap-1.5"><ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" />Stored by the system layer in Windows Credential Manager. It is never written to the database, files, logs or backups.</span>
                </label>
              </div>
            )}

            {!isMock && selected.keyConfigured && <p className="mt-4 break-all text-xs text-fg-2">Test connection sends a short test prompt to {selected.name} at {selected.baseUrl} using {selected.model}. No project data is included. Charges may apply.</p>}
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              {!isMock && selected.keyConfigured && (
                <Button variant="danger" size="sm" onClick={() => setConfirmDelete(true)} disabled={busy !== null}>
                  <Trash2 className="size-3.5" />Delete key
                </Button>
              )}
              {!isMock && (
                <Button variant="outline" size="sm" onClick={() => void test()} loading={busy === 'test'} disabled={busy !== null || !selected.keyConfigured || Boolean(apiKey) || draftModel !== selected.model || draftUrl !== selected.baseUrl} title="Sends one minimal request to verify the endpoint and key. This may incur a tiny provider charge.">
                  Test connection
                </Button>
              )}
              {!isMock && (
                <Button variant="primary" size="sm" onClick={() => void save()} loading={busy === 'save'} disabled={busy !== null || !draftModel.trim() || !draftUrl.trim()}>
                  <Check className="size-3.5" />Save provider
                </Button>
              )}
            </div>
          </section>
        )}
      </div>

      <Modal
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete the stored API key?"
        description={`The key for ${selected?.name ?? 'this provider'} is removed from Windows Credential Manager and the provider is turned off. Its base URL and model are kept.`}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Keep key</Button>
          <Button variant="danger" loading={busy === 'delete'} onClick={() => void removeKey()}><Trash2 className="size-4" />Delete key</Button>
        </div>
      </Modal>
    </>
  );
}
