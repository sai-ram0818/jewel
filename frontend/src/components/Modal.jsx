/* One modal slot for the whole app (the old #modal / #rcModal hosts).
   open(render, {size}) shows render({close}); opening again replaces it. */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';

const ModalCtx = createContext(null);
export const useModal = () => useContext(ModalCtx);

function PromptBody({ title, label, initial, opts, done }) {
  const [v, setV] = useState(initial);
  const submit = () => {
    if (opts.required && !v.trim()) return;
    done(v);
  };
  return (
    <ModalFrame title={title} sub={opts.sub} onClose={() => done(null)}
      foot={<>
        <button className="btn-mini" type="button" onClick={() => done(null)}>Cancel</button>
        <button className="btn-mini gold" type="button" onClick={submit}>{opts.okLabel || 'OK'}</button>
      </>}>
      <label className="f-label">{label}</label>
      <input className="f-input" autoFocus value={v} onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
    </ModalFrame>
  );
}

export function ModalProvider({ children }) {
  const [current, setCurrent] = useState(null);
  const onCloseRef = useRef(null);

  const close = useCallback(() => {
    setCurrent(null);
    const fn = onCloseRef.current;
    onCloseRef.current = null;
    if (fn) fn();
  }, []);

  /* Close without firing onClose (used when the modal resolved itself). */
  const dismiss = useCallback(() => { onCloseRef.current = null; setCurrent(null); }, []);

  const open = useCallback((render, opts = {}) => {
    onCloseRef.current = opts.onClose || null;
    setCurrent({ render, size: opts.size || '', key: Math.random() });
  }, []);

  const confirm = useCallback((title, message, confirmLabel, danger) => new Promise((resolve) => {
    const done = (v) => { dismiss(); resolve(v); };
    open(() => (
      <ModalFrame title={title} onClose={() => done(false)}
        foot={<>
          <button className="btn-mini" type="button" onClick={() => done(false)}>Cancel</button>
          <button className={`btn-mini ${danger ? 'danger' : 'gold'}`} type="button" autoFocus onClick={() => done(true)}>{confirmLabel || 'Confirm'}</button>
        </>}>
        <p style={{ margin: 0, color: 'var(--muted)', whiteSpace: 'pre-wrap' }}>{message}</p>
      </ModalFrame>
    ), { onClose: () => resolve(false) });
  }), [open, dismiss]);

  const prompt = useCallback((title, label, initial = '', opts = {}) => new Promise((resolve) => {
    const done = (v) => { dismiss(); resolve(v); };
    open(() => <PromptBody title={title} label={label} initial={initial} opts={opts} done={done} />,
      { onClose: () => resolve(null) });
  }), [open, dismiss]);

  useEffect(() => {
    if (!current) return undefined;
    document.body.style.overflow = 'hidden';
    const esc = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    return () => { document.body.style.overflow = ''; document.removeEventListener('keydown', esc); };
  }, [current, close]);

  return (
    <ModalCtx.Provider value={{ open, close, confirm, prompt }}>
      {children}
      {current && (
        <div className="modal">
          <div className="modal-scrim" onClick={close} />
          <div className={`modal-card ${current.size}`} role="dialog" aria-modal="true" key={current.key}>
            {current.render({ close })}
          </div>
        </div>
      )}
    </ModalCtx.Provider>
  );
}

/** Standard head / body / foot inside a modal card. */
export function ModalFrame({ title, sub, onClose, foot, children, bodyClass = 'modal-body' }) {
  const ctx = useModal();
  const doClose = onClose || ctx.close;
  return (
    <>
      <div className="modal-head">
        <div><h3>{title}</h3>{sub && <p className="sub">{sub}</p>}</div>
        <button className="modal-close" type="button" aria-label="Close" onClick={doClose}><Icon name="close" /></button>
      </div>
      <div className={bodyClass}>{children}</div>
      {foot && <div className="modal-foot">{foot}</div>}
    </>
  );
}
