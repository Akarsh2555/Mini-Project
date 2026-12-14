/**
 * Physics core acceptance suite, CORE-01 to CORE-24.
 *
 * Specification: docs/source/02-test-suite.txt, table "Physics core tests (CORE-01 to CORE-24)".
 * Golden values: docs/source/01-architecture-and-agent.txt, "Golden values asserted by the tests".
 *
 * Rules honoured here (AGENT.md sections 3, 4, 8):
 *   - every test name carries its stable ID, so a failure report can quote it;
 *   - golden values are the ones from Pozar and the IITR klystron procedure, untouched;
 *   - model parameters come from experiments/cutoff-frequency/config.json;
 *   - randomised cases use fixed seeds. No Math.random, no Date.now, no clock anywhere.
 */

import { C0, WR90 } from './constants';
import { WaveguideDispersion } from './waveguide';
import { ReflexKlystron, type KlystronParams } from './klystron';
import { Wavemeter, type WavemeterParams } from './wavemeter';
import {
  SlottedLine,
  SHORT,
  gammaFromSwr,
  gammaMag,
  swrFromGamma,
  returnLoss_dB,
  mismatchLoss_dB,
  type Complex,
  type SlottedLineParams,
} from './slottedline';
import { Detector, type DetectorParams } from './detector';
import { mulberry32, hashString, uniformAt, gaussianAt, makeDrift } from './prng';

// ---------------------------------------------------------------------------
// Fixtures: experiments/cutoff-frequency/config.json, models block.
// 9.4 GHz is the spec's test fixture frequency (per-student f0 is drawn elsewhere).
// ---------------------------------------------------------------------------

const F_TEST_HZ = 9.4e9;

const KLYSTRON_PARAMS: KlystronParams = {
  anchor: { n: 1, vrMag_V: 205, v0_V: 300 },
  f0_Hz: F_TEST_HZ,
  kf_Hz_per_V: 1.5e6,
  kPush_Hz_per_V: 0.2e6,
  pAnchor_W: 0.025,
  sigmaAnchor_V: 7.64,
  v0Threshold_V: 150,
  powerExponent: 2.5,
  modeRolloff: 1,
  nMax: 5,
};

const WAVEMETER_PARAMS: WavemeterParams = {
  fLo_Hz: 8.2e9,
  fHi_Hz: 12.4e9,
  drumMax_mm: 40,
  curvature: 0.12,
  Q_L: 2000,
  A_dip: 0.4,
};

const DETECTOR_PARAMS: DetectorParams = { K_V_per_W: 1000, Pc_W: 0.001, mMin: 0.3 };

const LINE_PARAMS: SlottedLineParams = { alpha_NpPerM: 0.0127, coupling: 0.01, travel_mm: 150 };
const LOSSLESS_LINE_PARAMS: SlottedLineParams = { ...LINE_PARAMS, alpha_NpPerM: 0 };

const wg = new WaveguideDispersion(WR90.a_m, WR90.b_m);
const klystron = new ReflexKlystron(KLYSTRON_PARAMS);
const wavemeter = new Wavemeter(WAVEMETER_PARAMS);
const line = new SlottedLine(wg, LINE_PARAMS);
const idealLine = new SlottedLine(wg, LOSSLESS_LINE_PARAMS);
const detector = new Detector(DETECTOR_PARAMS);

/** Relative difference helper, used wherever the spec states a percentage band. */
const relDiff = (got: number, want: number): number => Math.abs(got - want) / Math.abs(want);

// ---------------------------------------------------------------------------
// Waveguide: CORE-01 to CORE-04
// ---------------------------------------------------------------------------

