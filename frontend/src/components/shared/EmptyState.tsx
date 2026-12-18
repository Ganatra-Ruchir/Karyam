"use client";

import { EmptyState as BaseEmptyState, type EmptyStateProps } from '@/components/ui/empty-state';

/** Kept for old imports; use `EmptyState` from `@/components/ui/empty-state` with `card`. */
export default function EmptyState(props: EmptyStateProps) {
  return <BaseEmptyState card {...props} />;
}
