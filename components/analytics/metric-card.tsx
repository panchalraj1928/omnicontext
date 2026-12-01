import * as React from 'react';
import { Card } from '@/components/ui/card';
import { LucideIcon, TrendingUp, TrendingDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface MetricCardProps {
  title: string;
  value: string | number;
  description?: string;
  change?: string;
  trend?: 'up' | 'down' | 'neutral';
  icon: LucideIcon;
  iconColor?: string;
  className?: string;
}

export function MetricCard({
  title,
  value,
  description,
  change,
  trend = 'neutral',
  icon: Icon,
  iconColor = 'text-blue-400',
  className,
}: MetricCardProps) {
  return (
    <Card
      className={cn(
        'p-5 border-white/10 bg-zinc-900/60 backdrop-blur-md relative overflow-hidden group hover:border-white/20 transition-all duration-200',
        className
      )}
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-zinc-400">{title}</span>
        <div className="h-9 w-9 rounded-xl bg-white/[0.04] border border-white/[0.08] flex items-center justify-center">
          <Icon className={cn('h-4 w-4', iconColor)} />
        </div>
      </div>

      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-2xl font-bold font-mono tracking-tight text-white">
          {value}
        </span>
        {change && (
          <span
            className={cn(
              'inline-flex items-center text-[11px] font-mono font-medium',
              trend === 'up'
                ? 'text-emerald-400'
                : trend === 'down'
                ? 'text-red-400'
                : 'text-zinc-400'
            )}
          >
            {trend === 'up' && <TrendingUp className="h-3 w-3 mr-0.5" />}
            {trend === 'down' && <TrendingDown className="h-3 w-3 mr-0.5" />}
            {change}
          </span>
        )}
      </div>

      {description && (
        <p className="mt-1 text-xs text-zinc-400 font-sans">{description}</p>
      )}
    </Card>
  );
}
