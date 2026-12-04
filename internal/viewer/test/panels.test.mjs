// Cold run C1 (viewer-design task 60): with no session there is no step to select, so the
// evidence and detail panels are not shown; they appear with the first event.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { panelsHidden, syncPanels } from '../js/panels.js';
import { createState } from '../js/state.js';
import { rule } from './cssrules.mjs';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

test('no session: the panels are hidden, whether the page waits, has no server or no sample', () => {
  const s = createState();
  assert.equal(panelsHidden(s), true);
  s.waiting = true;
  assert.equal(panelsHidden(s), true);
});

test('a session on screen shows them, a sample and an opened file included', () => {
  const s = createState();
  s.sessions = [{ steps: [] }];
  assert.equal(panelsHidden(s), false);
  s.activeSessionIndex = 1;
  assert.equal(panelsHidden(s), true, 'an index that points at nothing is no session');
});

test('syncPanels hides and shows the one wrapper by its hidden attribute', () => {
  const columns = { hidden: false };
  const doc = { getElementById: (id) => (id === 'columns' ? columns : null) };
  const s = createState();
  syncPanels(doc, s);
  assert.equal(columns.hidden, true);
  s.waiting = false;
  s.sessions = [{ steps: [] }];
  syncPanels(doc, s);
  assert.equal(columns.hidden, false, 'the first event brings them back');
  syncPanels({ getElementById: () => null }, s); // no wrapper: nothing to do, nothing thrown
});

test('the page has the wrapper, the stylesheet lets hidden win over display:grid, and renderAll syncs it', () => {
  assert.match(read('index.html'), /<div id="columns" class="columns">/);
  assert.match(rule('.columns[hidden]') ?? '', /display:\s*none/);
  assert.match(read('js/app.js'), /syncPanels\(document, state\)/);
});
