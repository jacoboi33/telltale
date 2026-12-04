// The timer of a page that follows a session. Timers, the check and the tab's visibility are handed in,
// so the rules are testable: one check at a time; none while the tab is hidden; a failure backs off.
import { POLL_MS, delayAfter } from './live.js';

/**
 * `check()` resolves true for a good check and false (or rejects) for a failed one. `onStatus` hears
 * `'live'` when polling starts or a check succeeds, `'lost'` when one fails, and `null` when it stops.
 */
export function createPoller({ check, isHidden, setTimer, clearTimer, onStatus }) {
  let running = false;
  let timer = null;
  let inFlight = false;
  let failures = 0;
  let status = null;

  const report = (s) => {
    if (s === status) return;
    status = s;
    onStatus(s);
  };
  const drop = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const schedule = (ms) => {
    drop();
    timer = setTimer(tick, ms);
  };

  async function run() {
    inFlight = true;
    let ok = false;
    try {
      ok = (await check()) === true;
    } catch {
      ok = false;
    }
    inFlight = false;
    if (!running) return;
    failures = ok ? 0 : failures + 1;
    report(ok ? 'live' : 'lost');
    if (!isHidden()) schedule(delayAfter(failures));
  }

  function tick() {
    timer = null;
    if (!running || inFlight || isHidden()) return;
    run();
  }

  return {
    start() {
      if (running) return;
      running = true;
      failures = 0;
      report('live');
      if (!isHidden()) schedule(POLL_MS);
    },
    stop() {
      running = false;
      drop();
      report(null);
    },
    running: () => running,
    /** Call when the tab is hidden or shown: hiding stops the timer, showing checks at once. */
    visibilityChanged() {
      if (!running) return;
      if (isHidden()) {
        drop();
        return;
      }
      if (inFlight || timer !== null) return;
      run();
    },
  };
}
