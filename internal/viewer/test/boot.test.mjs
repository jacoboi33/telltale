// js/boot.js is a classic script (no modules) loaded with defer. When the module graph fails
// to load, it is the only thing left to tell the visitor.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(fileURLToPath(new URL(p, root)), 'utf8');
const boot = read('js/boot.js');
const html = read('index.html');
const app = read('js/app.js');

const MESSAGE = 'The viewer did not start. Reload the page.';

// A page with just enough DOM for boot.js: <html>, <main> with a loading line.
function page({ started = false } = {}) {
  const attrs = new Set(started ? ['data-telltale-started'] : []);
  const made = [];
  const loading = { hidden: false };
  const main = {
    children: [],
    prepend(...nodes) {
      this.children.unshift(...nodes);
    },
  };
  const document = {
    documentElement: { hasAttribute: (n) => attrs.has(n) },
    getElementById: (id) => (id === 'loading' ? loading : null),
    querySelector: (sel) => (sel === 'main' ? main : null),
    createElement: (tag) => {
      const e = { tag, className: '', textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
      made.push(e);
      return e;
    },
  };
  const timers = [];
  const context = vm.createContext({ document, setTimeout: (fn, ms) => timers.push({ fn, ms }) });
  return { document, main, loading, made, timers, context, attrs };
}

test('boot.js is a classic script: it parses as one and has no import or export', () => {
  assert.doesNotThrow(() => new vm.Script(boot));
  assert.doesNotMatch(boot, /^\s*(?:import|export)\b/m);
});

test('it starts one timer of 4 seconds and does nothing before it fires', () => {
  const p = page();
  vm.runInContext(boot, p.context);
  assert.equal(p.timers.length, 1);
  assert.equal(p.timers[0].ms, 4000);
  assert.equal(p.main.children.length, 0);
});

test('after 4 seconds without the started mark the main area says the viewer did not start', () => {
  const p = page();
  vm.runInContext(boot, p.context);
  p.timers[0].fn();
  assert.equal(p.main.children.length, 1);
  const note = p.main.children[0];
  assert.equal(note.textContent, MESSAGE);
  assert.equal(note.attrs.role, 'alert');
  assert.equal(p.loading.hidden, true, 'the loading line goes away');
});

test('when the app has marked itself started, nothing is shown', () => {
  const p = page({ started: true });
  vm.runInContext(boot, p.context);
  p.timers[0].fn();
  assert.equal(p.main.children.length, 0);
  assert.equal(p.loading.hidden, false);
});

test('the mark is read when the timer fires, not when the script runs', () => {
  const p = page();
  vm.runInContext(boot, p.context);
  p.attrs.add('data-telltale-started');
  p.timers[0].fn();
  assert.equal(p.main.children.length, 0);
});

test('the page loads boot.js with defer and as a classic script, then the module', () => {
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  assert.deepEqual(scripts, ['<script defer src="js/boot.js">', '<script type="module" src="js/app.js">']);
  assert.match(html, /script-src 'self'/);
  assert.doesNotMatch(html, /script-src[^;]*'unsafe-inline'/);
});

test('the page shows a quiet loading line until the first render', () => {
  assert.match(html, /<p id="loading" class="loading-line">Loading the session\.\.\.<\/p>/);
  assert.match(app, /data-telltale-started/, 'the app marks itself started');
  assert.match(app, /getElementById\('loading'\)/, 'the app hides the line at its first render');
});

test('the failure note has a style that uses tokens', () => {
  const css = read('styles.css');
  assert.match(css, /\.loading-line\s*\{[^}]*color:\s*var\(--muted\)/);
  assert.match(css, /\.start-failed\s*\{[^}]*var\(--red\)/);
});
