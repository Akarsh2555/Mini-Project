/**
 * The virtual student.
 *
 * It drives the REAL Session through the REAL controls and reads ONLY the noisy meter
 * (session.readMeter) and the wavemeter's printed chart (nominalFreq_Hz) - never the hidden
 * truth or solveBench. Its procedure mirrors the lab manual: find the mode, park at an
 * antinode, tune the detector, set the level, read the frequency, locate nulls, compute and
 * submit. Everything is deterministic in (seed, options): no Math.random, no Date.now.
 *
 * The backlash behaviour is NOT scripted into the numbers - it emerges from the direction the
 * carriage is moved while a null is located, exactly as on a real bench.
 */
import { C0 } from '@lab/core';
import { Session } from '../packages/engine/src/session';
import type { NoiseProfile } from '../packages/engine/src/channel';
import type { ExperimentConfig } from '../packages/engine/src/factory';
import type { PlacedComponent, Link } from '../packages/engine/src/topology';
import type { VerifyResult, Truth, Submission } from '../packages/engine/src/verify';

export type NullMethod = 'equal-level' | 'argmin';
export type Approach = 'same-side' | 'alternating';

export interface StudentOptions {
  nullMethod: NullMethod;
  approach: Approach;
  nullCount: number;
  profile: NoiseProfile;
}

export interface StudentRun {
  submission: Submission;
  truth: Truth;
  result: VerifyResult;
  freqErrRel: number;
}

const SPEC_CHAIN = ['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted'];
const TERMINAL = 'short';

export function runStudent(cfg: ExperimentConfig, seed: number, opts: StudentOptions): StudentRun | null {
  const s = new Session(cfg, seed, opts.profile);
  let t = 0;
  const tick = (): number => (t += 0.5);
  const set = (id: string, value: number | boolean): void => s.do({ type: 'control', id, value }, tick());
  const read = (): number => s.readMeter(tick());

  // --- assemble and bolt --------------------------------------------------
  const full = [...SPEC_CHAIN, TERMINAL];
  const components: PlacedComponent[] = full.map((id) => ({ id, kind: cfg.components.find((c) => c.id === id)!.kind }));
  const links: Link[] = full.slice(0, -1).map((from, i) => ({ from, to: full[i + 1]!, bolted: true }));
  s.do({ type: 'place', components }, tick());
  s.do({ type: 'link', links }, tick());

  // --- bring the klystron up and find the strongest mode ------------------
  set('beamV', 300);
  set('amOn', true);
  set('probeDepth', 0.7);
  // Park at a provisional antinode first so the mode search reads real power.
  set('carriage_mm', 20);
  let bestVr = -205;
  let bestP = -Infinity;
  for (let vr = -180; vr >= -235; vr -= 1) {
    set('repellerV', vr);
    const r = read();
    if (r > bestP) {
      bestP = r;
      bestVr = vr;
    }
  }
  // Refine the mode peak in 0.5 V steps.
  for (let vr = bestVr + 2; vr >= bestVr - 2; vr -= 0.5) {
    set('repellerV', vr);
    const r = read();
    if (r > bestP) {
      bestP = r;
      bestVr = vr;
    }
  }
  set('repellerV', bestVr);

  // --- park at the strongest antinode over one guide wavelength -----------
  let bestX = 20;
  let bestAnti = -Infinity;
  for (let x = 20; x <= 70; x += 1) {
    set('carriage_mm', x);
    const r = read();
    if (r > bestAnti) {
      bestAnti = r;
      bestX = x;
    }
  }
  set('carriage_mm', bestX);

  // --- tune the detector plunger for maximum ------------------------------
  let bestPl = 0;
  let bestPlR = -Infinity;
  for (let p = 0; p <= 30; p += 0.5) {
    set('detectorPlunger_mm', p);
    const r = read();
    if (r > bestPlR) {
      bestPlR = r;
      bestPl = p;
    }
  }
  set('detectorPlunger_mm', bestPl);

  // --- set the attenuator so the antinode reads about 70 % of full scale --
  const target = 0.7 * cfg.noise.common.meterFullScale_V;
  let bestDial = 0;
  let bestGap = Infinity;
  for (let dial = 0; dial <= 50; dial += 0.5) {
    set('attenuatorDial_dB', dial);
    const r = read();
    const gap = Math.abs(r - target);
    if (gap < bestGap) {
      bestGap = gap;
      bestDial = dial;
    }
  }
  set('attenuatorDial_dB', bestDial);

  // --- read the frequency: tune the wavemeter to its dip, read the chart --
  // The dip is only f/Q ~ 0.045 mm of drum wide, so it must be approached slowly: a coarse
  // 0.05 mm pass to catch it, then a 0.005 mm pass to sit on the bottom. The source is X-band
  // near 9-10 GHz, so the student turns through the lower part of the drum range.
  set('carriage_mm', bestX); // a strong signal makes the dip easy to see
  let dipDrum = 3;
  let dipR = Infinity;
  for (let drum = 3; drum <= 17; drum += 0.05) {
    set('wavemeterDrum_mm', drum);
    const r = read();
    if (r < dipR) {
      dipR = r;
      dipDrum = drum;
    }
  }
  for (let drum = dipDrum - 0.1; drum <= dipDrum + 0.1; drum += 0.005) {
    set('wavemeterDrum_mm', drum);
    const r = read();
    if (r < dipR) {
      dipR = r;
      dipDrum = drum;
    }
  }
  set('wavemeterDrum_mm', dipDrum);
  const fUser = s.models.wavemeter.nominalFreq_Hz(dipDrum); // the printed chart, not the hidden cavity
  s.do({ type: 'recordFrequency', drum_mm: dipDrum, f_user_Hz: fUser }, tick());
  set('wavemeterDrum_mm', 0); // DETUNE so the cavity stops absorbing power

  // --- locate nulls over the 40-110 mm band -------------------------------
  const scanLo = 40;
  const scanHi = 110;
  const coarse: Array<{ x: number; r: number }> = [];
  for (let x = scanLo; x <= scanHi; x += 0.5) {
    set('carriage_mm', x);
    coarse.push({ x, r: read() });
  }
  const maxR = Math.max(...coarse.map((p) => p.r));
  const nulls: number[] = [];
  for (let i = 2; i < coarse.length - 2; i++) {
    const p = coarse[i]!;
    if (
      p.r <= coarse[i - 1]!.r &&
      p.r <= coarse[i + 1]!.r &&
      p.r <= coarse[i - 2]!.r &&
      p.r <= coarse[i + 2]!.r &&
      p.r < 0.35 * maxR
    ) {
      if (nulls.every((x) => Math.abs(x - p.x) >= 5)) nulls.push(p.x);
    }
  }
  if (nulls.length < opts.nullCount) return null; // skipped, not failed (MC-05)
  const chosen = nulls.slice(0, opts.nullCount);

  // --- refine and record each null with a controlled approach direction ---
  const recorded: number[] = [];
  for (let k = 0; k < chosen.length; k++) {
    const centre = chosen[k]!;
    // same-side: always scan upward through the null; alternating: flip each time.
    const upward = opts.approach === 'same-side' ? true : k % 2 === 0;
    // The careful student scans a wide span of the flanks to find the equal-reading levels; the
    // sloppy argmin student just eyeballs a narrow window at the bottom and takes the lowest
    // reading. The narrow, single-point choice is exactly why argmin scatters more.
    const span = opts.nullMethod === 'argmin' ? 2 : 5;
    const stepMag = 0.1;
    const from = upward ? centre - span : centre + span;
    const to = upward ? centre + span : centre - span;
    const stepDir = upward ? stepMag : -stepMag;
    set('carriage_mm', from - stepDir); // take up the slack on the chosen side first
    const samples: Array<{ x: number; r: number }> = [];
    for (let x = from; upward ? x <= to : x >= to; x += stepDir) {
      set('carriage_mm', x);
      samples.push({ x, r: read() });
    }
    const xNull = opts.nullMethod === 'argmin' ? argmin(samples) : equalLevelMidpoint(samples);
    // Re-approach the chosen indicated position from the same side, then record it.
    set('carriage_mm', xNull - stepDir);
    set('carriage_mm', xNull);
    s.do({ type: 'recordMinimum', x_mm: xNull }, tick());
    recorded.push(xNull);
  }

  // --- compute and submit -------------------------------------------------
  recorded.sort((a, b) => a - b);
  let spacingSum = 0;
  for (let i = 1; i < recorded.length; i++) spacingSum += recorded[i]! - recorded[i - 1]!;
  const spacing_mm = spacingSum / (recorded.length - 1);
  const lambdaG_m = 2 * spacing_mm * 1e-3;
  const g = C0 / lambdaG_m;
  const fc_Hz = fUser > g ? Math.sqrt(fUser * fUser - g * g) : NaN;
  const sub: Submission = { f_Hz: fUser, lambdaG_m, fc_Hz };
  s.do({ type: 'submit', f_Hz: sub.f_Hz, lambdaG_m: sub.lambdaG_m, fc_Hz: sub.fc_Hz }, tick());

  const truth = s.truth(t);
  const result = s.submissions.at(-1)!.result;
  return { submission: sub, truth, result, freqErrRel: (fUser - truth.f_Hz) / truth.f_Hz };
}

