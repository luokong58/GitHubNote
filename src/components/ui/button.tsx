import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type Size = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant = 'secondary', size = 'md', loading, disabled, children, ...props }, ref) => (
  <button ref={ref} className={cn('button', `button-${variant}`, `button-${size}`, className)} disabled={disabled || loading} {...props}>
    {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
    {children}
  </button>
));
Button.displayName = 'Button';
