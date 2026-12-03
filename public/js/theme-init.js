/* Runs before paint so there is no flash of the wrong theme. */
(function () {
  var t = null;
  try { t = localStorage.getItem('sj-theme'); } catch (e) {}
  if (t !== 'light' && t !== 'dark') t = 'dark';   /* the house style is gold & green on near-black */
  document.documentElement.setAttribute('data-theme', t);
})();
