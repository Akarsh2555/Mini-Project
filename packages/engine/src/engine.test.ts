import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv from 'ajv';
import {
  WaveguideDispersion,
  C0,
  type Complex,
  gammaFromSwr,
} from '@lab/core';
import {
  parseConfig,
  buildModels,
  buildWaveguide,
  channelConfig,
  tolerancesOf,
  topologyRule,
  controlDefaults,
  sessionFrequency_Hz,
  type ExperimentConfig,
} from './factory';
import { MeasurementChannel, Carriage, type ChannelConfig, type NoiseProfile } from './channel';
import { validateTopology, type PlacedComponent, type Link } from './topology';
import { deriveStage, allowedActions, type StageInputs } from './fsm';
import { verify, uncertaintyBudget, type Truth, type Submission, type Tolerances } from './verify';
import { Session, type NewEvent } from './session';
import { buildReport, toCsv, logHash } from './report';

// ---------------------------------------------------------------------------- fixtures

const RAW = JSON.parse(readFileSync(resolve('experiments/cutoff-frequency/config.json'), 'utf8'));
const CFG: ExperimentConfig = parseConfig(RAW);
const WG = buildWaveguide(CFG);
const TOL = tolerancesOf(CFG);
const FIXTURE_F = 9.4e9;

/** Build a fully assembled, bolted, oscillating bench at a chosen seed/profile. */
function workingBench(seed = 2026, profile: NoiseProfile = 'realistic', order: 'spec' | 'report' = 'spec'): Session {
  const s = new Session(CFG, seed, profile);
  const chain =
    order === 'spec'
      ? ['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted']
      : ['klystron', 'isolator', 'attenuator', 'wavemeter', 'slotted'];
  const terminal = order === 'spec' ? 'short' : 'matched';
  const comps: PlacedComponent[] = [...chain, terminal].map((id) => ({
    id,
    kind: CFG.components.find((c) => c.id === id)!.kind,
  }));
  const full = [...chain, terminal];
  const links: Link[] = full.slice(0, -1).map((from, i) => ({ from, to: full[i + 1]!, bolted: true }));
  let t = 0;
  s.do({ type: 'place', components: comps }, (t += 1));
  s.do({ type: 'link', links }, (t += 1));
  s.do({ type: 'control', id: 'beamV', value: 300 }, (t += 1));
  s.do({ type: 'control', id: 'repellerV', value: -205 }, (t += 1));
  s.do({ type: 'control', id: 'probeDepth', value: 0.7 }, (t += 1));
  s.do({ type: 'control', id: 'carriage_mm', value: 30 }, (t += 1));
  return s;
}

const comps = (ids: string[]): PlacedComponent[] =>
  ids.map((id) => ({ id, kind: CFG.components.find((c) => c.id === id)!.kind }));
const linkChain = (ids: string[], bolted = true): Link[] =>
  ids.slice(0, -1).map((from, i) => ({ from, to: ids[i + 1]!, bolted }));

/** WR-90 truth at the fixture frequency, for direct grader tests. */
function fixtureTruth(): Truth {
  return {
    f_Hz: FIXTURE_F,
    lambda0_m: WG.lambda0_m(FIXTURE_F),
    lambdaG_m: WG.lambdaG_m(FIXTURE_F),
    fc_Hz: WG.fc_Hz,
    minimaRuler_mm: [100, 100 - (WG.lambdaG_m(FIXTURE_F) * 1e3) / 2],
  };
}
const consistentSub = (f: number, lambdaG: number): Submission => {
  const g = C0 / lambdaG;
  return { f_Hz: f, lambdaG_m: lambdaG, fc_Hz: Math.sqrt(f * f - g * g) };
};

// ============================================================ Topology (ENG-01 .. ENG-05)

