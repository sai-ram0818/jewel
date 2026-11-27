/* Login page: customer phone OTP (Firebase or demo) + admin email/password. */
const { api, toast, setLoading, shake, esc } = window.SJ;
const { normalizePhone } = window.SJPhone;
const { normalizeEmail } = window.SJEmail;
const $ = (s) => document.querySelector(s);

const FIREBASE_VERSION = '13.4.0';

let cfg = { loginMethod: 'email', otpMode: 'demo', defaultCountryCode: '91', resendSeconds: 30 };
let fb = null;            // { auth, mods }
let recaptcha = null;
let confirmation = null;  // Firebase ConfirmationResult
let current = null;       // { target, display, raw, requestId }
let resendTimer = null;
let verifying = false;
let fbLoading = null;

$('#year').textContent = new Date().getFullYear();

/* ------------------------------------------------------------ bootstrap */
(async function init() {
  try { cfg = await api('/api/config'); } catch (e) { /* stay in demo defaults */ }
  applyMethod();
  renderMode();
  if (cfg.otpMode === 'firebase') loadFirebase().catch(() => {});
  setTimeout(() => $('#phone').focus({ preventScroll: true }), 350);
})();

function renderMode() {
  const pill = $('#modePill');
  if (cfg.otpMode === 'firebase') {
    pill.className = 'mode live';
    const left = Math.max(0, (cfg.dailyOtpLimit ?? 10) - (cfg.otpUsedToday ?? 0));
    $('#modeText').textContent = `Secure OTP · ${left} of ${cfg.dailyOtpLimit} left today`;
    pill.title = 'OTP delivered by Firebase Authentication';
  } else if (cfg.otpMode === 'resend') {
    pill.className = 'mode live';
    $('#modeText').textContent = 'Secure email OTP';
    pill.title = 'Sign-in codes are emailed via Resend';
  } else {
    pill.className = 'mode demo';
    $('#modeText').textContent = 'Demo OTP mode';
    pill.title = 'Firebase keys not set. Codes are shown on screen.';
  }
}

/* Customer sign-in can be by email (Resend) or phone (Firebase), decided by config.json. */
const isEmail = () => cfg.loginMethod !== 'phone';
function normalizeTarget(v) {
  return isEmail() ? normalizeEmail(v) : normalizePhone(v, cfg.defaultCountryCode);
}
function applyMethod() {
  if (!isEmail()) return; // the HTML is phone-first already
  const input = $('#phone');
  input.type = 'email';
  input.inputMode = 'email';
  input.autocomplete = 'email';
  input.placeholder = 'you@example.com';
  input.maxLength = 254;
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'off');
  $('#idLabel').textContent = 'Email address';
  $('#idIcon').innerHTML = '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 6.5 8.5 6 8.5-6"/>';
  $('#custTabIcon').innerHTML = '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 6.5 8.5 6 8.5-6"/>';
  $('#phoneHint').textContent = 'Type it however you like: capitals and extra spaces are fine.';
  DEFAULT_HINT = $('#phoneHint').textContent;
  $('#fineprint').textContent = "We'll email you a 6-digit code. It expires in 5 minutes.";
  $('#otpLead').textContent = 'Enter the 6-digit code we emailed to';
  $('#spamHint').hidden = false;
  COPY.customer[1] = 'Sign in with your email to continue.';
  if (tabsEl.dataset.active === 'customer') $('#authSub').textContent = COPY.customer[1];
}

function loadFirebase() {
  if (fbLoading) return fbLoading;
  fbLoading = (async () => {
    const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
    const [appMod, authMod] = await Promise.all([import(`${base}/firebase-app.js`), import(`${base}/firebase-auth.js`)]);
    const app = appMod.initializeApp(cfg.firebase);
    const auth = authMod.getAuth(app);
    auth.useDeviceLanguage();
    fb = { auth, mods: authMod };
    return fb;
  })();
  fbLoading.catch((err) => {
    fbLoading = null;
    console.error('Firebase load failed', err);
  });
  return fbLoading;
}

function getRecaptcha() {
  if (!recaptcha) recaptcha = new fb.mods.RecaptchaVerifier(fb.auth, 'recaptcha-container', { size: 'invisible' });
  return recaptcha;
}
function resetRecaptcha() {
  try { recaptcha && recaptcha.clear(); } catch (e) {}
  recaptcha = null;
  const old = $('#recaptcha-container');
  const fresh = document.createElement('div');
  fresh.id = 'recaptcha-container';
  old.replaceWith(fresh);
}

