import React from 'react';
import { Spinner as UISpinner } from '@/components/ui/spinner';

interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  color?: 'primary' | 'secondary' | 'white';
}

const COLOR = {
  primary: 'text-primary',
  secondary: 'text-muted-foreground',
  white: 'text-white',
} as const;

// This path's sizes ran one step larger than the ui spinner's.
const SIZE = { sm: 'sm', md: 'lg', lg: 'xl' } as const;

/** Kept for old imports; use `Spinner` from `@/components/ui/spinner`. */
const Spinner: React.FC<SpinnerProps> = ({ size = 'md', color = 'primary' }) => (
  <div className="flex items-center justify-center">
    <UISpinner size={SIZE[size]} className={COLOR[color]} />
  </div>
);

export default Spinner;
