import { Component, type ReactNode } from 'react';

/** A failing page shows a message instead of a blank screen; other pages keep working. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) {
      return (
        <div className="alert alert-danger" role="alert">
          This screen could not be shown. Reload the page; if it happens again, tell the
          administrator (the time it happened helps).
        </div>
      );
    }
    return this.props.children;
  }
}
