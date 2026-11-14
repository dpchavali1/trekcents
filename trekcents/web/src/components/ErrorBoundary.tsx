import { Component, useEffect, type ReactNode } from 'react';
import { useRouteError } from 'react-router';
import { t } from '../i18n';
import { reportError } from '../observability/sentry';
import { isChunkLoadError, reloadForNewBuild } from '../routes/chunkReload';

const ErrorScreen = () => (
  <div role="alert" className="card stack">
    <h1>{t('Something went wrong. Please try again.')}</h1>
    <button type="button" className="btn" onClick={() => location.reload()}>{t('Reload')}</button>
  </div>
);

/** The router's errorElement: the same generic screen, and a stale-build chunk error reloads once instead. */
export function RouteError() {
  const error = useRouteError();
  useEffect(() => {
    if (isChunkLoadError(error) && reloadForNewBuild()) return;
    reportError(error);
  }, [error]);
  return <ErrorScreen />;
}

interface State { failed: boolean }

/** Shows a generic message only; the error text is never rendered or logged (it can carry user data). Reporting to Sentry (only when a DSN is configured) goes through the scrubber. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };
  static getDerivedStateFromError(): State { return { failed: true }; }
  componentDidCatch(error: unknown) { reportError(error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <ErrorScreen />;
  }
}
