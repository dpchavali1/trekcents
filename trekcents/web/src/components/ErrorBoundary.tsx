import { Component, type ReactNode } from 'react';
import { t } from '../i18n';

interface State { failed: boolean }

/** Shows a generic message only; the error text is never rendered or logged (it can carry user data). */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };
  static getDerivedStateFromError(): State { return { failed: true }; }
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
