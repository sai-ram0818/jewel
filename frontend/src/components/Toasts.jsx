import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

let seq = 0;

function Toast({ t, onDone }) {
  const [phase, setPhase] = useState('');
  const closed = useRef(false);
  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    setPhase('hide');
    setTimeout(() => onDone(t.id), 300);
  }, [onDone, t.id]);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setPhase('show'));
    const timer = setTimeout(close, t.opts.duration || (t.type === 'error' ? 6000 : 4500));
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); };
  }, [close, t]);
  const { opts } = t;
  const icon = opts.icon || (t.type === 'success' ? 'check' : t.type === 'error' ? 'error' : 'info');
  return (
    <div className={`toast toast-${t.type} ${phase}`} role={t.type === 'error' ? 'alert' : 'status'}>
      <span className="toast-icon"><Icon name={icon} /></span>
      <div className="toast-body">
        {opts.title && <strong>{opts.title}</strong>}
        <span>{t.message}</span>
      </div>
      {opts.action && (
        <button className="toast-action" type="button" onClick={() => { opts.action.onClick(); close(); }}>{opts.action.label}</button>
      )}
      <button className="toast-close" type="button" aria-label="Dismiss" onClick={close}>&times;</button>
    </div>
  );
}

export function ToastProvider({ children }) {
  const [list, setList] = useState([]);
  const toast = useCallback((message, type = 'info', opts = {}) => {
    seq += 1;
    const id = seq;
    setList((l) => [...l, { id, message, type, opts }]);
  }, []);
  const done = useCallback((id) => setList((l) => l.filter((x) => x.id !== id)), []);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts" aria-live="polite">
        {list.map((t) => <Toast key={t.id} t={t} onDone={done} />)}
      </div>
    </ToastCtx.Provider>
  );
}
