import Icon from './Icon.jsx';

export function Empty({ title, note, children }) {
  return (
    <div className="rc-empty">
      <Icon name="gemFull" />
      <strong>{title}</strong>
      <p>{note || ''}</p>
      {children}
    </div>
  );
}

export function Loading({ label }) {
  return <div className="lab-loading"><span className="spin" /> {label || 'Loading…'}</div>;
}

export function StatusPill({ status }) {
  return status === 'finished'
    ? <span className="pill pill-green"><i className="dot" />Finished</span>
    : <span className="pill pill-gold"><i className="dot" />Not finished</span>;
}

/** Store-style empty state (the old emptyState()). */
export function EmptyState({ title, text }) {
  return <div className="empty"><Icon name="gem" /><strong>{title}</strong>{text}</div>;
}

/** Previous / Next pager used across lab lists. */
export function Pager({ page, pages, label, onPage }) {
  return (
    <div className="pager">
      <span>{label || `Page ${page} of ${pages}`}</span>
      <span className="btns">
        <button className="btn-mini" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <button className="btn-mini" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
      </span>
    </div>
  );
}

/** Loading-state button: adds .loading like SJ.setLoading did. */
export function LoadingButton({ loading, className, children, disabled, ...rest }) {
  return (
    <button {...rest} className={`${className || ''}${loading ? ' loading' : ''}`} disabled={!!(loading || disabled)}
      aria-busy={loading ? 'true' : 'false'}>{children}</button>
  );
}
