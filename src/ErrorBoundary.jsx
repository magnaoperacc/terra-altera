import { Component } from 'react';

export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="error-card" role="alert">
        <h1>Something went wrong</h1>
        <p>Reload, or clear the saved project.</p>
        <button className="btn" onClick={() => location.reload()}>Reload</button>
        <button className="btn" onClick={() => {
          try { const id = localStorage.getItem('idg-active-project');
            if (id) localStorage.removeItem('idg-project:' + id);
            localStorage.removeItem('idg-state'); } catch { /* Storage may be disabled. */ }
          location.reload();
        }}>Clear saved project and reload</button>
      </main>
    );
  }
}