describe('Waveguide dispersion (CORE-01 to CORE-04)', () => {
  it('CORE-01: WR-90 at 9.4 GHz gives fc 6.5571 GHz, lambda_0 31.893 mm, lambda_g 44.51 mm', () => {
    // Pozar, Microwave Engineering App. I; report section 9.1.
    expect(C0).toBe(299_792_458); // SI exact; every golden value below descends from it
    expect(wg.fc_Hz).toBeCloseTo(C0 / (2 * WR90.a_m), 9);
    expect(relDiff(wg.fc_Hz, 6.5571e9)).toBeLessThan(1e-4); // within 0.01 %
    expect(relDiff(wg.lambda0_m(F_TEST_HZ), 31.893e-3)).toBeLessThan(1e-4); // within 0.01 %
    expect(relDiff(wg.lambdaG_m(F_TEST_HZ), 44.51e-3)).toBeLessThan(1e-3); // within 0.1 %

    // Spot values, so a regression reports the number that moved.
    expect(wg.fc_Hz / 1e9).toBeCloseTo(6.55714, 4);
    expect(wg.lambda0_m(F_TEST_HZ) * 1e3).toBeCloseTo(31.8928, 3);
    expect(wg.lambdaG_m(F_TEST_HZ) * 1e3).toBeCloseTo(44.5108, 3);
    expect(wg.lambdaG_m(F_TEST_HZ)).toBeGreaterThan(wg.lambda0_m(F_TEST_HZ));
  });

  it('CORE-02: round trip at 8.6, 9.4, 10.2, 11.9 GHz recovers fc to 1e-12 and lambda_c = 2a', () => {
    for (const f of [8.6e9, 9.4e9, 10.2e9, 11.9e9]) {
      const lambdaG = wg.lambdaG_m(f);
      const est = wg.cutoffFromMeasurement(f, lambdaG);
      expect(est).not.toBeNull();
      expect(relDiff(est!.fc_Hz, wg.fc_Hz)).toBeLessThan(1e-12);
      expect(relDiff(est!.fc_Hz, 6.557e9)).toBeLessThan(1e-4);
      expect(relDiff(est!.lambdaC_m, 2 * WR90.a_m)).toBeLessThan(1e-12);
      expect(relDiff(est!.lambdaC_m, wg.lambdaC_m)).toBeLessThan(1e-12);
    }
  });

  it('CORE-03: lambda_g at 6 GHz throws, (9.4 GHz, 30 mm) gives no fc, single mode at 9.4 but not 14 GHz', () => {
    expect(() => wg.lambdaG_m(6e9)).toThrow(RangeError);
    expect(() => wg.lambdaG_m(wg.fc_Hz)).toThrow(RangeError);
    expect(wg.evanescentAlpha_NpPerM(6e9)).toBeGreaterThan(0);

    // 30 mm is shorter than lambda_0 = 31.89 mm, so c/lambda_g > f: no physical cutoff.
    expect(wg.cutoffFromMeasurement(F_TEST_HZ, 0.03)).toBeNull();
    expect(wg.cutoffFromMeasurement(F_TEST_HZ, 0)).toBeNull();
    expect(wg.cutoffFromMeasurement(F_TEST_HZ, -0.04)).toBeNull();
    expect(wg.cutoffFromMeasurement(F_TEST_HZ, Number.NaN)).toBeNull();

    expect(wg.isSingleMode(F_TEST_HZ)).toBe(true);
    expect(wg.isSingleMode(14e9)).toBe(false); // above TE20 at c/a = 13.11 GHz
    expect(wg.isSingleMode(6e9)).toBe(false); // below TE10 cutoff
  });

  it('CORE-04: error sensitivity at 9.4 GHz is 2.055 on df/f and 1.055 on d(lambda_g)/lambda_g', () => {
    const { kf, kl } = wg.sensitivity(F_TEST_HZ);
    expect(kf).toBeCloseTo(2.05507, 4);
    expect(kl).toBeCloseTo(1.05507, 4);
    expect(kf - kl).toBeCloseTo(1, 12); // f^2 - (c/lg)^2 = fc^2, so the two coefficients differ by 1

    // Finite-difference check of the same derivatives through cutoffFromMeasurement.
    const lambdaG = wg.lambdaG_m(F_TEST_HZ);
    const fc0 = wg.cutoffFromMeasurement(F_TEST_HZ, lambdaG)!.fc_Hz;
    const h = 1e-6;

    const fcUpF = wg.cutoffFromMeasurement(F_TEST_HZ * (1 + h), lambdaG)!.fc_Hz;
    const fcDnF = wg.cutoffFromMeasurement(F_TEST_HZ * (1 - h), lambdaG)!.fc_Hz;
    const kfNum = (fcUpF - fcDnF) / (2 * h * fc0);
    expect(relDiff(kfNum, kf)).toBeLessThan(1e-5);

    const fcUpL = wg.cutoffFromMeasurement(F_TEST_HZ, lambdaG * (1 + h))!.fc_Hz;
    const fcDnL = wg.cutoffFromMeasurement(F_TEST_HZ, lambdaG * (1 - h))!.fc_Hz;
    const klNum = (fcUpL - fcDnL) / (2 * h * fc0);
    expect(relDiff(klNum, kl)).toBeLessThan(1e-5);

    // GUM combination uses the same coefficients.
    expect(wg.fcRelUncertainty(F_TEST_HZ, 0.001, 0.001)).toBeCloseTo(
      Math.hypot(kf * 0.001, kl * 0.001),
      15,
    );
  });
});

