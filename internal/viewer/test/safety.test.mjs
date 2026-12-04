import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const path = (p) => fileURLToPath(new URL(p, root));

const RULES = [
  ['innerHTML', /innerHTML/],
  ['outerHTML', /outerHTML/],
  ['insertAdjacentHTML', /insertAdjacentHTML/],
  ['document.write', /document\s*\.\s*write/],
  ['eval(', /\beval\s*\(/],
  ['new Function', /\bnew\s+Function\b/],
  ['string setTimeout/setInterval', /\bset(?:Timeout|Interval)\s*\(\s*(?:['"`]|String\b)/],
  ['fetch with absolute http URL', /\bfetch\s*\(\s*['"`]https?:/i],
  ['unsafe-inline', /unsafe-inline/],
  ['style attribute', /\bstyle\s*=/i],
  ['style block', /<style\b/i],
];

/** Names of the safety rules that `text` breaks. */
function violations(text) {
  return RULES.filter(([, re]) => re.test(text)).map(([name]) => name);
}

test('the checker flags each forbidden construct', () => {
  const bad = {
    innerHTML: 'el.innerHTML = x;',
    outerHTML: 'el.outerHTML = x;',
    insertAdjacentHTML: "el.insertAdjacentHTML('beforeend', x);",
    'document.write': 'document.write(x);',
    'eval(': 'eval (code);',
    'new Function': 'new Function("return 1");',
    'string setTimeout/setInterval': "setTimeout('go()', 10);",
    'fetch with absolute http URL': "fetch('https://example.com/x');",
    'unsafe-inline': "style-src 'unsafe-inline'",
    'style attribute': '<p style="color:red">',
    'style block': '<style>p{}</style>',
  };
  for (const [name, text] of Object.entries(bad)) {
    assert.ok(violations(text).includes(name), `${name} not flagged in: ${text}`);
  }
});

test('the checker accepts the allowed forms', () => {
  const ok = [
    'el.textContent = x;',
    'setTimeout(() => go(), 10);',
    'setTimeout(go, 10);',
    "fetch('sample/index.json');",
    'fetch(url);',
    'el.setAttribute("class", "a");',
    'el.classList.add("a");',
  ];
  for (const text of ok) assert.deepEqual(violations(text), [], text);
});

// A person reads step numbers. A seq in a string that is shown is a bug; `detail.js` may name
// one inside the "Record details" disclosure, which is the only place for it.
const SEQ_TEXT = /['"`][^'"`\n]*\bseq\s*(?:\$\{|\d|:)/;

test('the seq check flags a shown seq and accepts a plain code use', () => {
  for (const bad of ['`seq ${n}`', "'seq 5'", '"seq: " + n', '`Evidence: seq ${q}`']) assert.match(bad, SEQ_TEXT, bad);
  for (const ok of ['const seq = 5;', 'e.seq === 5', 'map.get(seq)', "`step ${n}`", 'seqs.includes(5)', 'const x = { seq, stepIndex };']) assert.doesNotMatch(ok, SEQ_TEXT, ok);
});

const jsDir = path('js/');
const files = [
  ...readdirSync(jsDir).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`),
  'index.html',
];

test('the scan covers the shipped viewer files', () => {
  assert.ok(files.length > 10, `only ${files.length} files found`);
  for (const f of ['index.html', 'js/app.js', 'js/detail.js', 'js/trace.js']) {
    assert.ok(files.includes(f), `${f} not scanned`);
  }
});

for (const f of files) {
  test(`${f} has no unsafe constructs`, () => {
    assert.deepEqual(violations(readFileSync(path(f), 'utf8')), []);
  });
}

test('docs/viewer-checklist.md covers every required area', () => {
  const doc = readFileSync(path('../../docs/viewer-checklist.md'), 'utf8');
  const topics = [
    /1280 px/, /390 px/, /Keyboard/, /legend/, /[Rr]educed motion/, /greyscale/,
    /Content-Security-Policy/, /sample\/index\.json/, /No session loaded/,
    /not valid JSON/, /not a Tell-Tale session file/, /Unsupported session file version/,
    /no events/, /out of order/, /not sanitized/, /seq 5/, /seq 10/, /seq 13/,
    /session picker/i, /Firefox/, /Chrome/, /Safari/, /`file:`/,
    /1400 px/, /1320 px/, /key hint line/, /favicon\.svg/, /Open a session file/,
    /drop veil/, /stepper/, /exit unavailable/, /TelltaleGuard/, /Copy/,
    /footer note/, /glow/, /ripple/, /greyscale/,
  ];
  for (const re of topics) assert.match(doc, re);
});

// `validate.js` is excluded: its error messages describe a broken file by its own records
// ("events[1] has seq 1 after seq 2"), and Requirement 10.8 keeps those messages as they were.
for (const f of files.filter((x) => x.startsWith('js/') && x !== 'js/detail.js' && x !== 'js/validate.js')) {
  test(`${f} shows no seq number`, () => {
    assert.doesNotMatch(readFileSync(path(f), 'utf8'), SEQ_TEXT);
  });
}
