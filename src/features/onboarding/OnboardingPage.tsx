import { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, Check, ChevronRight, Compass } from 'lucide-react';
import { usePreferences } from '@/features/settings/use-preferences';
import { INTEREST_TAGS, MAX_INTERESTS } from '@/features/settings/interests';
import { Brand } from '@/components/ui/brand';
import { Button } from '@/components/ui/button';

/**
 * First-launch welcome. Everything here is optional: interests can be skipped,
 * and no account or AI key is ever requested. GitHubNote works anonymously.
 */
export function OnboardingPage() {
  const { preferences, patch } = usePreferences();
  const [selected, setSelected] = useState<string[]>(preferences?.interests ?? []);
  const [saving, setSaving] = useState(false);

  const finish = async (interests: string[]) => {
    setSaving(true);
    await patch({ interests, onboardingComplete: true });
    setSaving(false);
  };

  const toggle = (id: string) => {
    setSelected((current) => current.includes(id)
      ? current.filter((item) => item !== id)
      : current.length >= MAX_INTERESTS ? current : [...current, id]);
  };

  return (
    <div className="relative flex size-full overflow-y-auto bg-background text-foreground" data-testid="onboarding">
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at 18% 0%, color-mix(in srgb, var(--accent) 11%, transparent), transparent 46%), radial-gradient(ellipse at 92% 82%, color-mix(in srgb, var(--success) 7%, transparent), transparent 44%)' }} />
      <div className="relative mx-auto grid w-full max-w-[1160px] items-center gap-14 px-10 py-12 lg:grid-cols-[.9fr_1.1fr]">
        <motion.section initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.4 }}>
          <Brand className="mb-12" />
          <div className="eyebrow flex items-center gap-2 text-accent"><Compass className="size-4" />Your next discovery starts here</div>
          <h1 className="mt-5 text-[44px] font-semibold leading-[1.08] tracking-[-.055em]">
            Open source,<br /><span className="text-fg-3">beautifully discovered.</span>
          </h1>
          <p className="mt-6 max-w-md text-sm leading-7 text-fg-2">Browse projects from GitHub. Save the ones you want to explore and keep your notes and collections on this device.</p>
          <div className="mt-8 flex gap-4 text-[11px] font-medium uppercase tracking-[.14em] text-fg-4">
            <span>Discover</span><span>·</span><span>Explore</span><span>·</span><span>Collect</span><span>·</span><span>Build</span>
          </div>
          <div className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-fg-3">
            <span className="flex items-center gap-1.5"><Check className="size-3.5 text-success" />No account required</span>
            <span className="flex items-center gap-1.5"><Check className="size-3.5 text-success" />AI is always optional</span>
            <span className="flex items-center gap-1.5"><Check className="size-3.5 text-success" />Local-first</span>
          </div>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.08, duration: 0.4 }}
          className="rounded-[24px] border border-line-strong bg-surface p-7 shadow-panel"
        >
          <div className="text-xs font-medium text-accent">Make it yours</div>
          <h2 className="mt-1 text-[22px] font-semibold tracking-tight">What are you curious about?</h2>
          <p className="mt-2 text-[13px] leading-relaxed text-fg-2">GitHubNote uses these interests to search GitHub and ranks the results on this device. You can change them later in Settings.</p>
          <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-2" data-testid="interest-picker">
            {INTEREST_TAGS.map((tag) => {
              const Icon = tag.icon;
              const active = selected.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  aria-pressed={active}
                  className={`flex items-center gap-3 rounded-xl border p-3 text-left text-[13px] transition ${active ? 'border-accent/45 bg-accent-soft text-foreground' : 'border-line text-fg-2 hover:border-line-strong hover:bg-fill'}`}
                  onClick={() => toggle(tag.id)}
                >
                  <Icon className={`size-4 shrink-0 ${active ? 'text-accent' : 'text-fg-3'}`} />
                  <span className="min-w-0 flex-1 truncate">{tag.label}</span>
                  {active && <Check className="size-3.5 shrink-0 text-accent" />}
                </button>
              );
            })}
          </div>
          <div className="mt-3 text-right text-xs text-fg-3 tabular">{selected.length} / {MAX_INTERESTS} selected</div>
          <div className="mt-6 flex items-center justify-between gap-4">
            <button className="flex items-center gap-1 text-[13px] text-fg-3 transition hover:text-foreground" onClick={() => void finish([])} disabled={saving}>
              Skip for now<ChevronRight className="size-3.5" />
            </button>
            <Button variant="primary" size="lg" loading={saving} onClick={() => void finish(selected)}>
              Start exploring<ArrowRight className="size-4" />
            </Button>
          </div>
        </motion.section>
      </div>
    </div>
  );
}
