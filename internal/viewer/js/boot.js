// A classic script (not a module), loaded with defer before the module graph. If a module
// fails to load, nothing in js/app.js runs and the page would be a header over a blank page.
//  - When the module script element fires `error`, the page is reloaded once (a failed module
//    fetch is usually transient; sessionStorage remembers it for this tab). If that reload was
//    already used, or sessionStorage is unusable, the note shows at once.
//  - Otherwise the note shows after 15 seconds, unless app.js has marked <html> with
//    data-telltale-started (read when the timer fires). app.js removes the note if it starts late.
(function () {
  var message = 'The viewer did not start. Reload the page.';
  var reloadKey = 'telltale-reloaded';
  var shown = false;

  function showNote() {
    if (document.documentElement.hasAttribute('data-telltale-started')) return;
    var main = document.querySelector('main');
    if (!main || shown) return;
    shown = true;
    var loading = document.getElementById('loading');
    if (loading) loading.hidden = true;
    var note = document.createElement('p');
    note.className = 'start-failed';
    note.setAttribute('role', 'alert');
    note.textContent = message;
    main.prepend(note);
  }

  function reloadOnce() {
    try {
      if (sessionStorage.getItem(reloadKey)) return false;
      sessionStorage.setItem(reloadKey, '1');
    } catch (e) {
      return false;
    }
    location.reload();
    return true;
  }

  var script = document.getElementById('app-module');
  if (script) {
    script.addEventListener('error', function () {
      if (!reloadOnce()) showNote();
    });
  }
  setTimeout(showNote, 15000);
})();
