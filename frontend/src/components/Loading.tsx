import React from 'react';
import { cn } from '@/lib/utils';
import { Spinner } from '@/components/ui/spinner';

const SPINNER_SIZE = { sm: 'sm', md: 'lg', lg: 'xl' } as const;

interface LoadingProps {
  variant?: 'spinner' | 'dots' | 'pulse' | 'skeleton';
  size?: 'sm' | 'md' | 'lg';
  text?: string;
  fullScreen?: boolean;
  className?: string;
}

export const Loading: React.FC<LoadingProps> = ({
  variant = 'spinner',
  size = 'md',
  text,
  fullScreen = false,
  className
}) => {
  const sizeClasses = {
    sm: 'h-4 w-4',
    md: 'h-8 w-8',
    lg: 'h-12 w-12'
  };

  const containerClass = cn(
    'flex flex-col items-center justify-center gap-3',
    fullScreen && 'min-h-screen',
    className
  );

  const renderLoader = () => {
    switch (variant) {
      case 'spinner':
        return <Spinner size={SPINNER_SIZE[size]} label={text || 'Loading'} />;
      
      case 'dots':
        return (
          <div className="flex gap-2">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className={cn('rounded-full bg-primary animate-bounce', 
                  size === 'sm' ? 'h-2 w-2' : size === 'md' ? 'h-3 w-3' : 'h-4 w-4'
                )}
                style={{ animationDelay: `${i * 0.15}s` }}
              />
            ))}
          </div>
        );
      
      case 'pulse':
        return (
          <div className={cn('rounded-full bg-primary animate-pulse', sizeClasses[size])} />
        );
      
      case 'skeleton':
        return (
          <div className="space-y-3 w-full max-w-md">
            <div className="h-4 bg-muted rounded animate-pulse" />
            <div className="h-4 bg-muted rounded animate-pulse w-5/6" />
            <div className="h-4 bg-muted rounded animate-pulse w-4/6" />
          </div>
        );
      
      default:
        return <Spinner size={SPINNER_SIZE[size]} label={text || 'Loading'} />;
    }
  };

  return (
    <div className={containerClass}>
      {renderLoader()}
      {text && <p className="text-sm text-muted-foreground">{text}</p>}
    </div>
  );
};

export const LoadingOverlay: React.FC<{ show: boolean; text?: string }> = ({ show, text }) => {
  if (!show) return null;

  return (
    <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center">
      <Loading variant="spinner" size="lg" text={text} />
    </div>
  );
};

export const TableSkeleton: React.FC<{ rows?: number; cols?: number }> = ({ rows = 5, cols = 4 }) => (
  <div className="space-y-3">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="flex gap-4">
        {Array.from({ length: cols }).map((_, j) => (
          <div key={j} className="h-10 bg-muted rounded animate-pulse flex-1" />
        ))}
      </div>
    ))}
  </div>
);

export const CardSkeleton: React.FC<{ count?: number }> = ({ count = 3 }) => (
  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
    {Array.from({ length: count }).map((_, i) => (
      <div key={i} className="border rounded-lg p-6 space-y-4">
        <div className="h-6 bg-muted rounded animate-pulse w-3/4" />
        <div className="h-4 bg-muted rounded animate-pulse" />
        <div className="h-4 bg-muted rounded animate-pulse w-5/6" />
        <div className="h-8 bg-muted rounded animate-pulse w-1/2" />
      </div>
    ))}
  </div>
);
