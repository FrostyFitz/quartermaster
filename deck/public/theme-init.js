// Applies the saved theme before first paint so there is no flash. It is a separate
// file because the deck's content security policy does not allow inline scripts.
(function () {
  var pref = 'system';
  try { pref = localStorage.getItem('qm-deck-theme') || 'system'; } catch (e) {}
  var dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  var el = document.documentElement;
  el.setAttribute('data-theme', dark ? 'dark' : 'light');
  el.setAttribute('data-mode', dark ? 'dark' : 'light');
})();
