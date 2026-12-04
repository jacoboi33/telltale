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
  const labels = new Map();
  const timers = new Map();
  const set = (button, text) => {
    if (!button) return;
    if (!labels.has(button)) labels.set(button, button.textContent);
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
            button.textContent = labels.get(button);
            timers.delete(button);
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
