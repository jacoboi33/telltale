// "Latest choice wins": a choice that loads over the network may be made twice quickly, and the
// older load may finish last. Each call to the returned function takes a number; a result is shown
// only when its number is still the newest, so the screen always matches the last thing chosen.

export function createLatest() {
  let newest = 0;
  // Resolves true when `apply` ran with this call's result, false when a newer choice made it stale.
  return async function run(load, apply) {
    const mine = ++newest;
    const result = await load();
    if (mine !== newest) return false;
    apply(result);
    return true;
  };
}