describe('Topology (ENG-01 to ENG-05)', () => {
  const rule = topologyRule(CFG);

  it('ENG-01: spec order and report order (attenuator before wavemeter) both accepted', () => {
    const spec = validateTopology(
      comps(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short']),
      linkChain(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short']),
      rule,
    );
    const report = validateTopology(
      comps(['klystron', 'isolator', 'attenuator', 'wavemeter', 'slotted', 'matched']),
      linkChain(['klystron', 'isolator', 'attenuator', 'wavemeter', 'slotted', 'matched']),
      rule,
    );
    expect(spec.ok).toBe(true);
    expect(report.ok).toBe(true);
    expect(report.terminal).toBe('matchedLoad');
  });

  it('ENG-02: no isolator, and wavemeter before isolator', () => {
    const noIso = validateTopology(
      comps(['klystron', 'wavemeter', 'attenuator', 'slotted', 'short']),
      linkChain(['klystron', 'wavemeter', 'attenuator', 'slotted', 'short']),
      rule,
    );
    expect(noIso.ok).toBe(false);
    expect(noIso.diagnostics.some((d) => d.code === 'missing-component' || d.code === 'wrong-order')).toBe(true);
    expect(noIso.diagnostics.some((d) => /pull|reflect|oscillat/i.test(d.message))).toBe(true);

    const wmFirst = validateTopology(
      comps(['klystron', 'wavemeter', 'isolator', 'attenuator', 'slotted', 'short']),
      linkChain(['klystron', 'wavemeter', 'isolator', 'attenuator', 'slotted', 'short']),
      rule,
    );
    expect(wmFirst.ok).toBe(false);
    expect(wmFirst.diagnostics.some((d) => d.code === 'wrong-order')).toBe(true);
  });

  it('ENG-03: all flanges loose: still valid, allBolted false, flange-loose warning', () => {
    const r = validateTopology(
      comps(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short']),
      linkChain(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short'], false),
      rule,
    );
    expect(r.ok).toBe(true);
    expect(r.allBolted).toBe(false);
    expect(r.diagnostics.some((d) => d.code === 'flange-loose' && d.severity === 'warning')).toBe(true);
  });

  it('ENG-04: branch, cycle, open end and a second klystron are each diagnosed', () => {
    const branch = validateTopology(
      comps(['klystron', 'isolator', 'wavemeter']),
      [
        { from: 'klystron', to: 'isolator', bolted: true },
        { from: 'klystron', to: 'wavemeter', bolted: true },
      ],
      rule,
    );
    expect(branch.diagnostics.some((d) => d.code === 'branch')).toBe(true);

    const cycle = validateTopology(comps(['klystron', 'isolator']), [
      { from: 'klystron', to: 'isolator', bolted: true },
      { from: 'isolator', to: 'klystron', bolted: true },
    ], rule);
    expect(cycle.diagnostics.some((d) => d.code === 'cycle')).toBe(true);

    const openEnd = validateTopology(
      comps(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted']),
      linkChain(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted']),
      rule,
    );
    expect(openEnd.ok).toBe(false);
    expect(openEnd.diagnostics.some((d) => d.code === 'open-end')).toBe(true);

    const twoSrc = validateTopology(
      [...comps(['klystron', 'isolator']), { id: 'klystron2', kind: 'klystron' }],
      [{ from: 'klystron', to: 'isolator', bolted: true }],
      rule,
    );
    expect(twoSrc.diagnostics.some((d) => d.code === 'source-count')).toBe(true);
  });

  it('ENG-05: parts placed, only three connected: not ok, message says what is not connected', () => {
    const r = validateTopology(
      comps(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short']),
      linkChain(['klystron', 'isolator', 'wavemeter']),
      rule,
    );
    expect(r.ok).toBe(false);
    // The diagnostic names the components the chain never reaches (attenuator/slotted).
    expect(
      r.diagnostics.some(
        (d) => d.severity === 'error' && /not connected|missing|needs|attenuator|slotted/i.test(d.message),
      ),
    ).toBe(true);
  });
});

// ============================================================ Stages (ENG-06, ENG-07)

describe('Stages (ENG-06, ENG-07)', () => {
  it('ENG-06: stage derived from live state, each stage reached from its own condition', () => {
    const base: StageInputs = {
      assembled: false,
      oscillating: false,
      validFrequencyRecords: 0,
      distinctMinima: 0,
      verifiedPass: false,
    };
    expect(deriveStage(base)).toBe('UNASSEMBLED');
    expect(deriveStage({ ...base, assembled: true })).toBe('ASSEMBLED');
    expect(deriveStage({ ...base, assembled: true, oscillating: true })).toBe('SOURCE_OSCILLATING');
    expect(deriveStage({ ...base, assembled: true, oscillating: true, validFrequencyRecords: 1 })).toBe('WAVEMETER_TUNED');
    expect(
      deriveStage({ ...base, assembled: true, oscillating: true, validFrequencyRecords: 1, distinctMinima: 2 }),
    ).toBe('MINIMA_LOCATED');
    expect(
      deriveStage({
        assembled: true,
        oscillating: true,
        validFrequencyRecords: 1,
        distinctMinima: 2,
        verifiedPass: true,
      }),
    ).toBe('CALCULATED_AND_VERIFIED');

    // Unbolting a flange on a live bench must fall back to UNASSEMBLED and return when re-bolted.
    const s = workingBench(7, 'ideal');
    expect(s.stage).toBe('SOURCE_OSCILLATING');
    s.do({ type: 'link', links: linkChain(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short'], false) }, 100);
    expect(s.stage).toBe('UNASSEMBLED');
    s.do({ type: 'link', links: linkChain(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short'], true) }, 101);
    expect(s.stage).toBe('SOURCE_OSCILLATING');
  });

  it('ENG-07: actions follow physics, not stage', () => {
    const off = allowedActions({
      assembled: true,
      oscillating: false,
      validFrequencyRecords: 0,
      distinctMinima: 0,
      verifiedPass: false,
    });
    expect(off.recordMinimum).toBe(false); // source off: cannot record

    const noFreq = allowedActions({
      assembled: true,
      oscillating: true,
      validFrequencyRecords: 0,
      distinctMinima: 2,
      verifiedPass: false,
    });
    expect(noFreq.submit).toBe(false); // no frequency record: cannot submit
  });
});

// ============================================================ Channel (ENG-08 .. ENG-12)

describe('Measurement channel (ENG-08 to ENG-12)', () => {
  it('ENG-08: carriage backlash 0.02 mm', () => {
    const c = new Carriage(0.01, 0.02);
    const a = c.move(10); // establish +1 side
    const b = c.move(20); // same side
    expect(b.indicated_mm - a.indicated_mm).toBeCloseTo(10, 9);
    expect(b.true_mm - a.true_mm).toBeCloseTo(10, 9); // same side keeps exact spacing

    // A 0.01 mm back-step reverses the side: true position shifts by step + 2*backlash = 0.03 mm.
    const back = c.move(19.99);
    expect(back.reversed).toBe(true);
    expect(Math.abs(back.true_mm - b.true_mm)).toBeCloseTo(0.03, 9);
  });

  it('ENG-09: vernier quantises 12.3449 mm to 12.34 mm', () => {
    const c = new Carriage(0.01, 0);
    expect(c.move(12.3449).indicated_mm).toBeCloseTo(12.34, 9);
  });

  it('ENG-10: repeatability; next event differs; ideal returns the true value', () => {
    const ch = new MeasurementChannel(42, 'realistic', channelConfig(CFG, 'realistic'));
    const a1 = ch.readMeter(0.05, 7);
    const a2 = ch.readMeter(0.05, 7);
    expect(a1).toBe(a2); // same seed + same event id => identical
    expect(ch.readMeter(0.05, 8)).not.toBe(a1); // next event differs

    const ideal = new MeasurementChannel(42, 'ideal', channelConfig(CFG, 'ideal'));
    expect(ideal.readMeter(0.0371, 3)).toBeCloseTo(0.0371, 12); // ideal: no noise, no quantise
  });

  it('ENG-11: reading noise over 4000 draws: mean and spread within limits', () => {
    // Isolate the reading-noise mechanic (quantisation would alias the spread for a mid-scale level).
    const cfg: ChannelConfig = { ...channelConfig(CFG, 'realistic'), meterQuantise: false };
    const ch = new MeasurementChannel(99, 'realistic', cfg);
    const trueV = 0.05;
    const N = 4000;
    const xs = Array.from({ length: N }, (_, i) => ch.readMeter(trueV, i));
    const mean = xs.reduce((a, b) => a + b, 0) / N;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / N);
    const configured = Math.hypot(cfg.detMultSigma * trueV, cfg.detAddSigmaFS * cfg.meterFullScale_V);
    expect(Math.abs(mean - trueV) * 1e3).toBeLessThan(0.05); // within 0.05 mV of true
    expect(Math.abs(sd / configured - 1)).toBeLessThan(0.06); // spread within 6 %
  });

  it('ENG-12: frequency wander never beyond 0.02 % (realistic), exactly 0 (ideal)', () => {
    const real = new MeasurementChannel(3, 'realistic', channelConfig(CFG, 'realistic'));
    for (let t = 0; t <= 5000; t += 5) expect(Math.abs(real.environment(t).freqWander)).toBeLessThanOrEqual(2e-4 + 1e-15);
    const ideal = new MeasurementChannel(3, 'ideal', channelConfig(CFG, 'ideal'));
    for (let t = 0; t <= 5000; t += 50) expect(Math.abs(ideal.environment(t).freqWander)).toBe(0);
  });
});

// ============================================================ No dead controls (ENG-13 .. ENG-23)

describe('No dead controls (ENG-13 to ENG-23)', () => {
  const controlById = new Map(CFG.controls.map((c) => [c.id, c]));

  /** Perturb one control on a working bench and return which claimed outputs changed. */
  function changedOutputs(id: string): { changed: string[]; affects: string[] } {
    const s = workingBench(2026, 'ideal');
    // Put the klystron on the mode and the probe where the field is strong but not at an extremum.
    const t0 = 50;
    const before = s.outputs(t0) as unknown as Record<string, number | boolean | null>;
    const ctrl = controlById.get(id)!;
    let next: number | boolean;
    if (ctrl.kind === 'switch') next = !(s.controlValue(id) as boolean);
    else {
      const span = (ctrl.max ?? 1) - (ctrl.min ?? 0);
      const cur = s.num(id);
      const delta = 0.02 * span;
      next = cur + delta <= (ctrl.max ?? Infinity) ? cur + delta : cur - delta;
    }
    s.do({ type: 'control', id, value: next }, 51);
    const after = s.outputs(52) as unknown as Record<string, number | boolean | null>;
    const affects = ctrl.affects;
    const changed = affects.filter((k) => {
      const a = before[k];
      const b = after[k];
      if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) > Math.abs(a) * 1e-9 + 1e-15;
      return a !== b;
    });
    return { changed, affects };
  }

  const rows: Array<[string, string]> = [
    ['ENG-13', 'beamV'],
    ['ENG-14', 'repellerV'],
    ['ENG-15', 'amOn'],
    ['ENG-16', 'isolatorReversed'],
    ['ENG-17', 'wavemeterDrum_mm'],
    ['ENG-18', 'attenuatorDial_dB'],
    ['ENG-19', 'carriage_mm'],
    ['ENG-20', 'probeDepth'],
    ['ENG-21', 'detectorPlunger_mm'],
    ['ENG-22', 'shortPos_mm'],
  ];
  for (const [eng, id] of rows) {
    it(`${eng}: ${id} changes at least one output it claims to affect`, () => {
      const { changed, affects } = changedOutputs(id);
      expect(affects.length).toBeGreaterThan(0);
      expect(changed.length).toBeGreaterThan(0);
    });
  }

  it('ENG-23: legacy bug: beam 300 V to 270 V changes source power, frequency and detector reading', () => {
    const s = workingBench(2026, 'ideal');
    const a = s.outputs(10);
    s.do({ type: 'control', id: 'beamV', value: 270 }, 11);
    const b = s.outputs(12);
    expect(b.sourcePower_W).not.toBeCloseTo(a.sourcePower_W, 9);
    expect(b.freq_Hz).not.toBeCloseTo(a.freq_Hz, 3);
    expect(b.detectorV_V).not.toBeCloseTo(a.detectorV_V, 12);
  });
});

// ============================================================ Session, grader, report, config

describe('Session (ENG-24 to ENG-26)', () => {
  it('ENG-24: replay reproduces outputs, minima and stage; another seed differs', () => {
    const s = workingBench(2026, 'realistic');
    s.do({ type: 'recordFrequency', drum_mm: 10, f_user_Hz: s.truth(60).f_Hz }, 60);
    s.do({ type: 'control', id: 'carriage_mm', value: 40 }, 61);
    s.do({ type: 'recordMinimum', x_mm: 40 }, 62);
    s.do({ type: 'control', id: 'carriage_mm', value: 62 }, 63);
    s.do({ type: 'recordMinimum', x_mm: 62 }, 64);

    const replay = Session.replay(CFG, 2026, 'realistic', s.log);
    expect(replay.outputs(64)).toEqual(s.outputs(64));
    expect(replay.minima.map((m) => m.reading_V)).toEqual(s.minima.map((m) => m.reading_V));
    expect(replay.stage).toBe(s.stage);
    expect(logHash(replay.log)).toBe(logHash(s.log));

    const other = new Session(CFG, 4243, 'realistic');
    expect(other.f0_Hz).not.toBe(s.f0_Hz);
  });

  it('ENG-25: 30 student seeds give > 8 distinct frequencies, all in 8.8-9.8 GHz', () => {
    const fs = new Set<number>();
    for (let seed = 1; seed <= 30; seed++) {
      const f = sessionFrequency_Hz(CFG, seed);
      expect(f).toBeGreaterThanOrEqual(8.8e9 - 1);
      expect(f).toBeLessThanOrEqual(9.8e9 + 1);
      fs.add(f);
    }
    expect(fs.size).toBeGreaterThan(8);
  });

  it('ENG-26: reversed isolator cuts the signal ~40 dB; unbolted flanges give 0 V', () => {
    const s = workingBench(2026, 'ideal');
    const good = s.outputs(10).detectorV_V;
    expect(good).toBeGreaterThan(0);
    s.do({ type: 'control', id: 'isolatorReversed', value: true }, 11);
    const reversed = s.outputs(12).detectorV_V;
    expect(reversed / good).toBeLessThan(2e-4); // 40 dB

    s.do({ type: 'control', id: 'isolatorReversed', value: false }, 13);
    s.do({ type: 'link', links: linkChain(['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short'], false) }, 14);
    expect(s.outputs(15).detectorV_V).toBe(0);
  });
});

describe('Grader (ENG-27 to ENG-29, ENG-32)', () => {
  const wg = WG;
  const truth = fixtureTruth();
  const ctxClean = { backlash_mm: CFG.noise.realistic.backlash_mm, minima: [] as { x_mm: number; dip_dB: number; approach: number }[] };

  it('ENG-27: exact truth gold; +1% lambda_g pass; +3% fail', () => {
    const exact = verify(consistentSub(truth.f_Hz, truth.lambdaG_m), truth, TOL, ctxClean, wg);
    expect(exact.grade).toBe('gold');
    const p1 = verify(consistentSub(truth.f_Hz, truth.lambdaG_m * 1.01), truth, TOL, ctxClean, wg);
    expect(p1.grade).toBe('pass');
    const p3 = verify(consistentSub(truth.f_Hz, truth.lambdaG_m * 1.03), truth, TOL, ctxClean, wg);
    expect(p3.grade).toBe('fail');
  });

  it('ENG-28: classic mistakes each raise their hint', () => {
    const half = verify({ f_Hz: truth.f_Hz, lambdaG_m: truth.lambdaG_m / 2, fc_Hz: truth.fc_Hz }, truth, TOL, ctxClean, wg);
    expect(half.hints.some((h) => h.code === 'lambda-g-half')).toBe(true);

    const fcGuide = verify({ f_Hz: truth.f_Hz, lambdaG_m: truth.lambdaG_m, fc_Hz: C0 / truth.lambdaG_m }, truth, TOL, ctxClean, wg);
    expect(fcGuide.hints.some((h) => h.code === 'fc-is-guide-frequency')).toBe(true);

    const units = verify(consistentSub(truth.f_Hz, truth.lambdaG_m * 1000), truth, TOL, ctxClean, wg);
    expect(units.hints.some((h) => h.code === 'units')).toBe(true);

    const arith = verify({ f_Hz: truth.f_Hz, lambdaG_m: truth.lambdaG_m, fc_Hz: truth.fc_Hz * 1.01 }, truth, TOL, ctxClean, wg);
    expect(arith.hints.some((h) => h.code === 'arithmetic')).toBe(true);

    const ctxFaults = {
      backlash_mm: 0.02,
      minima: [
        { x_mm: truth.minimaRuler_mm[0]!, dip_dB: 1.2, approach: 1 }, // still tuned
        { x_mm: truth.minimaRuler_mm[1]!, dip_dB: 0.0, approach: -1 }, // other direction
      ],
    };
    const faults = verify(consistentSub(truth.f_Hz, truth.lambdaG_m), truth, TOL, ctxFaults, wg);
    expect(faults.hints.some((h) => h.code === 'wavemeter-not-detuned')).toBe(true);
    expect(faults.hints.some((h) => h.code === 'backlash-approach')).toBe(true);
  });

  it('ENG-29: fc uncertainty combines 2.055 x frequency and 1.055 x lambda_g; 3-sigma under 2%', () => {
    const b = uncertaintyBudget(wg, truth.f_Hz, TOL, CFG.noise.realistic.backlash_mm, truth.lambdaG_m);
    const { kf, kl } = wg.sensitivity(truth.f_Hz);
    expect(kf).toBeCloseTo(2.055, 2);
    expect(kl).toBeCloseTo(1.055, 2);
    expect(b.uFc_rel).toBeCloseTo(Math.hypot(kf * b.uF_rel, kl * b.uLambdaG_rel), 12);
    expect(TOL.goldSigmas * b.uFc_rel).toBeLessThan(0.02);
  });

  it('ENG-32: remaining hints each fire; a correct answer gives none', () => {
    const dbl = verify({ f_Hz: truth.f_Hz, lambdaG_m: truth.lambdaG_m * 2, fc_Hz: truth.fc_Hz }, truth, TOL, ctxClean, wg);
    expect(dbl.hints.some((h) => h.code === 'lambda-g-double')).toBe(true);

    const fcIsF = verify({ f_Hz: truth.f_Hz, lambdaG_m: truth.lambdaG_m, fc_Hz: truth.f_Hz }, truth, TOL, ctxClean, wg);
    expect(fcIsF.hints.some((h) => h.code === 'fc-is-f')).toBe(true);

    const shortG = verify({ f_Hz: truth.f_Hz, lambdaG_m: truth.lambda0_m * 0.9, fc_Hz: 6e9 }, truth, TOL, ctxClean, wg);
    expect(shortG.hints.some((h) => h.code === 'lambda-g-shorter-than-lambda0')).toBe(true);
    const eqG = verify({ f_Hz: truth.f_Hz, lambdaG_m: truth.lambda0_m, fc_Hz: 1e9 }, truth, TOL, ctxClean, wg);
    expect(eqG.hints.some((h) => h.code === 'lambda-g-is-lambda0')).toBe(true);

    const freqOff = verify(consistentSub(truth.f_Hz * 1.03, truth.lambdaG_m), truth, TOL, ctxClean, wg);
    expect(freqOff.hints.some((h) => h.code === 'frequency')).toBe(true);

    const ctxBad = { backlash_mm: 0.02, minima: [{ x_mm: truth.minimaRuler_mm[0]! + 3, dip_dB: 0, approach: 1 }] };
    const misplaced = verify(consistentSub(truth.f_Hz, truth.lambdaG_m), truth, TOL, ctxBad, wg);
    expect(misplaced.hints.some((h) => h.code === 'minimum-misplaced')).toBe(true);

    const correct = verify(consistentSub(truth.f_Hz, truth.lambdaG_m), truth, TOL, {
      backlash_mm: 0.02,
      minima: [
        { x_mm: truth.minimaRuler_mm[0]!, dip_dB: 0, approach: 1 },
        { x_mm: truth.minimaRuler_mm[1]!, dip_dB: 0, approach: 1 },
      ],
    }, wg);
    expect(correct.hints).toHaveLength(0);
    expect(correct.grade).toBe('gold');
  });
});

describe('Report and config (ENG-30, ENG-31)', () => {
  it('ENG-30: completed session: header, two readings, four checks, CSV, hash changes', () => {
    const s = workingBench(99, 'realistic');
    const f = s.truth(60).f_Hz;
    const lg = s.truth(60).lambdaG_m;
    s.do({ type: 'recordFrequency', drum_mm: 12, f_user_Hz: f }, 60);
    s.do({ type: 'control', id: 'carriage_mm', value: 40 }, 61);
    s.do({ type: 'recordMinimum', x_mm: 40 }, 62);
    const hashBefore = logHash(s.log);
    s.do({ type: 'control', id: 'carriage_mm', value: 40 + (lg * 1e3) / 2 }, 63);
    expect(logHash(s.log)).not.toBe(hashBefore); // a knob change changes the hash
    s.do({ type: 'recordMinimum', x_mm: 40 + (lg * 1e3) / 2 }, 64);
    const fc = Math.sqrt(f * f - (C0 / lg) ** 2);
    s.do({ type: 'submit', f_Hz: f, lambdaG_m: lg, fc_Hz: fc }, 65);

    const model = buildReport(s, 'student-99');
    expect(model.header.seed).toBe(99);
    expect(model.observations.readings.length).toBe(2);
    expect(model.verification!.checks.length).toBe(4);
    expect(model.calculations!.fc_Hz).toBeCloseTo(fc, 3);

    const csv = toCsv(model);
    expect(csv).toMatch(/# seed,99/);
    expect(csv.split('\n').filter((l) => l.startsWith('reading,')).length).toBe(2);
  });

  it('ENG-31: config.json valid; empty affects, missing provenance and 50% tolerance each fail', () => {
    const schema = JSON.parse(readFileSync(resolve('packages/engine/config.schema.json'), 'utf8'));
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validate = ajv.compile(schema);
    expect(validate(RAW)).toBe(true);

    const clone = (): typeof RAW => JSON.parse(JSON.stringify(RAW));
    const emptyAffects = clone();
    emptyAffects.controls[0].affects = [];
    expect(validate(emptyAffects)).toBe(false);

    const noProvenance = clone();
    delete noProvenance.models.klystron.provenance;
    expect(validate(noProvenance)).toBe(false);

    const wideTol = clone();
    wideTol.tolerances.fc_rel = 0.5;
    expect(validate(wideTol)).toBe(false);
  });
});
