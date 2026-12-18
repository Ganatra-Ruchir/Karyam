"use client";

import React, { Component, ErrorInfo, ReactNode } from 'react';
import { ErrorState } from '@/components/ui/error-state';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  /** Headline for the default fallback, e.g. "This chart could not be shown". */
  title?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

/**
 * Contains a render error to one section of a page, so the rest of it (and
 * the dashboard chrome) keeps working. A whole page that throws is caught by
 * `app/dashboard/error.tsx` instead.
 */
class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[render error]', error, errorInfo.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;
      return (
        <ErrorState
          title={this.props.title ?? 'This section could not be shown'}
          message="Something on this part of the page failed to display. Your data has not been changed."
          onRetry={this.handleReset}
        />
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
