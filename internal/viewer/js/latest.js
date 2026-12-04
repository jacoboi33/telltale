// "Latest choice wins": a choice that loads over the network may be made twice quickly, and the
// older load may finish last. Each call to the returned function takes a number; a result is shown
// only when its number is still the newest, so the screen always matches the last thing chosen.

export function createLatest() {
  let newest = 0;
  // Resolves true when `apply` ran with this call's result, false when a newer choice made it stale.
  async function run(load, apply) {
    const mine = ++newest;
    const result = await load();
    if (mine !== newest) return false;
    apply(result);
    return true;
  }
  // A check that only reads (the page following a session) is not a choice: it takes a stamp when it
  // begins and drops its result if a choice was made since. Taking a stamp changes nothing.
  run.stamp = () => newest;
  run.isStale = (stamp) => stamp !== newest;
  // Drops every load and check that is in flight, as a newer choice would, without starting one.
  run.cancel = () => {
    newest += 1;
  };
  return run;
}
