import { GitHubIcon } from './GitHubIcon';
import { cn } from '@/lib/utils';

export function Brand({ compact = false, className }: { compact?: boolean; className?: string }) {
  return <div className={cn('flex items-center gap-3', className)}>
    <div className="brand-mark"><GitHubIcon className="size-5" /></div>
    {!compact && <div><div className="text-[15px] font-semibold tracking-[-.02em]">GitHubNote</div><div className="text-[9px] font-medium uppercase tracking-[.16em] text-muted">Discover · Collect</div></div>}
  </div>;
}
