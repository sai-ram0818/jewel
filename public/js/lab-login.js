/* Lab sign-in. */
(function () {
  'use strict';
  var form = document.getElementById('loginForm');
  var errorBox = document.getElementById('authError');
  var submit = document.getElementById('submitBtn');
  var pass = document.getElementById('password');

  document.getElementById('togglePass').onclick = function () {
    var showing = pass.type === 'text';
    pass.type = showing ? 'password' : 'text';
    this.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    pass.focus();
  };

  function fail(message, field) {
    errorBox.textContent = message;
    errorBox.hidden = false;
    SJ.shake(document.querySelector('.auth-card'));
    if (field) { field.classList.add('invalid'); field.querySelector('input').focus(); }
  }

  form.addEventListener('input', function () {
    errorBox.hidden = true;
    document.querySelectorAll('.field.invalid').forEach(function (f) { f.classList.remove('invalid'); });
  });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    errorBox.hidden = true;

    var username = document.getElementById('username').value.trim();
    var password = pass.value;
    if (!username) return fail('Enter your username.', document.getElementById('userField'));
    if (!password) return fail('Enter your password.', document.getElementById('passField'));

    SJ.setLoading(submit, true);
    try {
      await SJ.api('/api/auth/login', { username: username, password: password });
      var next = new URLSearchParams(location.search).get('next');
      location.href = next && next.charAt(0) === '/' ? next : '/lab';
    } catch (err) {
      SJ.setLoading(submit, false);
      fail(err.message || 'Could not sign you in.', document.getElementById('passField'));
    }
    return undefined;
  });
})();
