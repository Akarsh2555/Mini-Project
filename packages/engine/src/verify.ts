import { C0, type WaveguideDispersion } from '@lab/core';

/**
 * Truth comes from the session, not from the student: fc is exactly c/2a from the geometry, and
 * f and lambda_g are averaged over the bench state at the instants the student recorded minima,
 * so klystron wander is not held against them. Each check has a pass band, the larger of the spec
 * value and the gold band, and a gold band of 3 times the propagated standard uncertainty
 * (AGENT.md rule 5: tolerance-based checking, never string comparison).
 */
export interface Truth {
  f_Hz: number;
  lambda0_m: number;
  lambdaG_m: number;
  fc_Hz: number;
  minimaRuler_mm: number[];
}

export interface Submission {
  f_Hz: number;
  lambdaG_m: number;
  fc_Hz: number;
}

export interface Tolerances {
  lambdaG_rel: number;
  fc_rel: number;
  frequency_rel: number;
  goldSigmas: number;
  minimumPosition_mm: number;
  uncertainty: { minLocateSigma_mm: number; frequencyReadSigma_rel: number };
}

export interface VerifyContext {
  backlash_mm: number;
  minima: { x_mm: number; dip_dB: number; approach: number }[];
}

export type Status = 'gold' | 'pass' | 'fail';

export interface Check {
  id: 'frequency' | 'lambdaG' | 'fc' | 'arithmetic';
  user: number;
  truth: number;
  relErr: number;
  goldBand: number;
  passBand: number;
  status: Status;
}

export interface Hint {
  code: string;
  message: string;
}

export interface Budget {
  uF_rel: number;
  uLambdaG_rel: number;
  uFc_rel: number;
}

export interface VerifyResult {
  passed: boolean;
  grade: Status;
  checks: Check[];
  hints: Hint[];
  budget: Budget;
}

/** GUM budget. lambdaG = 2|d1-d2| so u(lambdaG) = 2*sqrt(2)*u(x); u(x) combines null location and backlash. */
export function uncertaintyBudget(
  wg: WaveguideDispersion,
  f_Hz: number,
  t: Tolerances,
  backlash_mm: number,
  lambdaG_m: number,
): Budget {
  const ux = Math.hypot(t.uncertainty.minLocateSigma_mm, backlash_mm / Math.sqrt(3));
  const uLambdaG_rel = (2 * Math.SQRT2 * ux * 1e-3) / lambdaG_m;
  const uF_rel = t.uncertainty.frequencyReadSigma_rel;
  return { uF_rel, uLambdaG_rel, uFc_rel: wg.fcRelUncertainty(f_Hz, uF_rel, uLambdaG_rel) };
}

const rel = (u: number, t: number) => (u - t) / t;
const near = (x: number, y: number, tol: number) => Math.abs(x / y - 1) <= tol;

