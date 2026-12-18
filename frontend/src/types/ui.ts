/**
 * Shared UI component type definitions
 * Used across all primitive and composite components for consistent sizing and variants.
 */

// Component size scale
export type ComponentSize = 'xs' | 'sm' | 'default' | 'lg' | 'xl' | 'icon';

// Button variant types
export type ButtonVariant =
  | 'default'
  | 'destructive'
  | 'outline'
  | 'secondary'
  | 'ghost'
  | 'link'
  | 'success';

// Badge variant types
export type BadgeVariant =
  | 'default'
  | 'secondary'
  | 'destructive'
  | 'outline'
  | 'success'
  | 'warning'
  | 'info';

// Common component props shared across primitives
export interface CommonComponentProps {
  /** Whether the component is in a loading state */
  loading?: boolean;
  /** Whether the component is disabled */
  disabled?: boolean;
  /** Render as a child component (Radix Slot pattern) */
  asChild?: boolean;
}

// Breadcrumb item used in page headers and templates
export interface BreadcrumbItem {
  label: string;
  href?: string;
}

// Tab definition for tabbed interfaces
export interface TabDefinition {
  value: string;
  label: string;
  icon?: string;
  content?: React.ReactNode;
}

// Action definition for page-level actions
export interface ActionDefinition {
  label: string;
  icon?: string;
  variant?: ButtonVariant;
  onClick?: () => void;
  href?: string;
  permission?: string;
}

// Empty state configuration
export interface EmptyStateConfig {
  icon?: string;
  title: string;
  description?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
}

// Bulk action definition
export interface BulkAction {
  label: string;
  icon?: string;
  variant?: 'default' | 'destructive';
  onClick: (selectedIds: string[]) => void;
}

// Filter definition for filter bars
export interface FilterDefinition {
  name: string;
  label: string;
  type: 'text' | 'select' | 'date' | 'date-range' | 'multi-select';
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
}

// Stats card configuration
export interface StatsCardConfig {
  title: string;
  value: string | number;
  change?: { value: number; direction: 'up' | 'down' };
  icon?: string;
  trend?: TrendData[];
  loading?: boolean;
}

// Trend data point for sparklines
export interface TrendData {
  date: string;
  value: number;
}

// Chart configuration
export interface ChartConfig {
  title: string;
  description?: string;
  type: 'area' | 'bar' | 'line' | 'pie' | 'donut';
  dataKey: string;
  colSpan?: 1 | 2;
}

// Activity configuration for dashboards
export interface ActivityConfig {
  title: string;
  apiEndpoint: string;
  limit?: number;
}

// Quick action for dashboards
export interface QuickActionConfig {
  label: string;
  icon: string;
  href?: string;
  onClick?: () => void;
  permission?: string;
}

// Pagination configuration
export interface PaginationConfig {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
}

// Sorting configuration
export interface SortingConfig {
  sortBy: string;
  sortOrder: 'asc' | 'desc';
  onSortChange: (sortBy: string, sortOrder: 'asc' | 'desc') => void;
}

// Filter configuration for DataTable
export interface FilterConfig {
  filters: Record<string, unknown>;
  onFilterChange: (filters: Record<string, unknown>) => void;
}
