/**
 * Counter-based noise: a pure function of (seed, channel, index), so a reading never depends on
 * frame count or call order. That is what makes a graded session replayable from its log.
 * (AGENT.md rule 7: determinism. No Math.random, no Date.now anywhere in core.)
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** FNV-1a then a finaliser: turns a student ID into a session seed. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return fmix32(h);
}

function mix(...xs: number[]): number {
  let h = 0x9e3779b9;
  for (let i = 0; i < xs.length; i++) h = fmix32(h ^ fmix32((xs[i]! | 0) + Math.imul(i + 1, 0x9e3779b9)));
  return h;
}

/** Uniform draw in [0, 1) addressed by (seed, channel, index, lane) rather than by call order. */
export function uniformAt(seed: number, channel: string, index: number, lane = 0): number {
  return mulberry32(mix(seed, hashString(channel), index, lane))();
}

/** Standard normal draw, Box-Muller over two independent lanes of the same counter. */
export function gaussianAt(seed: number, channel: string, index: number): number {
  const u1 = Math.max(uniformAt(seed, channel, index, 0), 1e-12);
  const u2 = uniformAt(seed, channel, index, 1);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Bounded slow drift as a pure function of time: |drift| <= amp, no state.
 * Three incommensurate sinusoids (periods 90-600 s) give wander that looks random
 * but can be evaluated at any instant by a grader replaying the log.
 */
export function makeDrift(seed: number, channel: string, amp: number): (t_s: number) => number {
  const w = [0.5, 0.3, 0.2];
  const period = w.map((_, k) => 90 + 510 * uniformAt(seed, channel + '.T', k));
  const phase = w.map((_, k) => 2 * Math.PI * uniformAt(seed, channel + '.p', k));
  return (t_s: number) =>
    amp * w.reduce((a, wk, k) => a + wk * Math.sin((2 * Math.PI * t_s) / period[k]! + phase[k]!), 0);
}
