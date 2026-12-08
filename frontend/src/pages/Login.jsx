/* Staff sign-in: email code (any staff account) or password (trusted accounts only). No customer login. */
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import Icon from '../components/Icon.jsx';
import ThemeToggle from '../components/ThemeToggle.jsx';

const SPARKS = [
  ['12%', '18%', '0s', 1], ['78%', '12%', '1.2s', 0.7], ['88%', '46%', '.6s', 1.1], ['20%', '72%', '2s', 0.8],
  ['62%', '84%', '1.6s', 0.9], ['40%', '30%', '2.6s', 0.6], ['8%', '48%', '3.1s', 0.7], ['70%', '64%', '.3s', 0.5],
  ['50%', '8%', '2.2s', 0.8], ['92%', '88%', '1s', 0.6],
];

function useShake() {
  const [on, setOn] = useState(false);
  const trigger = () => { setOn(false); requestAnimationFrame(() => setOn(true)); setTimeout(() => setOn(false), 500); };
  return [on, trigger];
}

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  /* Where to land after signing in: the page the user was on before being bounced
     here (set by DashboardLayout's 401 handler), else wherever the server says, else Overview. */
  const dest = (r) => (location.state && location.state.from) || (r && r.redirect) || '/dashboard';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [caps, setCaps] = useState(false);
  const [error, setError] = useState('');
  const [bad, setBad] = useState({ email: false, password: false });
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [shakeEmail, doShakeEmail] = useShake();
  const [shakePw, doShakePw] = useShake();
  const [shakeForm, doShakeForm] = useShake();
  const emailRef = useRef(null);
  const pwRef = useRef(null);
  const [mode, setMode] = useState('otp');      // 'otp' | 'admin' (password)
  const [step, setStep] = useState('phone');    // 'phone' = enter email, 'otp' = enter code (class names reused from login.css)
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [cooldown, setCooldown] = useState(0);
  const [info, setInfo] = useState('');
  const codeRefs = useRef([]);
  const [verify, setVerify] = useState('idle'); // 'idle' | 'checking' | 'ok' | 'bad'

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    document.body.className = 'login-page';
    document.title = 'Staff sign-in · Sairam Jewelers';
    /* already signed in -> straight to the dashboard */
    let alive = true;
    api('/api/store/me').then(() => { if (alive) navigate(dest(), { replace: true }); }).catch(() => {});
    return () => { alive = false; document.body.className = ''; };
  }, [navigate]);

  function clearErr() { setError(''); setBad({ email: false, password: false }); }

  function checkEmail() {
    if (/^\S+@\S+\.\S+$/.test(email.trim())) return true;
    setError('Please enter a valid email address.');
    setBad({ email: true, password: false });
    doShakeEmail();
    emailRef.current && emailRef.current.focus();
    return false;
  }

  function switchMode(m) { setMode(m); setStep('phone'); clearErr(); setInfo(''); }

  function finish(r) {
    setSuccess(true);
    setTimeout(() => navigate(dest(r), { replace: true }), 900);
  }

  async function requestCode(e) {
    if (e) e.preventDefault();
    if (!checkEmail()) return;
    setLoading(true);
    try {
      const r = await api('/api/store/auth/otp/request', { email: email.trim() });
      setInfo(r.message || 'Check your email for a 6-digit code.');
      setDigits(['', '', '', '', '', '']);
      setStep('otp');
      setCooldown(r.resendIn || 30);
      setTimeout(() => codeRefs.current[0] && codeRefs.current[0].focus(), 350);
    } catch (ex) {
      setError(ex.message);
      doShakeForm();
    } finally {
      setLoading(false);
    }
  }

  async function verifyCode(code) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    setLoading(true);
    setError('');
    setVerify('checking');
    const started = Date.now();
    let result; let failure;
    try { result = await api('/api/store/auth/otp/verify', { email: email.trim(), code }); } catch (ex) { failure = ex; }
    await wait(Math.max(0, 1100 - (Date.now() - started)));   // let the spinner play
    if (result) {
      setVerify('ok');
      await wait(900);
      finish(result);
      return;
    }
    setVerify('bad');
    const extra = failure && /attempt|expired|Request a new/i.test(failure.message) ? ` ${failure.message}` : '';
    setError(failure && failure.status === 401 ? `Invalid OTP. Please try again.${extra.replace(/^ Incorrect code\./, '')}` : (failure ? failure.message : 'Something went wrong.'));
    doShakeForm();
    await wait(900);
    setVerify('idle');
    setDigits(['', '', '', '', '', '']);
    setLoading(false);
    setTimeout(() => codeRefs.current[0] && codeRefs.current[0].focus(), 50);
  }

  function setDigit(i, v) {
    const clean = v.replace(/\D/g, '');
    const next = [...digits];
    if (clean.length > 1) {               // pasted the whole code
      clean.slice(0, 6).split('').forEach((d, k) => { if (i + k < 6) next[i + k] = d; });
    } else {
      next[i] = clean;
    }
    setDigits(next);
    setError('');
    const firstEmpty = next.findIndex((d) => !d);
    if (firstEmpty === -1) { verifyCode(next.join('')); return; }
    if (clean) codeRefs.current[Math.min(i + clean.length, 5)]?.focus();
  }

  function codeKey(i, e) {
    if (e.key === 'Backspace' && !digits[i] && i > 0) codeRefs.current[i - 1]?.focus();
  }

  async function submit(e) {
    e.preventDefault();
    const em = email.trim();
    if (!checkEmail()) return;
    if (!password) {
      setError('Please enter your password.');
      setBad({ email: false, password: true });
      doShakePw();
      pwRef.current && pwRef.current.focus();
      return;
    }
    setLoading(true);
    try {
      finish(await api('/api/store/auth/admin', { email: em, password }));
    } catch (ex) {
      setError(ex.message);
      setBad({ email: false, password: true });
      doShakeForm();
      pwRef.current && pwRef.current.select();
    } finally {
      setLoading(false);
    }
  }

  const shakeCls = (on) => (on ? ' shake' : '');

  return (
    <>
      <ThemeToggle floating />
      <main className="login-shell">
        <section className="showcase" aria-hidden="true">
          <div className="showcase-glow" />
          <div className="sparkles">
            {SPARKS.map(([x, y, d, s], i) => <i key={i} style={{ '--x': x, '--y': y, '--d': d, '--s': s }} />)}
          </div>
          <div className="showcase-inner">
            <div className="gem-wrap">
              <svg className="gem-art" viewBox="0 0 200 170">
                <defs>
                  <linearGradient id="gemGold" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#FBEFC4" /><stop offset=".45" stopColor="#E2BC5C" /><stop offset="1" stopColor="#9A6B15" />
                  </linearGradient>
                  <linearGradient id="gemFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#F6E2A6" stopOpacity=".18" /><stop offset="1" stopColor="#D4A944" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path className="gem-fill" d="M50 20H150L190 65L100 160L10 65Z" fill="url(#gemFill)" />
                <g fill="none" stroke="url(#gemGold)" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
                  <path className="draw d1" pathLength="1" d="M50 20H150L190 65L100 160L10 65Z" />
                  <path className="draw d2" pathLength="1" d="M10 65H190" />
                  <path className="draw d3" pathLength="1" d="M50 20L70 65L100 20L130 65L150 20" />
                  <path className="draw d4" pathLength="1" d="M70 65L100 160L130 65" />
                  <path className="draw d5" pathLength="1" d="M30 42.5L70 65M170 42.5L130 65" />
                </g>
                <g className="glint"><path d="M150 14l2.2 6 6 2.2-6 2.2-2.2 6-2.2-6-6-2.2 6-2.2z" fill="#FFF5D6" /></g>
              </svg>
            </div>
            <p className="eyebrow">Est. Since Generations</p>
            <h1 className="brand-title"><span className="shimmer">Sairam</span> <em>Jewelers</em></h1>
            <p className="tagline">Crafted in gold. Trusted for generations.</p>
          </div>
        </section>

        <section className="auth">
          <div className="auth-card">
            <header className="auth-head">
              <img className="auth-logo" src="/img/logo.svg" alt="" width="48" height="48" />
              <div>
                <h2>Staff sign-in</h2>
                <p>Sign in to the staff console.</p>
              </div>
            </header>

            <div className="tabs" role="tablist" data-active={mode}>
              <span className="tab-indicator" aria-hidden="true" />
              <button className="tab" type="button" role="tab" aria-selected={mode === 'otp'} onClick={() => switchMode('otp')}>
                <Icon name="mail" />Email code
              </button>
              <button className="tab" type="button" role="tab" aria-selected={mode === 'admin'} onClick={() => switchMode('admin')}>
                <Icon name="lock" />Password
              </button>
            </div>

            <div className="panels">
              <section className="panel" role="tabpanel" hidden={mode !== 'otp'}>
                <div className="steps" data-step={step}>
                  <form noValidate onSubmit={requestCode} className={`step step-phone${shakeCls(shakeForm)}`}>
                    <div className="restricted">
                      <Icon name="lock" />
                      <span><strong>Staff only.</strong> We'll email a one-time code to your registered staff address.</span>
                    </div>
                    <label className="label" htmlFor="otpEmail">Staff email</label>
                    <div className={`field${bad.email ? ' invalid' : ''}${shakeCls(shakeEmail)}`}>
                      <Icon name="mail" className="field-icon" />
                      <input id="otpEmail" ref={mode === 'otp' ? emailRef : null} type="email" autoComplete="username"
                        placeholder="you@example.com" spellCheck="false" autoFocus value={email}
                        onChange={(e) => { setEmail(e.target.value); clearErr(); }} />
                    </div>
                    <p className="error-text" role="alert">{step === 'phone' ? error : ''}</p>
                    <button className={`btn btn-primary btn-block${loading ? ' loading' : ''}`} type="submit" disabled={loading} aria-busy={String(loading)}>
                      <span className="btn-label">Send code <Icon name="arrow" className="arrow" /></span>
                      <span className="spinner" aria-hidden="true" />
                    </button>
                  </form>

                  <div className={`step step-otp${shakeCls(shakeForm)}`}>
                    <button className="back-link" type="button" onClick={() => { setStep('phone'); clearErr(); }}>
                      <Icon name="chev" />Change email
                    </button>
                    <p className="otp-sub">{info}<br /><strong>{email.trim()}</strong></p>
                    <div className={`otp-wrap is-${verify}`}>
                    <div className={`otp-inputs${verify === 'bad' ? ' error' : ''}${verify === 'ok' ? ' ok' : ''}`}>
                      {digits.map((d, i) => (
                        <input key={i} ref={(el) => { codeRefs.current[i] = el; }} inputMode="numeric"
                          autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={i === 0 ? 6 : 1}
                          aria-label={`Digit ${i + 1}`} className={d ? 'filled' : ''} value={d} disabled={loading}
                          onChange={(e) => setDigit(i, e.target.value)} onKeyDown={(e) => codeKey(i, e)} />
                      ))}
                    </div>
                    <div className="otp-status" aria-live="polite">
                      {verify === 'checking' && (<><span className="otp-ring" aria-hidden="true" /><span>Verifying code…</span></>)}
                      {verify === 'ok' && (<><svg className="otp-tick" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24" /><path d="M15 27l7 7 15-16" /></svg><span>Verified! Signing you in…</span></>)}
                      {verify === 'bad' && (<><svg className="otp-cross" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24" /><path d="M18 18l16 16M34 18L18 34" /></svg><span>Invalid OTP</span></>)}
                    </div>
                    </div>
                    <p className="error-text" role="alert">{step === 'otp' ? error : ''}</p>
                    <p className="resend">
                      Didn't get it?{' '}
                      <button type="button" disabled={cooldown > 0 || loading} onClick={() => requestCode()}>
                        {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
                      </button>
                    </p>
                    <p className="spam-hint">Check your spam folder. Codes expire in 10 minutes.</p>
                  </div>
                </div>
              </section>

              <section className="panel" role="tabpanel" hidden={mode !== 'admin'}>
                <form noValidate onSubmit={submit} className={shakeCls(shakeForm).trim()}>
                  <div className="restricted">
                    <Icon name="lock" />
                    <span><strong>Trusted accounts only.</strong> Password sign-in is enabled for selected staff. Everyone else, use an email code.</span>
                  </div>

                  <label className="label" htmlFor="adminEmail">Admin email</label>
                  <div className={`field${bad.email ? ' invalid' : ''}${shakeCls(shakeEmail)}`}>
                    <Icon name="mail" className="field-icon" />
                    <input id="adminEmail" ref={mode === 'admin' ? emailRef : null} name="email" type="email" autoComplete="username"
                      placeholder="you@example.com" spellCheck="false" value={email}
                      onChange={(e) => { setEmail(e.target.value); clearErr(); }} />
                  </div>

                  <label className="label mt" htmlFor="adminPassword">Password</label>
                  <div className={`field${bad.password ? ' invalid' : ''}${shakeCls(shakePw)}`}>
                    <Icon name="lock" className="field-icon" />
                    <input id="adminPassword" ref={pwRef} name="password" type={showPw ? 'text' : 'password'}
                      autoComplete="current-password" placeholder="Enter your password" value={password}
                      onChange={(e) => { setPassword(e.target.value); clearErr(); }}
                      onKeyUp={(e) => setCaps(!!(e.getModifierState && e.getModifierState('CapsLock')))} />
                    <button className="icon-btn field-end" type="button" aria-label={showPw ? 'Hide password' : 'Show password'}
                      aria-pressed={String(showPw)} onClick={() => { setShowPw((s) => !s); pwRef.current && pwRef.current.focus(); }}>
                      <Icon name={showPw ? 'eyeOff' : 'eye'} className="eye" />
                    </button>
                  </div>
                  <p className="caps-hint" hidden={!caps}>Caps Lock is on</p>
                  <p className="error-text" role="alert">{error}</p>

                  <button className={`btn btn-primary btn-block${loading ? ' loading' : ''}`} type="submit" disabled={loading} aria-busy={String(loading)}>
                    <span className="btn-label">Sign in <Icon name="arrow" className="arrow" /></span>
                    <span className="spinner" aria-hidden="true" />
                  </button>
                </form>
              </section>
            </div>

            <div className={`success${success ? ' show' : ''}`} aria-live="assertive">
              <svg className="success-mark" viewBox="0 0 52 52"><circle cx="26" cy="26" r="24" /><path d="M15 27l7 7 15-16" /></svg>
              <h3>Welcome back</h3>
              <p>Opening your dashboard…</p>
            </div>

            <footer className="auth-foot">
              <span className="auth-badge"><Icon name="lock" />Admin access only</span>
              <div className="auth-foot-row">
                <a className="auth-link" href="/verify-report"><Icon name="shieldCheck" />Verify a certificate</a>
                <span className="auth-copy">© {new Date().getFullYear()} Sairam Jewelers</span>
              </div>
            </footer>
          </div>
        </section>
      </main>
    </>
  );
}
