import type { ComponentType } from 'react';
import {
  type ErrorBoundaryProps,
  withErrorBoundary as w,
} from 'react-error-boundary';

const defaultFallbackComponent = () => <div>Something went wrong</div>;

export const withErrorBoundary = <Props extends object>(
  Component: ComponentType<Props>,
  FallbackComponent?: ErrorBoundaryProps['FallbackComponent'],
) =>
  w(Component, {
    FallbackComponent: FallbackComponent || defaultFallbackComponent,
    onError(error, info) {
      console.error(error, info);
    },
  });
