import { Component } from 'react';

export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="error-card" role="alert">
        <h1>Something went wrong</h1>
        <p>Reload to try again. Your saved worlds have not been touched; if one of them keeps failing, go to the list and download or delete it there.</p>
        <button className="btn" onClick={() => location.reload()}>Reload</button>
        <button className="btn" onClick={() => location.assign(location.pathname)}>Your worlds</button>
      </main>
    );
  }
}