function firebaseMessage(err) {
  const code = (err && err.code) || '';
  const map = {
    'auth/invalid-phone-number': 'That phone number is not valid. Please check it.',
    'auth/missing-phone-number': 'Please enter your mobile number.',
    'auth/too-many-requests': 'Too many attempts from this device. Please try again later.',
    'auth/quota-exceeded': "Today's SMS quota is used up. Please try again tomorrow.",
    'auth/invalid-verification-code': 'That code is incorrect. Please check and try again.',
    'auth/code-expired': 'This code has expired. Please request a new one.',
    'auth/captcha-check-failed': 'Security check failed. Please try again.',
    'auth/network-request-failed': 'Network error. Check your connection and try again.',
    'auth/billing-not-enabled': 'SMS sending is not enabled on this Firebase project yet (billing required). Use a Firebase test number for now.',
    'auth/operation-not-allowed': 'Firebase refused to send an SMS to this number. Check that Phone is enabled and saved, and that India is allowed under the SMS region policy.',
    'auth/unauthorized-domain': 'This website domain is not authorised in Firebase. Add it under Authentication → Settings → Authorized domains.',
    'auth/configuration-not-found': 'Phone sign-in is not set up in Firebase yet. Open Firebase console → Authentication → Get started, then enable Phone.',
    'auth/admin-restricted-operation': 'Firebase has restricted this sign-in method for the project. Check Authentication → Settings → User actions.',
    'auth/invalid-app-credential': 'Security check failed. Please refresh the page and try again.',
  };
  const msg = map[code] || (err && err.message ? err.message.replace(/^Firebase:\s*/, '') : 'Could not send the code. Please try again.');
  return code ? `${msg} (${code})` : msg;
}

/* ----------------------------------------------------------------- tabs */
const tabsEl = $('.tabs');
const tabs = [...document.querySelectorAll('.tab')];
const COPY = {
  customer: ['Welcome back', 'Sign in with your mobile number to continue.'],
  admin: ['Admin sign in', 'Use your authorised store email and password.'],
};

function switchTab(name, focus = true) {
  if (tabsEl.dataset.active === name) return;
  tabsEl.dataset.active = name;
  tabs.forEach((t) => {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== 'panel-' + name; });
  $('#authTitle').textContent = COPY[name][0];
  $('#authSub').textContent = COPY[name][1];
  if (focus) {
    setTimeout(() => {
      if (name === 'admin') $('#adminEmail').focus();
      else if ($('.steps').dataset.step === 'otp') otpBoxes[0].focus();
      else $('#phone').focus();
    }, 60);
  }
}
tabs.forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));
tabsEl.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    const next = tabsEl.dataset.active === 'customer' ? 'admin' : 'customer';
    switchTab(next);
    $('#tab-' + next).focus();
  }
});

/* ---------------------------------------------------------- phone step */
const phoneInput = $('#phone');
const phoneField = $('#phoneField');
const phoneHint = $('#phoneHint');
let DEFAULT_HINT = phoneHint.textContent;

phoneInput.addEventListener('input', () => {
  const v = phoneInput.value;
  phoneField.classList.remove('invalid');
  const digits = v.replace(/\D/g, '');
  if (isEmail() ? !v.trim() : !digits) {
    phoneField.classList.remove('valid');
    phoneHint.className = 'hint';
    phoneHint.textContent = DEFAULT_HINT;
    return;
  }
  const n = normalizeTarget(v);
  if (n.ok && n.suggestion) {
    phoneField.classList.add('valid');
    phoneHint.className = 'hint';
    phoneHint.innerHTML = `Did you mean <button type="button" class="suggest">${esc(n.suggestion)}</button>?`;
    phoneHint.querySelector('.suggest').onclick = () => {
      phoneInput.value = n.suggestion;
      phoneInput.dispatchEvent(new Event('input'));
      phoneInput.focus();
    };
  } else if (n.ok) {
    phoneField.classList.add('valid');
    phoneHint.className = 'hint ok';
    phoneHint.innerHTML = `We'll send the code to <strong>${esc(n.display)}</strong>`;
  } else {
    phoneField.classList.remove('valid');
    phoneHint.className = 'hint';
    if (isEmail()) phoneHint.textContent = v.includes('@') ? n.error : 'Keep typing…';
    else phoneHint.textContent = digits.length < 10 ? `Keep going: ${digits.length} of 10 digits` : n.error;
  }
});

