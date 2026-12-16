import { describe, expect, it } from 'vitest';
import {
  SlottedLine, WaveguideDispersion, gammaFromNormalizedImpedance, impedanceFromSlottedLine,
  normalizedImpedanceFromGamma, swrFromGamma, type Complex,
} from './index';

function expectComplex(actual: Complex | null | undefined, expected: Complex) {
  expect(actual?.re).toBeCloseTo(expected.re, 10);
  expect(actual?.im).toBeCloseTo(expected.im, 10);
}

describe('Smith-chart impedance', () => {
  it('maps passive normalized resistance and reactance to the reflection plane and back', () => {
    expectComplex(gammaFromNormalizedImpedance({ re: 1, im: 1 }), { re: 0.2, im: 0.4 });
    expectComplex(gammaFromNormalizedImpedance({ re: 1, im: -1 }), { re: 0.2, im: -0.4 });
    expectComplex(normalizedImpedanceFromGamma({ re: 0.2, im: 0.4 }), { re: 1, im: 1 });
    expectComplex(normalizedImpedanceFromGamma({ re: 0.2, im: -0.4 }), { re: 1, im: -1 });
    expectComplex(normalizedImpedanceFromGamma({ re: 1 / 3, im: 0 }), { re: 2, im: 0 });
    expectComplex(normalizedImpedanceFromGamma({ re: -1 / 3, im: 0 }), { re: 0.5, im: 0 });
  });

  it.each([
    { reflection: { re: 0.2, im: 0.4 }, impedance: { re: 1, im: 1 } },
    { reflection: { re: 0.2, im: -0.4 }, impedance: { re: 1, im: -1 } },
  ])('recovers the reactance sign from actual slotted-line minima', ({ reflection, impedance }) => {
    const guide = new WaveguideDispersion();
    const line = new SlottedLine(guide, { alpha_NpPerM: 0, coupling: 0.01, travel_mm: 140 });
    const frequency_Hz = 9.4e9;
    const loadPlane_mm = 140;
    const [loadMin_mm] = line.minimaRuler_mm(frequency_Hz, reflection, loadPlane_mm, 1);
    const [shortMinA_mm, shortMinB_mm] = line.minimaRuler_mm(frequency_Hz, { re: -1, im: 0 }, loadPlane_mm, 2);
    if (loadMin_mm === undefined || shortMinA_mm === undefined || shortMinB_mm === undefined) {
      throw new Error('The reference bench must produce both short minima and a load minimum.');
    }
    const a_m = shortMinA_mm * 0.001;
    const b_m = shortMinB_mm * 0.001;
    const loadMin_m = loadMin_mm * 0.001;
    const swr = swrFromGamma(reflection);
    const fromA = impedanceFromSlottedLine(swr, loadMin_m, a_m, b_m);
    const fromB = impedanceFromSlottedLine(swr, loadMin_m, b_m, a_m);
    expect(fromA?.lambdaG_m).toBeCloseTo(guide.lambdaG_m(frequency_Hz), 10);
    expect(fromA?.shift_m).toBeCloseTo(a_m - loadMin_m, 10);
    expect(fromB?.shift_m).toBeCloseTo(b_m - loadMin_m, 10);
    expectComplex(fromA?.reflection, reflection);
    expectComplex(fromA?.normalizedImpedance, impedance);
    expectComplex(fromB?.normalizedImpedance, impedance);
  });

  it('handles matched, shorted, and purely reactive limits and the ideal open singularity', () => {
    const shortA_m = 0.125;
    const shortB_m = 0.0625;
    const matched = impedanceFromSlottedLine(1, 0.109375, shortA_m, shortB_m);
    expectComplex(matched?.reflection, { re: 0, im: 0 });
    expectComplex(matched?.normalizedImpedance, { re: 1, im: 0 });
    expectComplex(impedanceFromSlottedLine(Infinity, shortA_m, shortA_m, shortB_m)?.normalizedImpedance, { re: 0, im: 0 });
    expectComplex(impedanceFromSlottedLine(Infinity, 0.109375, shortA_m, shortB_m)?.normalizedImpedance, { re: 0, im: -1 });
    expect(impedanceFromSlottedLine(Infinity, 0.09375, shortA_m, shortB_m)).toBeNull();
    expect(impedanceFromSlottedLine(Infinity, 0.15625, shortA_m, shortB_m)).toBeNull();
    expect(normalizedImpedanceFromGamma({ re: 1, im: 0 })).toBeNull();
  });

  it('rejects invalid ratios, degenerate reference samples, and nonphysical passive inputs', () => {
    expect(impedanceFromSlottedLine(0.9, 0.1, 0.08, 0.12)).toBeNull();
    expect(impedanceFromSlottedLine(NaN, 0.1, 0.08, 0.12)).toBeNull();
    expect(impedanceFromSlottedLine(2, Infinity, 0.08, 0.12)).toBeNull();
    expect(impedanceFromSlottedLine(2, 0.1, 0.08, 0.08)).toBeNull();
    expect(gammaFromNormalizedImpedance({ re: -0.1, im: 0 })).toBeNull();
    expect(gammaFromNormalizedImpedance({ re: Infinity, im: 0 })).toBeNull();
    expect(normalizedImpedanceFromGamma({ re: 0.9, im: 0.5 })).toBeNull();
    expect(normalizedImpedanceFromGamma({ re: NaN, im: 0 })).toBeNull();
  });
});
