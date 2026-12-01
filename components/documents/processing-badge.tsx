import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Loader2, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ProcessingBadgeProps {
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'READY' | 'FAILED' | string;
  className?: string;
}

export function ProcessingBadge({ status, className }: ProcessingBadgeProps) {
  const normalized = status.toUpperCase();

  switch (normalized) {
    case 'COMPLETED':
    case 'READY':
      return (
        <Badge variant="neon" className={cn('gap-1.5 font-mono py-0.5', className)}>
          <CheckCircle2 className="h-3 w-3 text-emerald-400" />
          <span>Ready</span>
        </Badge>
      );

    case 'PROCESSING':
      return (
        <Badge
          variant="default"
          className={cn(
            'gap-1.5 font-mono py-0.5 bg-blue-500/20 text-blue-300 border-blue-500/40',
            className
          )}
        >
          <Loader2 className="h-3 w-3 animate-spin text-blue-400" />
          <span>Processing</span>
        </Badge>
      );

    case 'QUEUED':
      return (
        <Badge variant="warning" className={cn('gap-1.5 font-mono py-0.5', className)}>
          <Clock className="h-3 w-3 text-amber-400" />
          <span>Queued</span>
        </Badge>
      );

    case 'FAILED':
      return (
        <Badge variant="destructive" className={cn('gap-1.5 font-mono py-0.5', className)}>
          <AlertTriangle className="h-3 w-3 text-red-400" />
          <span>Failed</span>
        </Badge>
      );

    default:
      return (
        <Badge variant="secondary" className={cn('font-mono py-0.5', className)}>
          {status}
        </Badge>
      );
  }
}
