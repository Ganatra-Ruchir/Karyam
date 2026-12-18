/**
 * Page template configuration types
 * Used by the page template components (List, Detail, Dashboard, Form) to enforce
 * consistent structure across all 25+ dashboard modules.
 */

import type { z } from 'zod';
import type {
  BreadcrumbItem,
  TabDefinition,
  ActionDefinition,
  EmptyStateConfig,
  BulkAction,
  FilterDefinition,
  StatsCardConfig,
  ChartConfig,
  ActivityConfig,
  QuickActionConfig,
} from './ui';

// Column definition for DataTable (compatible with @tanstack/react-table)
export interface ColumnDef<T> {
  id?: string;
  accessorKey?: keyof T & string;
  header: string;
  cell?: (info: { row: T }) => React.ReactNode;
  enableSorting?: boolean;
  enableHiding?: boolean;
  size?: number;
}

// Field definition for form builder
export interface FieldDefinition {
  name: string;
  label: string;
  type:
    | 'text'
    | 'email'
    | 'password'
    | 'number'
    | 'textarea'
    | 'select'
    | 'checkbox'
    | 'switch'
    | 'date'
    | 'file';
  placeholder?: string;
  description?: string;
  required?: boolean;
  options?: Array<{ value: string; label: string }>;
  colSpan?: 1 | 2;
}

/**
 * List Page Template Configuration
 * Used for pages that display a table of records (Team Members, Projects, Tasks, etc.)
 */
export interface ListPageConfig<T> {
  /** Page title displayed in the header */
  title: string;
  /** Optional description below the title */
  description?: string;
  /** API endpoint for fetching data */
  apiEndpoint: string;
  /** Column definitions for the data table */
  columns: ColumnDef<T>[];
  /** Filter definitions for the filter bar */
  filters: FilterDefinition[];
  /** Bulk actions available when rows are selected */
  bulkActions?: BulkAction[];
  /** Create action button configuration */
  createAction?: { label: string; href: string } | { label: string; onClick: () => void };
  /** Empty state configuration when no data is available */
  emptyState: EmptyStateConfig;
}

/**
 * Detail Page Template Configuration
 * Used for pages that display a single record's details (Team Member profile, Project detail, etc.)
 */
export interface DetailPageConfig {
  /** Page title */
  title: string;
  /** Breadcrumb navigation items */
  breadcrumbs: BreadcrumbItem[];
  /** Tab definitions for tabbed content sections */
  tabs?: TabDefinition[];
  /** Action buttons (edit, delete, etc.) */
  actions?: ActionDefinition[];
}

/**
 * Dashboard Page Template Configuration
 * Used for overview/analytics pages (Main dashboard, Analytics module, etc.)
 */
export interface DashboardPageConfig {
  /** Stats cards displayed at the top */
  stats: StatsCardConfig[];
  /** Chart configurations */
  charts: ChartConfig[];
  /** Recent activity feed configuration */
  recentActivity?: ActivityConfig;
  /** Quick action buttons */
  quickActions?: QuickActionConfig[];
}

/**
 * Form Page Template Configuration
 * Used for create/edit pages (Create team member, Edit project, etc.)
 */
export interface FormPageConfig<T extends z.ZodSchema> {
  /** Page title */
  title: string;
  /** Zod validation schema */
  schema: T;
  /** Field definitions for the form builder */
  fields: FieldDefinition[];
  /** Form layout style */
  layout: 'single' | 'two-column' | 'responsive';
  /** Form submission handler */
  onSubmit: (data: z.infer<T>) => Promise<void>;
  /** Breadcrumb navigation items */
  breadcrumbs?: BreadcrumbItem[];
}