// ---------------------------------------------------------------------------
// Klystron: CORE-05 to CORE-10
it('calculates beam current from electron-gun geometry without clipping it', () => {
  const geometry = { emittingArea_m2: 1e-6, gap_m: 1e-3 };
  const supply = new ReflexKlystron({ ...KLYSTRON_PARAMS, beamGun: geometry });
  const wider = new ReflexKlystron({ ...KLYSTRON_PARAMS, beamGun: { ...geometry, emittingArea_m2: 200e-6 } });
  const longer = new ReflexKlystron({ ...KLYSTRON_PARAMS, beamGun: { ...geometry, gap_m: 2e-3 } });
  const fullCurrent = supply.supplyCurrent_A(300);
  expect(supply.supplyCurrent_A(0)).toBe(0);
  expect(fullCurrent * 1000).toBeCloseTo(12.13, 2);
  expect(supply.supplyCurrent_A(150) / fullCurrent).toBeCloseTo(0.5 ** 1.5, 12);
  expect(longer.supplyCurrent_A(300) / fullCurrent).toBeCloseTo(0.25, 12);
  expect(wider.supplyCurrent_A(300)).toBeGreaterThan(1.9);
  expect(wider.supplyCurrent_A(300) / fullCurrent).toBeCloseTo(200, 10);
});
// ---------------------------------------------------------------------------

