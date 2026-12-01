import * as React from 'react';
import { cn } from '@/lib/utils';

export interface ProgressProps extends React.HTMLAttributes<HTMLDivElement> {
  value: number; // 0 to 100
  indicatorColor?: string;
  showLabel?: boolean;
}

export function Progress({
  value,
  className,
  indicatorColor,
  showLabel = false,
  ...props
}: ProgressProps) {
  const clampedValue = Math.min(100, Math.max(0, value));

  return (
    <div className={cn('w-full flex items-center gap-3', className)} {...props}>
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-zinc-800/80 border border-white/5">
        <div
          className={cn(
            'h-full transition-all duration-300 ease-out rounded-full bg-gradient-to-r from-blue-600 via-indigo-500 to-emerald-400',
            indicatorColor
          )}
          style={{ width: `${clampedValue}%` }}
        />
      </div>
      {showLabel && (
        <span className="text-xs font-mono text-zinc-400 min-w-[36px] text-right">
          {Math.round(clampedValue)}%
        </span>
      )}
    </div>
  );
}
