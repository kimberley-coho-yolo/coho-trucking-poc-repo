// Wraps the screens: when one crashes while drawing, the person sees "Something went wrong" instead of a blank page,
// and the crash is reported (kind "crash", with the component stack) for Admin > Diagnostics.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { errorReporter } from '../lib/clientErrors';

interface Props { children: ReactNode; onGoHome: () => void; resetKey?: string }
interface State { failed: boolean }

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };
  static getDerivedStateFromError(): State { return { failed: true }; }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    try { errorReporter()?.report('crash', error, info.componentStack ?? null); } catch { /* never throw */ }
  }
  componentDidUpdate(prev: Props) {
    // moving to another screen clears the panel
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="page narrow" role="alert">
        <h1>Something went wrong</h1>
        <p>This screen stopped working. The problem has been reported.</p>
        <div className="row">
          <button className="primary" onClick={() => window.location.reload()}>Reload the page</button>
          <button onClick={() => { this.setState({ failed: false }); this.props.onGoHome(); }}>Go home</button>
        </div>
      </section>
    );
  }
}
