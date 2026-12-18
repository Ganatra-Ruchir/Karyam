import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export interface EmptyStateAction {
  label: string;
  onClick: () => void;
  icon?: LucideIcon;
}

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: React.ReactNode;
  action?: EmptyStateAction;
  secondaryAction?: Omit<EmptyStateAction, 'icon'>;
  /** Wrap in a Card (for a page section on its own). Default false. */
  card?: boolean;
  /** Tighter padding, for empty tables and panels. */
  compact?: boolean;
  className?: string;
  children?: React.ReactNode;
}

/**
 * The one empty state: "nothing here yet", with an optional next step. For a
 * failed load use `ErrorState` instead, so a failure never reads as "no data".
 *
 * @example
 * <EmptyState icon={CalendarX} title="No leave requests" description="Requests you submit will appear here."
 *   action={{ label: 'Apply for leave', onClick: () => router.push('/dashboard/self-service/apply-leave') }} />
 *
 * @example
 * <EmptyState compact title="No results" description="Try a different search." />
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  secondaryAction,
  card = false,
  compact = false,
  className,
  children,
}: EmptyStateProps) {
  const body = (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center animate-fade-in',
        compact ? 'px-4 py-8' : 'px-6 py-16',
        !card && className
      )}
    >
      {Icon && (
        <div className={cn('flex items-center justify-center rounded-2xl bg-muted/80 shadow-inner', compact ? 'mb-3 h-12 w-12' : 'mb-5 h-16 w-16')}>
          <Icon className={cn('text-muted-foreground', compact ? 'h-5 w-5' : 'h-7 w-7')} aria-hidden="true" />
        </div>
      )}
      <h3 className={cn('font-semibold text-foreground', compact ? 'text-base' : 'mb-1.5 text-lg')}>{title}</h3>
      {description && (
        <p className={cn('max-w-sm text-sm leading-relaxed text-muted-foreground', (action || secondaryAction || children) && 'mb-6')}>
          {description}
        </p>
      )}
      {(action || secondaryAction) && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {action && (
            <Button onClick={action.onClick}>
              {action.icon && <action.icon aria-hidden="true" />}
              {action.label}
            </Button>
          )}
          {secondaryAction && (
            <Button variant="outline" onClick={secondaryAction.onClick}>
              {secondaryAction.label}
            </Button>
          )}
        </div>
      )}
      {children}
    </div>
  );

  if (!card) return body;
  return (
    <Card className={className}>
      <CardContent className="p-0">{body}</CardContent>
    </Card>
  );
}

export default EmptyState;
