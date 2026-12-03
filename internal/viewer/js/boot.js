// A classic script (not a module), loaded with defer before the module graph. If a module
// fails to load, nothing in js/app.js runs and the page would be a header over a blank page.
// Four seconds after the page loads, this script says so unless app.js has marked <html>
// with data-telltale-started. It reads the mark when the timer fires.
(function () {
  var message = 'The viewer did not start. Reload the page.';
  setTimeout(function () {
    if (document.documentElement.hasAttribute('data-telltale-started')) return;
    var loading = document.getElementById('loading');
    if (loading) loading.hidden = true;
    var main = document.querySelector('main');
    if (!main) return;
    var note = document.createElement('p');
    note.className = 'start-failed';
    note.setAttribute('role', 'alert');
    note.textContent = message;
    main.prepend(note);
  }, 4000);
})();