describe('Reflex klystron (CORE-05 to CORE-10)', () => {
  it('CORE-05: anchor 300 V beam and -205 V repeller oscillates in mode 1 at 25 mW and 9.4 GHz', () => {
    const s = klystron.state(300, -205);
    expect(s.oscillating).toBe(true);
    expect(s.mode).toBe(1);
    expect(relDiff(s.power_W, 0.025)).toBeLessThan(1e-3); // 25 mW within 0.1 %
    expect(s.freq_Hz).toBeCloseTo(F_TEST_HZ, 0);
    expect(s.vrCentre_V).toBeCloseTo(-205, 9);
  });

  it('CORE-06: power at -214 V is half of the -205 V peak, matching the IITR 197 V to 215 V window', () => {
    const peak = klystron.state(300, -205).power_W;
    const half = klystron.state(300, -214).power_W;
    expect(relDiff(half / peak, 0.5)).toBeLessThan(0.02); // within 2 %
    expect(half / peak).toBeCloseTo(0.49965, 4);

    // The IITR procedure's window edges must both sit inside the mode, not off it.
    const lo = klystron.state(300, -197);
    const hi = klystron.state(300, -215);
    expect(lo.oscillating).toBe(true);
    expect(hi.oscillating).toBe(true);
    expect(lo.mode).toBe(1);
    expect(hi.mode).toBe(1);
    expect(lo.power_W / peak).toBeCloseTo(0.578, 3);
    expect(hi.power_W / peak).toBeCloseTo(0.425, 3);
    expect(lo.power_W / peak).toBeGreaterThan(0.4);
    expect(hi.power_W / peak).toBeGreaterThan(0.4);
  });

  it('CORE-07: beam voltage is live - 250 V moves the mode centre, drops power and shifts frequency', () => {
    const vc300 = klystron.modeCentre_V(1, 300)!;
    const vc250 = klystron.modeCentre_V(1, 250)!;
    expect(vc300).toBeCloseTo(-205, 9);
    expect(vc250).toBeCloseTo(-211.0, 1);
    // "Larger repeller voltage" means a larger magnitude, i.e. a more negative dial setting.
    expect(Math.abs(vc250)).toBeGreaterThan(Math.abs(vc300));
    expect(vc250).toBeLessThan(vc300);

    // Peak power falls with beam voltage.
    expect(klystron.peakPower_W(1, 250)).toBeLessThan(klystron.peakPower_W(1, 300));
    expect(klystron.peakPower_W(1, 200) / klystron.peakPower_W(1, 300)).toBeCloseTo(0.1967, 4);
    expect(klystron.peakPower_W(1, 200) / klystron.peakPower_W(1, 300)).toBeLessThan(0.25);

    // The old -205 V setting is now off centre, so it no longer reads the mode peak.
    const offCentre = klystron.state(250, -205);
    expect(offCentre.oscillating).toBe(true);
    expect(offCentre.power_W).toBeLessThan(klystron.peakPower_W(1, 250));
    expect(klystron.state(250, vc250).power_W).toBeGreaterThan(offCentre.power_W);

    // Beam-voltage pushing: 0.2 MHz/V over -50 V is -10 MHz.
    const fAt300 = klystron.state(300, vc300).freq_Hz;
    const fAt250 = klystron.state(250, vc250).freq_Hz;
    expect(fAt250 - fAt300).toBeCloseTo(-10e6, 0);
    expect(fAt250).not.toBe(fAt300);
  });

  it('CORE-08: thresholds and modes - off at 140 V, mode 2 near -21.4 V, mode 0 beyond -250 V, mode 3 only below 185 V', () => {
    expect(klystron.state(140, -205).oscillating).toBe(false);
    expect(klystron.state(140, -205).power_W).toBe(0);
    expect(klystron.state(160, klystron.modeCentre_V(1, 160) ?? -1).oscillating).toBe(true);

    expect(klystron.modeCentre_V(2, 300)!).toBeCloseTo(-21.3636, 3);
    expect(klystron.modeCentre_V(0, 300)!).toBeCloseTo(-878.3, 1);
    expect(klystron.modeCentre_V(0, 300)!).toBeLessThan(-250); // beyond the dial range

    expect(klystron.modeCentre_V(3, 300)).toBeNull(); // unreachable at 300 V
    expect(klystron.modeCentre_V(3, 170)).not.toBeNull();
    expect(klystron.modeCentre_V(3, 170)!).toBeCloseTo(-7.4, 1);
    expect(klystron.modeCentre_V(3, 185)!).toBeGreaterThan(-1.5); // the law puts the n=3 edge near 185 V

    // Mode 2 really is weaker than mode 1 (the (Na/N) roll-off).
    expect(klystron.peakPower_W(2, 300)).toBeLessThan(klystron.peakPower_W(1, 300));
    expect(klystron.state(300, -21.3636).mode).toBe(2);
  });

  it('CORE-09: dead states - positive repeller or zero beam gives no oscillation', () => {
    for (const s of [
      klystron.state(300, 5),
      klystron.state(300, 0),
      klystron.state(0, -205),
      klystron.state(0, 0),
      klystron.state(-10, -205),
    ]) {
      expect(s.oscillating).toBe(false);
      expect(s.power_W).toBe(0);
      expect(s.mode).toBeNull();
      expect(s.vrCentre_V).toBeNull();
    }
  });

  it('CORE-10: continuity - sweeping -230 V to -180 V in 0.1 V steps, power never jumps by 2 mW or more', () => {
    // Anti lookup-table guard: a piecewise map would show a step here.
    const steps = 500; // -230.0 ... -180.0 inclusive
    let prev = klystron.state(300, -230).power_W;
    let maxJump = 0;
    for (let i = 1; i <= steps; i++) {
      const vr = -230 + i * 0.1;
      const p = klystron.state(300, vr).power_W;
      maxJump = Math.max(maxJump, Math.abs(p - prev));
      prev = p;
    }
    expect(maxJump).toBeLessThan(2e-3);
    expect(maxJump).toBeGreaterThan(0); // the sweep really does move the power
  });
});

// ---------------------------------------------------------------------------
// Wavemeter: CORE-11 to CORE-13
// ---------------------------------------------------------------------------

