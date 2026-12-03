// js/boot.js is a classic script (no modules) loaded with defer. When the module graph fails
// to load, it is the only thing left to tell the visitor.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { clearStartNote } from '../js/errors.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(fileURLToPath(new URL(p, root)), 'utf8');
const boot = read('js/boot.js');
const html = read('index.html');
const app = read('js/app.js');

const MESSAGE = 'The viewer did not start. Reload the page.';

// A page with just enough DOM for boot.js: <html>, <main> with a loading line, the module
// script element, sessionStorage and location.reload.
function page({ started = false, storage = 'works', reloaded = false } = {}) {
  const attrs = new Set(started ? ['data-telltale-started'] : []);
  const made = [];
  const loading = { hidden: false };
  const listeners = {};
  const script = { addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); } };
  const main = {
    children: [],
    prepend(...nodes) {
      this.children.unshift(...nodes);
    },
  };
  const document = {
    documentElement: { hasAttribute: (n) => attrs.has(n) },
    getElementById: (id) => (id === 'loading' ? loading : id === 'app-module' ? script : null),
    querySelector: (sel) => (sel === 'main' ? main : null),
    createElement: (tag) => {
      const e = { tag, className: '', textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
      made.push(e);
      return e;
    },
  };
  const store = new Map(reloaded ? [['telltale-reloaded', '1']] : []);
  const sessionStorage = storage === 'throws'
    ? { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }
    : { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const location = { reloads: 0, reload() { this.reloads++; } };
  const timers = [];
  const context = vm.createContext({ document, sessionStorage, location, setTimeout: (fn, ms) => timers.push({ fn, ms }) });
  const fire = (type) => (listeners[type] ?? []).forEach((fn) => fn({ type }));
  return { document, main, loading, made, timers, context, attrs, listeners, store, location, fire };
}

test('boot.js is a classic script: it parses as one and has no import or export', () => {
  assert.doesNotThrow(() => new vm.Script(boot));
  assert.doesNotMatch(boot, /^\s*(?:import|export)\b/m);
});

test('it starts one timer of 15 seconds and listens for the module script error, and shows nothing yet', () => {
  const p = page();
  vm.runInContext(boot, p.context);
  assert.equal(p.timers.length, 1);
  assert.equal(p.timers[0].ms, 15000);
  assert.equal(p.listeners.error.length, 1);
  assert.equal(p.main.children.length, 0);
  assert.equal(p.location.reloads, 0);
});

test('after 15 seconds without the started mark the main area says the viewer did not start', () => {
  const p = page();
  vm.runInContext(boot, p.context);
  p.timers[0].fn();
  assert.equal(p.main.children.length, 1);
  const note = p.main.children[0];
  assert.equal(note.textContent, MESSAGE);
  assert.equal(note.className, 'start-failed');
  assert.equal(note.attrs.role, 'alert');
  assert.equal(p.loading.hidden, true, 'the loading line goes away');
  assert.equal(p.location.reloads, 0, 'a slow start is not reloaded');
});

test('when the app has marked itself started, the timer shows nothing', () => {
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

test('a module load error the first time reloads the page once and shows no note', () => {
  const p = page();
  vm.runInContext(boot, p.context);
  p.fire('error');
  assert.equal(p.location.reloads, 1);
  assert.equal(p.store.get('telltale-reloaded'), '1');
  assert.equal(p.main.children.length, 0);
});

test('a module load error after that reload shows the note at once and does not reload again', () => {
  const p = page({ reloaded: true });
  vm.runInContext(boot, p.context);
  p.fire('error');
  assert.equal(p.location.reloads, 0);
  assert.equal(p.main.children.length, 1);
  assert.equal(p.main.children[0].textContent, MESSAGE);
  assert.equal(p.loading.hidden, true);
});

test('with sessionStorage unusable a load error shows the note and never reloads', () => {
  const p = page({ storage: 'throws' });
  vm.runInContext(boot, p.context);
  p.fire('error');
  assert.equal(p.location.reloads, 0);
  assert.equal(p.main.children.length, 1);
});

test('an error and then the timer give one note, not two', () => {
  const p = page({ reloaded: true });
  vm.runInContext(boot, p.context);
  p.fire('error');
  p.timers[0].fn();
  assert.equal(p.main.children.length, 1);
});

test('a page without the module script element still gets the timer', () => {
  const p = page();
  p.document.getElementById = (id) => (id === 'loading' ? p.loading : null);
  vm.runInContext(boot, p.context);
  assert.equal(p.timers.length, 1);
});

test('clearStartNote removes every start-failed note and nothing else', () => {
  const removed = [];
  const note = (name) => ({ remove: () => removed.push(name) });
  const doc = { querySelectorAll: (sel) => (sel === '.start-failed' ? [note('a'), note('b')] : []) };
  clearStartNote(doc);
  assert.deepEqual(removed, ['a', 'b']);
  assert.doesNotThrow(() => clearStartNote({ querySelectorAll: () => [] }));
});

test('app.js removes the note when it starts', () => {
  assert.match(app, /import \{[^}]*clearStartNote[^}]*\} from '\.\/errors\.js'/);
  const start = app.slice(app.indexOf('async function start()'));
  assert.match(start, /clearStartNote\(document\)/);
  assert.ok(start.indexOf('clearStartNote(document)') < start.indexOf('data-telltale-started') + 200);
});

test('the page loads boot.js with defer and as a classic script, then the module', () => {
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  assert.deepEqual(scripts, ['<script defer src="js/boot.js">', '<script type="module" id="app-module" src="js/app.js">']);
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