function argmin(samples: Array<{ x: number; r: number }>): number {
  let best = samples[0]!;
  for (const p of samples) if (p.r < best.r) best = p;
  return best.x;
}

/**
 * Equal-reading midpoint: the null is flat and noisy, so instead of the lowest reading we find
 * the two positions either side where the reading is equal on the steep flanks and take their
 * midpoint. This is the method the lab manual (and the minimum-misplaced hint) teaches.
 * Averaging the midpoint over several crossing levels on the steep flanks cuts the noise further,
 * which is what brings the scatter down to the analytic budget.
 */
function equalLevelMidpoint(samples: Array<{ x: number; r: number }>): number {
  const sorted = [...samples].sort((a, b) => a.x - b.x);
  let iMin = 0;
  for (let i = 1; i < sorted.length; i++) if (sorted[i]!.r < sorted[iMin]!.r) iMin = i;
  const minR = sorted[iMin]!.r;
  const flankMax = Math.min(sorted[0]!.r, sorted[sorted.length - 1]!.r); // the shorter flank bounds the shared levels
  const mids: number[] = [];
  for (const frac of [0.3, 0.4, 0.5, 0.6, 0.7]) {
    const level = minR + frac * (flankMax - minR);
    const left = crossing(sorted, iMin, -1, level);
    const right = crossing(sorted, iMin, +1, level);
    if (left !== null && right !== null) mids.push((left + right) / 2);
  }
  if (mids.length === 0) return sorted[iMin]!.x;
  return mids.reduce((a, b) => a + b, 0) / mids.length;
}

/** Walk out from the minimum in direction `dir` until the reading rises past `level`; interpolate. */
function crossing(sorted: Array<{ x: number; r: number }>, iMin: number, dir: number, level: number): number | null {
  for (let i = iMin; i >= 0 && i < sorted.length; i += dir) {
    const a = sorted[i]!;
    const b = sorted[i + dir];
    if (!b) return null;
    if ((a.r <= level && b.r >= level) || (a.r >= level && b.r <= level)) {
      const frac = (level - a.r) / (b.r - a.r || 1e-12);
      return a.x + frac * (b.x - a.x);
    }
  }
  return null;
}