describe('Absorption wavemeter (CORE-11 to CORE-13)', () => {
  const drum94 = wavemeter.drumForFreq_mm(F_TEST_HZ, 0);

  it('CORE-11: dip depth at resonance is 2.2 dB and transmission is 0.8 at f(1 + 1/2Q)', () => {
    const fcav = wavemeter.cavityFreq_Hz(drum94, 0);
    expect(relDiff(fcav, F_TEST_HZ)).toBeLessThan(1e-12);

    expect(wavemeter.transmission(fcav, drum94, 0)).toBeCloseTo(1 - WAVEMETER_PARAMS.A_dip, 12);
    expect(wavemeter.dipDepth_dB(fcav, drum94, 0)).toBeCloseTo(2.2185, 3);
    expect(wavemeter.dipDepth_dB(fcav, drum94, 0)).toBeGreaterThan(1.5); // spec band 1.5 to 3.0 dB
    expect(wavemeter.dipDepth_dB(fcav, drum94, 0)).toBeLessThan(3.0);

    // Half-depth point: 4 Q^2 d^2 = 1 when d = 1/(2Q).
    const halfOffset = 1 / (2 * WAVEMETER_PARAMS.Q_L);
    expect(wavemeter.transmission(fcav * (1 + halfOffset), drum94, 0)).toBeCloseTo(0.8, 12);
    expect(wavemeter.transmission(fcav * (1 - halfOffset), drum94, 0)).toBeCloseTo(0.8, 12);
  });

  it('CORE-12: far from resonance the dip is under 0.01 dB', () => {
    for (const f of [9.0e9, 8.6e9, 9.8e9, 10.5e9]) {
      expect(wavemeter.dipDepth_dB(f, drum94, 0)).toBeLessThan(0.01);
    }
    expect(wavemeter.transmission(9.0e9, drum94, 0)).toBeGreaterThan(0.999);
    // Monotonic approach: closer to resonance is always a deeper dip.
    expect(wavemeter.dipDepth_dB(9.39e9, drum94, 0)).toBeGreaterThan(
      wavemeter.dipDepth_dB(9.0e9, drum94, 0),
    );
  });

  it('CORE-13: the drum chart rises monotonically over 0 to 40 mm and round trips 9.4 GHz', () => {
    let prev = wavemeter.nominalFreq_Hz(0);
    expect(prev).toBeCloseTo(WAVEMETER_PARAMS.fLo_Hz, 3);
    for (let i = 1; i <= 400; i++) {
      const f = wavemeter.nominalFreq_Hz(i * 0.1);
      expect(f).toBeGreaterThan(prev);
      prev = f;
    }
    expect(prev).toBeCloseTo(WAVEMETER_PARAMS.fHi_Hz, 3);

    expect(drum94).toBeGreaterThan(0);
    expect(drum94).toBeLessThan(WAVEMETER_PARAMS.drumMax_mm);
    expect(relDiff(wavemeter.nominalFreq_Hz(drum94), F_TEST_HZ)).toBeLessThan(1e-12);

    // With a calibration error the physical cavity and the printed chart part company.
    const drumErr = wavemeter.drumForFreq_mm(F_TEST_HZ, 0.001);
    expect(relDiff(wavemeter.cavityFreq_Hz(drumErr, 0.001), F_TEST_HZ)).toBeLessThan(1e-12);
    expect(wavemeter.nominalFreq_Hz(drumErr)).toBeLessThan(F_TEST_HZ);
  });
});

// ---------------------------------------------------------------------------
// Slotted line: CORE-14 to CORE-17
// ---------------------------------------------------------------------------

