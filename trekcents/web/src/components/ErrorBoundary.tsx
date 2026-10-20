import { Component, type ReactNode } from 'react';
import { t } from '../i18n';
import { reportError } from '../observability/sentry';

interface State { failed: boolean }

/** Shows a generic message only; the error text is never rendered or logged (it can carry user data). Reporting to Sentry (only when a DSN is configured) goes through the scrubber. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };
  static getDerivedStateFromError(): State { return { failed: true }; }
  componentDidCatch(error: unknown) { reportError(error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="card stack">
        <h1>{t('Something went wrong. Please try again.')}</h1>
        <button type="button" className="btn" onClick={() => location.reload()}>{t('Reload')}</button>
      </div>
    );
  }
}
