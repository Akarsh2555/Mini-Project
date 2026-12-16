import { TWO_PI } from './constants';
import { gammaFromSwr, gammaMag, gammaPolar, type Complex } from './slottedline';

/** Load reflection coefficient Γ = (z − 1)/(z + 1) for normalized passive impedance z = Z/Z₀.
 * See Steer, Fundamentals of Microwave and RF Design, §8.3. */
export function gammaFromNormalizedImpedance(impedance: Complex): Complex | null {
  const { re, im } = impedance;
  if (!(re >= 0) || !Number.isFinite(re) || !Number.isFinite(im)) return null;

  // Evaluate 1 − 2/(z + 1) with a scaled denominator to avoid squaring large impedances.
  const scale = Math.max(re + 1, Math.abs(im));
  const real = (re + 1) / scale;
  const imaginary = im / scale;
  const factor = (2 / scale) / (real * real + imaginary * imaginary);
  return { re: 1 - factor * real, im: factor * imaginary };
}

/** Normalized impedance z = (1 + Γ)/(1 − Γ). The ideal open has no finite impedance. */
export function normalizedImpedanceFromGamma(reflection: Complex): Complex | null {
  const magnitude = gammaMag(reflection);
  if (!(magnitude <= 1 + Number.EPSILON)) return null;

  const distance = Math.hypot(1 - reflection.re, reflection.im);
  if (distance === 0) return null;
  const radius = Math.min(1, magnitude);
  // A rounded unit-magnitude reflection is still passive, with zero normalized resistance.
  const re = ((1 - radius) / distance) * ((1 + radius) / distance);
  const im = (2 * (reflection.im / distance)) / distance;
  return Number.isFinite(re) && Number.isFinite(im) ? { re, im } : null;
}

export interface SlottedLineImpedance {
  lambdaG_m: number;
  /** Signed ruler shift x(short reference) − x(load minimum). */
  shift_m: number;
  reflection: Complex;
  normalizedImpedance: Complex;
}

/**
 * NV9004 Experiment 4 (pp. 24–26), using SWR and two successive short minima.
 * The ruler increases toward the load, so x(short) − x(load) equals d(load) − d(short).
 */
export function impedanceFromSlottedLine(
  swr: number,
  loadMin_m: number,
  shortMinA_m: number,
  shortMinB_m: number,
): SlottedLineImpedance | null {
  if (!(swr >= 1) || ![loadMin_m, shortMinA_m, shortMinB_m].every(Number.isFinite)) return null;

  const spacing_m = Math.abs(shortMinA_m - shortMinB_m);
  const lambdaG_m = 2 * spacing_m;
  const shift_m = shortMinA_m - loadMin_m;
  if (!(lambdaG_m > 0) || !Number.isFinite(lambdaG_m) || !Number.isFinite(shift_m)) return null;

  // At a minimum arg(Γ) − 2βd = π (mod 2π). A short sets arg(Γ) = π and
  // β = 2π/λg, so a shift by one short-minimum spacing is one full rotation.
  const turnsFromShort = (shift_m % spacing_m) / spacing_m;
  const phase_rad = (turnsFromShort - Math.floor(turnsFromShort) - 0.5) * TWO_PI;
  const radius = swr === Infinity ? 1 : gammaFromSwr(swr).re;
  const reflection = gammaPolar(radius, phase_rad);
  const normalizedImpedance = normalizedImpedanceFromGamma(reflection);
  return normalizedImpedance ? { lambdaG_m, shift_m, reflection, normalizedImpedance } : null;
}