$('#phoneForm').addEventListener('submit', (e) => {
  e.preventDefault();
  sendOtp(false);
});

async function sendOtp(isResend) {
  const raw = isResend && current ? current.raw : phoneInput.value;
  const n = normalizeTarget(raw);
  if (!n.ok) {
    phoneField.classList.add('invalid');
    phoneHint.className = 'hint err';
    phoneHint.textContent = n.error;
    shake(phoneField);
    phoneInput.focus();
    return;
  }

  const btn = isResend ? $('#resendBtn') : $('#sendOtpBtn');
  setLoading(btn, true);
  try {
    if (cfg.otpMode === 'firebase' && !fb) {
      try { await loadFirebase(); } catch (e) { throw new Error('Could not load the secure sign-in service. Check your internet connection.'); }
    }
    const r = await api('/api/otp/request', isEmail() ? { email: raw } : { phone: raw });
    current = { target: r.target, display: r.display, raw, requestId: r.requestId };
    cfg.otpUsedToday = r.otpUsedToday;

    if (r.mode === 'firebase') {
      try {
        confirmation = await fb.mods.signInWithPhoneNumber(fb.auth, r.phone, getRecaptcha());
      } catch (err) {
        console.error(err);
        resetRecaptcha();
        api('/api/otp/failed', { requestId: r.requestId }).catch(() => {});
        throw new Error(firebaseMessage(err));
      }
      toast(`Code sent to ${r.display}`, 'success', { title: 'OTP sent' });
    } else if (r.mode === 'resend') {
      toast(`Check your inbox at ${r.display}`, 'success', { title: 'Code emailed' });
    } else if (r.devCode) {
      toast(`<span class="code">${esc(r.devCode)}</span>`, 'info', {
        title: 'Demo mode: your OTP', html: true, icon: 'key', duration: 15000,
        action: { label: 'Autofill', onClick: () => fillOtp(0, r.devCode) },
      });
    }
    renderMode();
    goToOtp();
    startResendTimer(cfg.resendSeconds || 30);
  } catch (err) {
    toast(err.message, 'error', { title: "Couldn't send code" });
    if (!isResend) shake(phoneField);
    if (err.data && err.data.retryAfter && isResend) startResendTimer(err.data.retryAfter);
  } finally {
    setLoading(btn, false);
    if (isResend && resendTimer) btn.disabled = true;
  }
}

function goToOtp() {
  $('#otpPhone').textContent = current.display;
  clearOtp();
  $('.steps').dataset.step = 'otp';
  setTimeout(() => otpBoxes[0].focus(), 120);
}

$('#changeNumber').addEventListener('click', () => {
  $('.steps').dataset.step = 'phone';
  stopResendTimer();
  confirmation = null;
  setTimeout(() => { phoneInput.focus(); phoneInput.select(); }, 120);
});

/* ------------------------------------------------------------ otp step */
const otpWrap = $('#otpInputs');
const otpBoxes = [...otpWrap.querySelectorAll('input')];
const otpError = $('#otpError');

function otpValue() { return otpBoxes.map((b) => b.value).join(''); }
function clearOtp() {
  otpBoxes.forEach((b) => { b.value = ''; b.classList.remove('filled'); });
  otpWrap.classList.remove('error', 'ok');
  otpError.textContent = '';
}
function fillOtp(start, digits) {
  digits = String(digits).replace(/\D/g, '');
  for (let k = 0; k < digits.length && start + k < 6; k++) otpBoxes[start + k].value = digits[k];
  otpBoxes[Math.min(start + digits.length, 5)].focus();
  onOtpChange();
}
function onOtpChange() {
  otpWrap.classList.remove('error');
  otpError.textContent = '';
  otpBoxes.forEach((b) => b.classList.toggle('filled', !!b.value));
  if (otpValue().length === 6) verifyOtp();
}