export function verify(
  sub: Submission,
  truth: Truth,
  tol: Tolerances,
  ctx: VerifyContext,
  wg: WaveguideDispersion,
): VerifyResult {
  const budget = uncertaintyBudget(wg, truth.f_Hz, tol, ctx.backlash_mm, truth.lambdaG_m);
  const mk = (id: Check['id'], user: number, t: number, uc: number, passRel: number): Check => {
    const e = Math.abs(rel(user, t));
    const gold = tol.goldSigmas * uc;
    const pass = Math.max(passRel, gold);
    return {
      id,
      user,
      truth: t,
      relErr: rel(user, t),
      goldBand: gold,
      passBand: pass,
      status: e <= gold ? 'gold' : e <= pass ? 'pass' : 'fail',
    };
  };
  const checks: Check[] = [
    mk('frequency', sub.f_Hz, truth.f_Hz, budget.uF_rel, tol.frequency_rel),
    mk('lambdaG', sub.lambdaG_m, truth.lambdaG_m, budget.uLambdaG_rel, tol.lambdaG_rel),
    mk('fc', sub.fc_Hz, truth.fc_Hz, budget.uFc_rel, tol.fc_rel),
  ];
  // Arithmetic vs measurement: does the student's fc follow from the student's own f and lambdaG?
  const own = wg.cutoffFromMeasurement(sub.f_Hz, sub.lambdaG_m);
  checks.push(
    own
      ? {
          id: 'arithmetic',
          user: sub.fc_Hz,
          truth: own.fc_Hz,
          relErr: rel(sub.fc_Hz, own.fc_Hz),
          goldBand: 0.002,
          passBand: 0.005,
          status:
            Math.abs(rel(sub.fc_Hz, own.fc_Hz)) <= 0.002
              ? 'gold'
              : Math.abs(rel(sub.fc_Hz, own.fc_Hz)) <= 0.005
                ? 'pass'
                : 'fail',
        }
      : {
          id: 'arithmetic',
          user: sub.fc_Hz,
          truth: NaN,
          relErr: NaN,
          goldBand: 0.002,
          passBand: 0.005,
          status: 'fail',
        },
  );

  const h: Hint[] = [];
  const add = (code: string, message: string) => h.push({ code, message });
  const r = sub.lambdaG_m / truth.lambdaG_m;
  if (near(r, 0.5, 0.03))
    add(
      'lambda-g-half',
      'Your lambda_g is half the true value: the spacing between adjacent minima is lambda_g/2, so lambda_g = 2 x spacing.',
    );
  if (near(r, 2, 0.03))
    add(
      'lambda-g-double',
      'Your lambda_g is twice the true value: you may have measured across two half-wavelengths and doubled again.',
    );
  if (own === null)
    add(
      'lambda-g-shorter-than-lambda0',
      'lambda_g came out shorter than the free-space wavelength, which is impossible in a guide, so fc has no solution. Recheck the spacing of the minima.',
    );
  if (near(sub.lambdaG_m, truth.lambda0_m, 0.02))
    add(
      'lambda-g-is-lambda0',
      'lambda_g cannot equal the free-space wavelength: inside the guide it is always longer.',
    );
  // Only when the fc check already failed: at f = sqrt(2) fc the correct fc equals c/lambda_g,
  // and the Monte Carlo caught this hint misfiring on 56 of 300 correct answers.
  const fcFailed = checks[2]!.status === 'fail';
  if (fcFailed && near(sub.fc_Hz, C0 / sub.lambdaG_m, 0.02))
    add('fc-is-guide-frequency', 'That value is c/lambda_g, not the cutoff. Use fc = sqrt(f^2 - (c/lambda_g)^2).');
  if (fcFailed && near(sub.fc_Hz, sub.f_Hz, 0.02))
    add(
      'fc-is-f',
      'You reported the operating frequency as the cutoff. The cutoff is lower: it is where lambda_g would become infinite.',
    );
  if (
    [1e3, 1e-3, 1e6, 1e-6].some(
      (k) => near(sub.lambdaG_m / truth.lambdaG_m, k, 0.05) || near(sub.f_Hz / truth.f_Hz, k, 0.05),
    )
  )
    add('units', 'A value is off by a power of ten: check mm against m and GHz against Hz.');
  if (checks[3]!.status === 'fail' && checks[1]!.status !== 'fail')
    add(
      'arithmetic',
      'Your measurements are fine but your fc does not follow from them. Recheck the formula and the squaring.',
    );
  if (checks[0]!.status === 'fail')
    add(
      'frequency',
      'Your frequency is off. Read the drum at the centre of the dip, then convert it with the printed chart.',
    );
  if (ctx.minima.some((m) => m.dip_dB > 0.5))
    add(
      'wavemeter-not-detuned',
      'A minimum was recorded with the frequency meter still tuned to the dip. It absorbs power and lowers the standing wave. Detune it after reading the frequency.',
    );
  const sides = new Set(ctx.minima.map((m) => m.approach).filter((a) => a !== 0));
  if (sides.size > 1)
    add(
      'backlash-approach',
      'You approached the minima from different directions, so thread backlash (about 0.02 mm) adds to your spacing. Approach every minimum from the same side.',
    );
  const bad = ctx.minima.filter((m) =>
    truth.minimaRuler_mm.every((t) => Math.abs(m.x_mm - t) > tol.minimumPosition_mm),
  );
  if (bad.length)
    add(
      'minimum-misplaced',
      `${bad.length} recorded minimum position(s) are more than ${tol.minimumPosition_mm} mm from a true null. The null is flat and noisy: note the two carriage positions where the reading is equal on each side and take their midpoint.`,
    );

  const worst: Status = checks.slice(0, 3).some((c) => c.status === 'fail')
    ? 'fail'
    : checks.slice(0, 3).every((c) => c.status === 'gold')
      ? 'gold'
      : 'pass';
  return { passed: worst !== 'fail', grade: worst, checks, hints: h, budget };
}
