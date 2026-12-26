import type { ReactNode } from 'react';
import { AlertCircle, Inbox, RotateCw, TimerReset, WifiOff, type LucideIcon } from 'lucide-react';
import { Button } from './button';

interface StatePanelProps {
  type?: 'empty' | 'error' | 'offline' | 'rate-limit';
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: LucideIcon;
}

const icons: Record<NonNullable<StatePanelProps['type']>, LucideIcon> = {
  empty: Inbox,
  error: AlertCircle,
  offline: WifiOff,
  'rate-limit': TimerReset,
};

/** Unified treatment for empty, error, offline and rate-limited situations. */
export function StatePanel({ type = 'empty', title, description, actionLabel, onAction, icon }: StatePanelProps) {
  const Icon = icon ?? icons[type];
  return (
    <div className="state-panel" role={type === 'error' ? 'alert' : 'status'} data-state={type}>
      <div className="state-icon"><Icon className="size-6" /></div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {actionLabel && onAction && (
        <Button variant="outline" onClick={onAction}>
          <RotateCw className="size-4" />{actionLabel}
        </Button>
      )}
    </div>
  );
}

interface FeedBannerProps {
  tone?: 'warning' | 'danger' | 'accent' | 'neutral';
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}

/** Inline notice above a feed: cached data, quota countdown, offline mode. */
export function FeedBanner({ tone = 'neutral', icon: Icon, title, description, action }: FeedBannerProps) {
  return (
    <div className="feed-banner" data-tone={tone} role="status">
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="font-medium text-foreground">{title}</div>
        {description && <div>{description}</div>}
      </div>
      {action}
    </div>
  );
}