otpBoxes.forEach((box, i) => {
  box.addEventListener('input', () => {
    const v = box.value.replace(/\D/g, '');
    if (v.length > 1) { box.value = ''; fillOtp(i, v); return; }
    box.value = v;
    if (v && i < 5) otpBoxes[i + 1].focus();
    onOtpChange();
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' && !box.value && i > 0) {
      e.preventDefault();
      otpBoxes[i - 1].value = '';
      otpBoxes[i - 1].focus();
      onOtpChange();
    } else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); otpBoxes[i - 1].focus(); }
    else if (e.key === 'ArrowRight' && i < 5) { e.preventDefault(); otpBoxes[i + 1].focus(); }
  });
  box.addEventListener('paste', (e) => {
    e.preventDefault();
    fillOtp(i, (e.clipboardData || window.clipboardData).getData('text'));
  });
  box.addEventListener('focus', () => setTimeout(() => box.select(), 0));
});

$('#otpForm').addEventListener('submit', (e) => { e.preventDefault(); verifyOtp(); });

async function verifyOtp() {
  if (verifying) return;
  const code = otpValue();
  if (code.length < 6) {
    otpError.textContent = 'Please enter all 6 digits.';
    shake(otpWrap);
    otpBoxes[code.length].focus();
    return;
  }
  verifying = true;
  const btn = $('#verifyBtn');
  setLoading(btn, true);
  try {
    if (cfg.otpMode === 'firebase') {
      if (!confirmation) throw new Error('Please request a new code.');
      let cred;
      try { cred = await confirmation.confirm(code); } catch (err) { throw new Error(firebaseMessage(err)); }
      const idToken = await cred.user.getIdToken();
      await api('/api/auth/firebase', { idToken, requestId: current.requestId, raw: current.raw });
    } else {
      await api('/api/auth/otp/verify', { [isEmail() ? 'email' : 'phone']: current.target, code, raw: current.raw });
    }
    otpWrap.classList.add('ok');
    stopResendTimer();
    showSuccess('Verified');
  } catch (err) {
    otpWrap.classList.add('error');
    otpError.textContent = err.message;
    shake(otpWrap);
    setTimeout(() => { clearOtp(); otpError.textContent = err.message; otpBoxes[0].focus(); }, 650);
  } finally {
    verifying = false;
    setLoading(btn, false);
  }
}

function startResendTimer(seconds) {
  stopResendTimer();
  const btn = $('#resendBtn');
  let left = seconds;
  btn.disabled = true;
  btn.innerHTML = `Resend in <span id="resendTimer">${left}</span>s`;
  resendTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      stopResendTimer();
      btn.disabled = false;
      btn.textContent = 'Resend code';
    } else {
      $('#resendTimer').textContent = left;
    }
  }, 1000);
}
function stopResendTimer() { clearInterval(resendTimer); resendTimer = null; }
$('#resendBtn').addEventListener('click', () => { clearOtp(); sendOtp(true); });

/* ---------------------------------------------------------------- admin */
const pw = $('#adminPassword');
$('#togglePw').addEventListener('click', (e) => {
  const show = pw.type === 'password';
  pw.type = show ? 'text' : 'password';
  e.currentTarget.setAttribute('aria-pressed', String(show));
  e.currentTarget.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  e.currentTarget.innerHTML = show
    ? '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A9.7 9.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.9 8.3 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  pw.focus();
});
pw.addEventListener('keyup', (e) => { $('#capsHint').hidden = !(e.getModifierState && e.getModifierState('CapsLock')); });
['#adminEmail', '#adminPassword'].forEach((s) => $(s).addEventListener('input', () => {
  $('#adminError').textContent = '';
  $('#emailField').classList.remove('invalid');
  $('#passwordField').classList.remove('invalid');
}));

$('#adminForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#adminEmail').value.trim();
  const password = pw.value;
  const err = $('#adminError');
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    err.textContent = 'Please enter a valid email address.';
    $('#emailField').classList.add('invalid'); shake($('#emailField')); $('#adminEmail').focus();
    return;
  }
  if (!password) {
    err.textContent = 'Please enter your password.';
    $('#passwordField').classList.add('invalid'); shake($('#passwordField')); pw.focus();
    return;
  }
  const btn = $('#adminBtn');
  setLoading(btn, true);
  try {
    await api('/api/auth/admin', { email, password });
    showSuccess('Welcome, admin');
  } catch (ex) {
    err.textContent = ex.message;
    $('#passwordField').classList.add('invalid');
    shake($('#adminForm'));
    pw.select();
  } finally {
    setLoading(btn, false);
  }
});

/* -------------------------------------------------------------- success */
function showSuccess(title) {
  $('#successTitle').textContent = title;
  $('#success').classList.add('show');
  setTimeout(() => { window.location.href = '/dashboard'; }, 1100);
}
