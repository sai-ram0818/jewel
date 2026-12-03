/* Staff sign-in: admin email + password. There is no customer login. */
(function () {
  'use strict';
  const { api, setLoading, shake } = window.SJ;
  const $ = (s) => document.querySelector(s);

  $('#year').textContent = new Date().getFullYear();

  /* ------------------------------------------------- show / hide password */
  const pw = $('#adminPassword');
  const EYE_OPEN = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A9.7 9.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.9 8.3 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';

  $('#togglePw').addEventListener('click', (e) => {
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    const b = e.currentTarget;
    b.setAttribute('aria-pressed', String(show));
    b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    b.innerHTML = show ? EYE_OFF : EYE_OPEN;
    pw.focus();
  });

  pw.addEventListener('keyup', (e) => {
    $('#capsHint').hidden = !(e.getModifierState && e.getModifierState('CapsLock'));
  });

  ['#adminEmail', '#adminPassword'].forEach((s) => $(s).addEventListener('input', () => {
    $('#adminError').textContent = '';
    $('#emailField').classList.remove('invalid');
    $('#passwordField').classList.remove('invalid');
  }));

  /* ------------------------------------------------------------ submit */
  $('#adminForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#adminEmail').value.trim();
    const password = pw.value;
    const err = $('#adminError');

    if (!/^\S+@\S+\.\S+$/.test(email)) {
      err.textContent = 'Please enter a valid email address.';
      $('#emailField').classList.add('invalid');
      shake($('#emailField'));
      $('#adminEmail').focus();
      return;
    }
    if (!password) {
      err.textContent = 'Please enter your password.';
      $('#passwordField').classList.add('invalid');
      shake($('#passwordField'));
      pw.focus();
      return;
    }

    const btn = $('#adminBtn');
    setLoading(btn, true);
    try {
      await api('/api/store/auth/admin', { email, password });
      $('#successTitle').textContent = 'Welcome back';
      $('#success').classList.add('show');
      setTimeout(() => { window.location.href = '/dashboard'; }, 900);
    } catch (ex) {
      err.textContent = ex.message;
      $('#passwordField').classList.add('invalid');
      shake($('#adminForm'));
      pw.select();
    } finally {
      setLoading(btn, false);
    }
  });
})();
