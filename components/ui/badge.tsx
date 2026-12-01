import * as React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'outline' | 'neon' | 'violet';
}

export function Badge({
  className,
  variant = 'default',
  children,
  ...props
}: BadgeProps) {
  const variants = {
    default:
      'bg-blue-500/15 text-blue-400 border-blue-500/30',
    secondary:
      'bg-zinc-800 text-zinc-300 border-zinc-700/60',
    success:
      'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    warning:
      'bg-amber-500/15 text-amber-400 border-amber-500/30',
    destructive:
      'bg-red-500/15 text-red-400 border-red-500/30',
    outline:
      'bg-transparent text-zinc-300 border-zinc-700',
    neon:
      'bg-emerald-950/80 text-emerald-300 border-emerald-500/50 shadow-[0_0_12px_rgba(16,185,129,0.25)]',
    violet:
      'bg-violet-500/15 text-violet-300 border-violet-500/30 shadow-[0_0_12px_rgba(139,92,246,0.2)]',
  };

  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border transition-colors',
        variants[variant],
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
