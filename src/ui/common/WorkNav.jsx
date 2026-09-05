/** The five workspace sections, as a toolbar row or a mobile bottom bar. */
export function WorkNav({ items, active, onPick, className = '' }) {
  return (
    <nav className={`work-nav ${className}`} data-panel-nav aria-label="Workspace sections">
      {items.map((item) => (
        <button
          key={item.id}
          className={`work-nav-btn ${active === item.id ? 'active' : ''}`}
          aria-pressed={active === item.id}
          onClick={() => onPick(active === item.id ? null : item.id)}
          title={item.hint}
        >
          <span className="work-nav-icon" aria-hidden="true">{item.icon}</span>
          <span className="work-nav-label">{item.label}</span>
        </button>
      ))}
    </nav>
  );
}
