import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(fileURLToPath(new URL(p, root)), 'utf8');
const css = read('styles.css');
const html = read('index.html');
const design = readFileSync(
  fileURLToPath(new URL('../../.kiro/specs/viewer-design/design.md', root)),
  'utf8',
);

// Tokens come from the design table so the two cannot drift apart.
const block = design.split('## Colour and type tokens')[1].match(/:root \{([\s\S]*?)\n\}/)[1];
const designTokens = new Map([...block.matchAll(/(--[a-z-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));

test('design table lists the expected tokens', () => {
  assert.equal(designTokens.size, 18);
});

test('every design token is defined in :root with the design value', () => {
  const root = css.match(/:root\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  for (const [name, value] of designTokens) {
    const re = new RegExp(`${name}:\\s*${value}\\b`, 'i');
    assert.match(root, re, `${name} should be ${value}`);
  }
});

test('no url(, @import or web fonts', () => {
  assert.doesNotMatch(css, /url\(/i);
  assert.doesNotMatch(css, /@import/i);
  assert.doesNotMatch(css, /@font-face/i);
});

test('one reduced-motion block removes animation and transition', () => {
  const blocks = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)/g) ?? [];
  assert.equal(blocks.length, 1);
  const body = css.split(/@media\s*\(prefers-reduced-motion:\s*reduce\)/)[1];
  assert.match(body, /animation:\s*none\s*!important/);
  assert.match(body, /transition:\s*none\s*!important/);
});

test('every animation and transition lives only where the reduced-motion block can cancel it', () => {
  const [before, after] = css.split(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.doesNotMatch(after.replace(/animation:\s*none\s*!important|transition:\s*none\s*!important/g, ''), /\banimation\s*:|\btransition\s*:/);
  assert.match(before + after, /@keyframes/);
});

test('type stacks: typewriter headings, monospace evidence', () => {
  assert.match(css, /--font-heading:[^;]*(Courier|monospace)/i);
  assert.match(css, /--font-mono:[^;]*monospace/i);
  assert.match(css, /h1[^{]*\{[^}]*font-family:\s*var\(--font-heading\)/);
  assert.match(css, /\.mono[^{]*\{[^}]*font-family:\s*var\(--font-mono\)/);
});

test('focus outline is at least 2px', () => {
  const m = css.match(/:focus-visible\s*\{[^}]*outline:\s*(\d+)px/);
  assert.ok(m, 'focus-visible outline missing');
  assert.ok(Number(m[1]) >= 2);
});

test('single column under 700px and no page-level horizontal scroll', () => {
  assert.match(css, /@media\s*\(max-width:\s*699px\)/);
  assert.match(css, /overflow-x:\s*hidden|overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(css, /body\s*\{[^}]*width:\s*\d+px/);
});

test('unavailable is muted by token, not by opacity', () => {
  const m = css.match(/\.unavailable\s*\{([^}]*)\}/);
  assert.ok(m);
  assert.match(m[1], /color:\s*var\(--muted\)/);
  assert.doesNotMatch(m[1], /opacity/);
});

test('verdict, severity and diff cues exist as styles', () => {
  for (const sel of ['.stamp--verified', '.stamp--unverified', '.finding--active', '.diff-row--add', '.diff-row--remove', '.evidence-row--selected']) {
    assert.ok(css.includes(sel), `${sel} missing`);
  }
});

test('index.html has exactly one epigraph with the exact text and no inline style', () => {
  const m = html.match(/<(\w+)[^>]*class="epigraph"[^>]*>([^<]*)</g) ?? [];
  assert.equal(m.length, 1);
  assert.equal(html.match(/class="epigraph"[^>]*>([^<]*)</)[1].trim(), 'It is the beating of his hideous heart!');
  assert.doesNotMatch(html, /\sstyle=|<style\b/);
});

test('the verdict band is styled: stamp, facts, findings, stepper and epigraph', () => {
  for (const sel of ['.band-grid', '.stamp', '.stamp-word', '.facts', '.fact', '.finding', '.chip--severity', '.story-stepper', '.stepper-part', '.step-link', '.epigraph-block', '.epigraph-by', '.copy-id']) {
    assert.ok(css.includes(sel), `${sel} missing`);
  }
  assert.match(css, /\.stamp\s*\{[^}]*rotate\(-2deg\)/);
  assert.match(css, /\.stamp\s*\{[^}]*border:\s*[^;]*double/);
  assert.match(css, /\.stamp--no_changes/);
  assert.match(css, /\.stamp-word\s*\{[^}]*font-size:\s*56px/);
  assert.match(css, /\.stepper-part\[aria-current="step"\]/);
});

test('the UNVERIFIED glow keyframes are declared before the reduced-motion block', () => {
  const at = css.indexOf('@keyframes stamp-glow');
  assert.ok(at > 0, 'stamp-glow keyframes missing');
  assert.ok(at < css.search(/@media\s*\(prefers-reduced-motion:\s*reduce\)/));
  assert.match(css, /\.stamp--unverified\s*\{[^}]*animation:\s*stamp-glow/);
});

test('narrow band: one column, facts in two columns', () => {
  const narrow = css.match(/@media \(max-width: 699px\) \{([\s\S]*?)\n\}/)[1];
  assert.match(narrow, /\.band-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(narrow, /\.facts\s*\{[^}]*repeat\(2/);
});

// Updated for Requirement 14: slots grow from 84 to 132 px (they are no longer a fixed 84 px), the tail is one
// element, and neither the panel nor the scroll area has a fixed height, so the scrollbar sits under the labels.
test('the heart monitor is styled: glass, strip, slots from 84 to 132 px, tones, flags, guard and tail', () => {
  for (const sel of ['.monitor-panel', '.monitor-head', '.monitor-scroll', '.strip', '.slot', '.tail', '.tick', '.tick-pencil', '.slot-flags', '.flag', '.flag--active', '.ecg-line', '.ecg-beat', '.guard-heart', '.guard-ring', '.other-dot', '.tail-label', '.trace-note']) {
    assert.ok(css.includes(sel), `${sel} missing`);
  }
  assert.match(css, /\.slot\s*\{[^}]*flex:\s*1 1 0[^}]*min-width:\s*84px[^}]*max-width:\s*132px/);
  assert.match(css, /\.tail\s*\{[^}]*flex:\s*4 1 0[^}]*min-width:\s*336px/);
  assert.match(css, /\.strip\s*\{[^}]*min-width:\s*100%[^}]*width:\s*max-content/);
  assert.doesNotMatch(css.match(/\.monitor-panel\s*\{[^}]*\}/)[0], /\bheight:/);
  assert.doesNotMatch(css.match(/\.monitor-scroll\s*\{[^}]*\}/)[0], /\bheight:/, 'the scrollbar must sit below the strip, not over it');
  assert.match(css, /\.slot\[aria-pressed="true"\]/);
  assert.match(css, /\.slot:focus-visible\s*\{[^}]*outline:\s*3px/);
  assert.match(css, /\.monitor-scroll\s*\{[^}]*overflow-x:\s*auto/);
  for (const tone of ['base', 'ok', 'bad', 'edit', 'muted']) assert.match(css, new RegExp(`\\.tone-${tone}\\s*\\{[^}]*stop-color`));
  assert.match(css, /\.strip--long[^{]*\{[^}]*filter:\s*none/);
});

test('monitor keyframes are declared before the reduced-motion block and drive the right classes', () => {
  const rm = css.search(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  for (const k of ['ecg-reveal', 'heartbeat', 'ripple']) {
    const at = css.indexOf(`@keyframes ${k}`);
    assert.ok(at > 0 && at < rm, `${k} keyframes missing or after the reduced-motion block`);
  }
  assert.match(css, /\.ecg--draw\s*\{[^}]*animation:\s*ecg-reveal/);
  assert.match(css, /\.ecg-beat\s*\{[^}]*animation:\s*heartbeat/);
  assert.match(css, /\.guard-ring[^{]*\{[^}]*animation:\s*ripple/);
});

test('content width is up to 1320 px', () => {
  assert.match(css, /\.wrap\s*\{[^}]*max-width:\s*1320px/);
  assert.doesNotMatch(css, /max-width:\s*1240px/);
});

test('a hidden project value is muted italics', () => {
  assert.match(css, /\.hidden-value\s*\{[^}]*color:\s*var\(--muted\)[^}]*font-style:\s*italic/);
});

test('tick labels are readable: kind tag 11 px letter-spaced and muted, step number 13 px', () => {
  const kind = css.match(/\.tick-kind\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(kind, /font-size:\s*11px/);
  assert.match(kind, /letter-spacing:\s*0\.\d+em/);
  assert.match(kind, /color:\s*var\(--muted\)/);
  assert.match(css, /\.tick-num\s*\{[^}]*font-size:\s*13px/);
  const tick = css.match(/\.tick\s*\{([^}]*)\}/)[1];
  assert.match(tick, /height:\s*52px/, 'the label row has its own 52 px');
  assert.doesNotMatch(css, /\.tick-kind\s*\{[^}]*font-size:\s*(?:[0-9]|10)px/);
});

test('every scrolling box is dark and thin: no white scrollbar anywhere', () => {
  assert.match(css, /:root\s*\{[^}]*color-scheme:\s*dark/);
  assert.match(css, /\*\s*\{[^}]*scrollbar-width:\s*thin[^}]*scrollbar-color:\s*var\(--control\)\s+var\(--glass\)/);
  assert.match(css, /::-webkit-scrollbar\s*\{[^}]*height:\s*10px[^}]*width:\s*10px|::-webkit-scrollbar\s*\{[^}]*width:\s*10px[^}]*height:\s*10px/);
  assert.match(css, /::-webkit-scrollbar-track\s*\{[^}]*background:\s*var\(--glass\)/);
  assert.match(css, /::-webkit-scrollbar-thumb\s*\{[^}]*background:\s*var\(--control\)/);
  assert.match(css, /::-webkit-scrollbar-corner\s*\{[^}]*background:\s*var\(--glass\)/);
  // Every box that scrolls uses `overflow` auto or scroll; none of them turns the bar off or sets a light colour.
  assert.doesNotMatch(css, /scrollbar-color:\s*(?:auto|white|#fff|#ffffff)/i);
  assert.doesNotMatch(css, /scrollbar-width:\s*(?:auto|none)/);
  for (const sel of ['.monitor-scroll', '.terminal-body', '.diff', '.detail']) {
    assert.match(css, new RegExp(`${sel.replace('.', '\\.')}\\s*\\{[^}]*overflow(?:-x)?:\\s*auto`), `${sel} scrolls`);
  }
});

test('the "caught at the door" badge is styled with tokens and has no inline style', () => {
  assert.match(css, /\.caught-badge\s*\{[^}]*color:\s*var\(--green\)/);
  assert.doesNotMatch(readFileSync(fileURLToPath(new URL('../js/verdict.js', import.meta.url)), 'utf8'), /\bstyle\s*=/);
});