describe('Slotted line (CORE-14 to CORE-17)', () => {
  const lambdaG = wg.lambdaG_m(F_TEST_HZ);
  const X_LOAD_MM = 200;

  it('CORE-14: a short circuit gives at least 4 minima spaced lambda_g/2 and a null at the load plane', () => {
    const minima = line.minimaRuler_mm(F_TEST_HZ, SHORT, X_LOAD_MM, 5);
    expect(minima.length).toBeGreaterThanOrEqual(4);

    const halfLg_mm = (lambdaG / 2) * 1e3;
    expect(halfLg_mm).toBeCloseTo(22.2554, 3);
    for (let i = 1; i < minima.length; i++) {
      const spacing = minima[i - 1]! - minima[i]!;
      expect(Math.abs(spacing - halfLg_mm)).toBeLessThan(0.11);
    }

    // The ruler reads toward the load, so the first entry is the load plane itself.
    expect(minima[0]!).toBeCloseTo(X_LOAD_MM, 9);
    expect(line.fieldMagnitude(0, F_TEST_HZ, SHORT)).toBeLessThan(1e-12);

    // Each analytic minimum really is a local minimum of the field.
    for (const x of minima) {
      const d = line.distanceFromLoad_m(x, X_LOAD_MM)!;
      const here = line.fieldMagnitude(d, F_TEST_HZ, SHORT);
      expect(here).toBeLessThan(line.fieldMagnitude(d + 1e-3, F_TEST_HZ, SHORT));
    }
  });

  it('CORE-15: a resistive load with SWR 2 gives |Gamma| 1/3, field ratio 2, 9.54 dB return loss, 0.51 dB mismatch loss', () => {
    const g = gammaFromSwr(2);
    expect(gammaMag(g)).toBeCloseTo(1 / 3, 12);
    expect(swrFromGamma(g)).toBeCloseTo(2, 12);
    expect(returnLoss_dB(g)).toBeCloseTo(9.54, 2);
    expect(mismatchLoss_dB(g)).toBeCloseTo(0.51, 2);

    // Field max/min over one guide wavelength. Wall loss would tilt the envelope, so the
    // ideal ratio is checked on a lossless line and the lossy line only to ~0.5 %.
    const ratioOver = (l: SlottedLine): number => {
      const N = 20000; // divisible by 4, so the exact max and min positions are sampled
      let max = -Infinity;
      let min = Infinity;
      for (let i = 0; i <= N; i++) {
        const v = l.fieldMagnitude((i / N) * lambdaG, F_TEST_HZ, g);
        if (v > max) max = v;
        if (v < min) min = v;
      }
      return max / min;
    };
    expect(ratioOver(idealLine)).toBeCloseTo(2, 9);
    expect(relDiff(ratioOver(line), 2)).toBeLessThan(0.005);
  });

  it('CORE-16: the field equals |1 + Gamma e^(j(phi - 2 beta d))| to 1e-12 at three positions', () => {
    const g: Complex = gammaFromSwr(2.5);
    const mag = gammaMag(g);
    const phi = Math.atan2(g.im, g.re);
    const beta = wg.beta_radPerM(F_TEST_HZ);

    for (const d of [0, lambdaG / 8, 0.0731]) {
      // Spec form, written out directly from the expression in the test table.
      const re = 1 + mag * Math.cos(phi - 2 * beta * d);
      const im = mag * Math.sin(phi - 2 * beta * d);
      const spec = Math.hypot(re, im);
      // Class form with alpha = 0: |e^(j beta d) + Gamma e^(-j beta d)| = |1 + Gamma e^(-2 j beta d)|,
      // and since Gamma = |Gamma| e^(j phi) that is exactly the spec expression above.
      expect(Math.abs(idealLine.fieldMagnitude(d, F_TEST_HZ, g) - spec)).toBeLessThan(1e-12);
    }

    // Same identity for a complex Gamma, so the phase term is genuinely exercised.
    const gc: Complex = { re: 0.25 * Math.cos(1.1), im: 0.25 * Math.sin(1.1) };
    const phic = Math.atan2(gc.im, gc.re);
    for (const d of [0.005, lambdaG / 3, 0.0412]) {
      const spec = Math.hypot(
        1 + 0.25 * Math.cos(phic - 2 * beta * d),
        0.25 * Math.sin(phic - 2 * beta * d),
      );
      expect(Math.abs(idealLine.fieldMagnitude(d, F_TEST_HZ, gc) - spec)).toBeLessThan(1e-12);
    }
  });

  it('CORE-17: with 0.0127 Np/m of wall loss a short no longer gives an exact zero', () => {
    expect(LINE_PARAMS.alpha_NpPerM).toBeCloseTo(0.0127, 12);

    // At the load plane both travelling waves have the same amplitude, so the null survives.
    expect(line.fieldMagnitude(0, F_TEST_HZ, SHORT)).toBeLessThan(1e-12);

    // One half-wavelength back and further, the forward wave is the larger of the two.
    for (const k of [1, 2, 3]) {
      const d = (k * lambdaG) / 2;
      const lossy = line.fieldMagnitude(d, F_TEST_HZ, SHORT);
      const ideal = idealLine.fieldMagnitude(d, F_TEST_HZ, SHORT);
      expect(ideal).toBeLessThan(1e-12); // lossless short: an exact zero
      expect(lossy).toBeGreaterThan(1e-6); // lossy short: no longer zero
      expect(lossy).toBeLessThan(1e-2); // but still a deep null, tens of dB down
      expect(lossy).toBeCloseTo(2 * Math.sinh(LINE_PARAMS.alpha_NpPerM * d), 9);
    }

    // The null depth below the neighbouring antinode is large but finite.
    const antinode = line.fieldMagnitude(lambdaG / 4, F_TEST_HZ, SHORT);
    const nullDepth_dB = 20 * Math.log10(antinode / line.fieldMagnitude(lambdaG / 2, F_TEST_HZ, SHORT));
    expect(nullDepth_dB).toBeGreaterThan(40);
    expect(Number.isFinite(nullDepth_dB)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Detector: CORE-18, CORE-19
// ---------------------------------------------------------------------------

describe('Crystal detector (CORE-18, CORE-19)', () => {
  it('CORE-18: ratio 2 for doubled power at 10 nW, ratio 2 for quadrupled power at 0.1 W, exponent 1 then 0.5', () => {
    // Square-law region, P << Pc: V proportional to P.
    const sq = detector.voltage_V(2e-8) / detector.voltage_V(1e-8);
    expect(sq).toBeCloseTo(2, 4);

    // Saturated region, P >> Pc: V proportional to sqrt(P), so four times the power doubles V.
    const lin = detector.voltage_V(0.4) / detector.voltage_V(0.1);
    expect(relDiff(lin, 2)).toBeLessThan(0.01);

    expect(detector.localExponent(1e-9)).toBeCloseTo(1, 4);
    expect(detector.localExponent(1)).toBeCloseTo(0.5, 3);
    expect(detector.localExponent(DETECTOR_PARAMS.Pc_W)).toBeCloseTo(0.75, 12);

    // Monotonic in power, and never negative.
    let prev = 0;
    for (let i = 0; i <= 200; i++) {
      const v = detector.voltage_V(10 ** (-10 + i * 0.05));
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
    expect(detector.voltage_V(0)).toBe(0);
    expect(detector.voltage_V(-1)).toBe(0);
  });

  it('CORE-19: plunger tuning peaks at 1 at match, repeats every lambda_g/2 and is 0.3 at lambda_g/4', () => {
    const lambdaG = wg.lambdaG_m(F_TEST_HZ);
    const halfLg_mm = (lambdaG / 2) * 1e3;
    const opt = 12.5;

    expect(detector.tuning(opt, opt, lambdaG)).toBeCloseTo(1, 12);
    expect(detector.tuning(opt + halfLg_mm, opt, lambdaG)).toBeCloseTo(1, 12);
    expect(detector.tuning(opt - halfLg_mm, opt, lambdaG)).toBeCloseTo(1, 12);
    expect(detector.tuning(opt + halfLg_mm / 2, opt, lambdaG)).toBeCloseTo(DETECTOR_PARAMS.mMin, 12);
    expect(detector.tuning(opt - halfLg_mm / 2, opt, lambdaG)).toBeCloseTo(DETECTOR_PARAMS.mMin, 12);

    // Periodic everywhere, not just at the peak, and always inside [mMin, 1].
    for (let i = 0; i <= 100; i++) {
      const x = i * 0.3;
      expect(detector.tuning(x + halfLg_mm, opt, lambdaG)).toBeCloseTo(
        detector.tuning(x, opt, lambdaG),
        12,
      );
      const m = detector.tuning(x, opt, lambdaG);
      expect(m).toBeGreaterThanOrEqual(DETECTOR_PARAMS.mMin - 1e-12);
      expect(m).toBeLessThanOrEqual(1 + 1e-12);
    }
  });
});

// ---------------------------------------------------------------------------
// Determinism: CORE-20 to CORE-24
// ---------------------------------------------------------------------------

describe('Counter-based randomness (CORE-20 to CORE-24)', () => {
  it('CORE-20: mulberry32 with the same seed gives the same five numbers', () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    const first = [a(), a(), a(), a(), a()];
    const second = [b(), b(), b(), b(), b()];
    expect(first).toEqual(second);
    for (const x of first) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
    // A different seed gives a different stream.
    const c = mulberry32(12346);
    expect([c(), c(), c(), c(), c()]).not.toEqual(first);
  });

  it('CORE-21: counter-based noise is order free - forward and reversed event order agree, other channels differ', () => {
    const SEED = 0xc0ffee;
    const indices = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

    const forward = indices.map((i) => gaussianAt(SEED, 'detector', i));
    const reverse: number[] = [];
    for (let k = indices.length - 1; k >= 0; k--) reverse[k] = gaussianAt(SEED, 'detector', indices[k]!);
    expect(reverse).toEqual(forward);

    // Interleaving other draws between them changes nothing either.
    const interleaved = indices.map((i) => {
      gaussianAt(SEED, 'scratch', i * 7);
      uniformAt(SEED, 'scratch', i);
      return gaussianAt(SEED, 'detector', i);
    });
    expect(interleaved).toEqual(forward);

    const otherChannel = indices.map((i) => gaussianAt(SEED, 'carriage', i));
    const otherSeed = indices.map((i) => gaussianAt(SEED + 1, 'detector', i));
    expect(otherChannel).not.toEqual(forward);
    expect(otherSeed).not.toEqual(forward);
    expect(uniformAt(SEED, 'detector', 3, 0)).not.toBe(uniformAt(SEED, 'detector', 3, 1));
  });

  it('CORE-22: 20 000 draws give mean under 0.03, sigma within 0.03 of 1, lag-1 correlation under 0.03, uniforms in [0, 1)', () => {
    const SEED = 20260101;
    const N = 20000;
    const g: number[] = new Array(N);
    for (let i = 0; i < N; i++) g[i] = gaussianAt(SEED, 'detector.mult', i);

    const mean = g.reduce((a, x) => a + x, 0) / N;
    const variance = g.reduce((a, x) => a + (x - mean) ** 2, 0) / (N - 1);
    const sd = Math.sqrt(variance);
    let cov = 0;
    for (let i = 1; i < N; i++) cov += (g[i]! - mean) * (g[i - 1]! - mean);
    const lag1 = cov / ((N - 1) * variance);

    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(Math.abs(sd - 1)).toBeLessThan(0.03);
    expect(Math.abs(lag1)).toBeLessThan(0.03);

    for (let i = 0; i < N; i++) {
      const u = uniformAt(SEED, 'vernier', i);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
    }
  });

  it('CORE-23: drift stays within 2e-4 over 3000 s, reaches above 0.5e-4, and repeats for the same time', () => {
    const AMP = 2e-4;
    const drift = makeDrift(987654321, 'freq.wander', AMP);

    let maxAbs = 0;
    for (let i = 0; i <= 6000; i++) {
      const t = i * 0.5; // 0 to 3000 s
      const d = drift(t);
      expect(Math.abs(d)).toBeLessThanOrEqual(AMP);
      maxAbs = Math.max(maxAbs, Math.abs(d));
    }
    expect(maxAbs).toBeGreaterThan(0.5e-4);

    // Pure function of time: no hidden state, no clock.
    for (const t of [0, 7.5, 123.25, 1000, 2999.5]) {
      expect(drift(t)).toBe(drift(t));
      expect(makeDrift(987654321, 'freq.wander', AMP)(t)).toBe(drift(t));
    }
    expect(makeDrift(987654322, 'freq.wander', AMP)(1000)).not.toBe(drift(1000));
  });

  it('CORE-24: a student ID hashes the same each time and neighbouring IDs differ', () => {
    expect(hashString('student01')).toBe(hashString('student01'));
    expect(hashString('student01')).not.toBe(hashString('student02'));
    expect(hashString('student02')).not.toBe(hashString('student03'));
    expect(hashString('')).toBe(hashString(''));

    const ids = ['student01', 'student02', 'student03', 'student10', 'Student01', '21118001', '21118002'];
    const hashes = ids.map(hashString);
    expect(new Set(hashes).size).toBe(ids.length);
    for (const h of hashes) {
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(0xffffffff);
    }

    // The seed really does change the bench: two neighbouring IDs see different noise.
    expect(gaussianAt(hashString('student01'), 'detector', 0)).not.toBe(
      gaussianAt(hashString('student02'), 'detector', 0),
    );
  });
});
