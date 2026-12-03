// Seeded generator for property-style tests. No dependencies.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Integer in [lo, hi], both inclusive.
export function int(rng, lo, hi) {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

export function pick(rng, arr) {
  return arr[int(rng, 0, arr.length - 1)];
}

const WORDS = ['alpha', 'beta', 'func', 'return', 'x', 'y', '', '}', 'if x > 0 {'];

// 0 to 8 short text lines.
export function lines(rng) {
  return Array.from({ length: int(rng, 0, 8) }, () => pick(rng, WORDS));
}
