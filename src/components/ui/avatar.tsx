import { useEffect, useState } from 'react';
import { cn, languageColor } from '@/lib/utils';

/**
 * A GitHub account picture. When it cannot be loaded — the account is gone, the image is
 * blocked or the device is offline — a tinted tile with the account's initial takes its
 * place, so a broken-image glyph never appears in the interface.
 */
export function Avatar({ src, name, onDark = false, className }: { src: string; name: string; onDark?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false);
  // One slot often shows a different account a moment later; that picture deserves a fresh attempt.
  useEffect(() => { setFailed(false); }, [src]);

  if (failed || !src) {
    return (
      <span
        aria-hidden="true"
        className={cn('grid shrink-0 place-items-center text-[11px] font-bold', onDark ? 'text-white/85' : 'text-fg-2', className)}
        style={{ background: `linear-gradient(135deg, color-mix(in srgb, ${languageColor(name)} ${onDark ? 36 : 24}%, ${onDark ? '#1b1b21' : 'var(--surface-2)'}), ${onDark ? '#1b1b21' : 'var(--surface-2)'})` }}
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return <img src={src} alt="" loading="lazy" decoding="async" className={className} onError={() => setFailed(true)} />;
}
