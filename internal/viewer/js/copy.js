// What a Copy button shows after it was clicked. The clipboard, the timers, the selection and the
// live region are handed in, so this has no page in it.

export const COPIED = 'Copied';
export const COPY_FAILED = 'Copy failed: select the text';
export const RESET_MS = 2000;

/**
 * `copy(text, { button, target, done, failed })` writes `text`. When it worked the button reads
 * "Copied" for RESET_MS and then its own words again, and `done` goes to the live region. When it
 * did not, the button reads "Copy failed: select the text", `target` (the text on the page) is
 * selected, and `failed` goes to the live region. The failure words stay until the next click or
 * the next draw of the button.
 */
export function createCopier({ writeText, setTimer, clearTimer, select, announce }) {
  // Weak, so a button the page drew again is not kept alive by what it was once told.
  const labels = new WeakMap();
  const timers = new WeakMap();
  const ours = (text) => text === COPIED || text === COPY_FAILED;
  const set = (button, text) => {
    if (!button) return;
    // The words to return to are the ones on the button now, unless a click of ours put these there.
    if (!ours(button.textContent)) labels.set(button, button.textContent);
    if (timers.has(button)) clearTimer(timers.get(button));
    timers.delete(button);
    button.textContent = text;
  };
  return {
    async copy(text, { button, target, done, failed }) {
      let ok = true;
      try {
        await writeText(text);
      } catch {
        ok = false;
      }
      if (ok) {
        set(button, COPIED);
        if (button) {
          timers.set(button, setTimer(() => {
            timers.delete(button);
            // A button the page drew again with other words is not given the old ones back.
            if (button.textContent === COPIED && labels.has(button)) button.textContent = labels.get(button);
          }, RESET_MS));
        }
        announce(done);
      } else {
        set(button, COPY_FAILED);
        if (target) select(target);
        announce(failed);
      }
    },
  };
}
