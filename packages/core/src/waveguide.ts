import { C0, EPSILON_0_F_per_m, WR90, TWO_PI } from './constants';

/** Dominant-mode (TE10) dispersion of a rectangular waveguide. Pozar ch. 3. */
export interface CutoffEstimate {
  fc_Hz: number;
  lambdaC_m: number;
}

export class WaveguideDispersion {
  constructor(
    readonly a_m: number = WR90.a_m,
    readonly b_m: number = WR90.b_m,
  ) {
    if (!(a_m > b_m && b_m > 0)) throw new RangeError('need a > b > 0');
  }

  /** TE10 cutoff wavelength = 2a. */
  get lambdaC_m(): number {
    return 2 * this.a_m;
  }

  /** fc = c / 2a. WR-90: 6.5571 GHz. */
  get fc_Hz(): number {
    return C0 / (2 * this.a_m);
  }

  /** First higher-order mode TE20 at c/a: above it the guide is no longer single-mode. */
  get fcTE20_Hz(): number {
    return C0 / this.a_m;
  }

  isSingleMode(f_Hz: number): boolean {
    return f_Hz > this.fc_Hz && f_Hz < this.fcTE20_Hz;
  }

  lambda0_m(f_Hz: number): number {
    return C0 / f_Hz;
  }

  /** lambda_g = c / sqrt(f^2 - fc^2). Always longer than lambda_0 above cutoff. */
  lambdaG_m(f_Hz: number): number {
    if (!(f_Hz > this.fc_Hz)) throw new RangeError(`f=${f_Hz} Hz is at or below cutoff ${this.fc_Hz} Hz`);
    return C0 / Math.sqrt(f_Hz * f_Hz - this.fc_Hz * this.fc_Hz);
  }

  beta_radPerM(f_Hz: number): number {
    return TWO_PI / this.lambdaG_m(f_Hz);
  }

  /** Air-filled TE10 transverse E/H ratio, Z_TE = η₀ k₀/β = η₀ λg/λ₀ (Pozar ch. 3). */
  te10WaveImpedance_ohm(f_Hz: number): number | null {
    if (!Number.isFinite(f_Hz) || f_Hz <= this.fc_Hz) return null;
    const eta0_ohm = 1 / (C0 * EPSILON_0_F_per_m);
    return eta0_ohm * this.lambdaG_m(f_Hz) / this.lambda0_m(f_Hz);
  }

  /** Below cutoff the field decays: alpha = 2 pi sqrt((1/lc)^2 - (1/l0)^2). */
  evanescentAlpha_NpPerM(f_Hz: number): number {
    if (f_Hz >= this.fc_Hz) return 0;
    return TWO_PI * Math.sqrt(1 / this.lambdaC_m ** 2 - 1 / this.lambda0_m(f_Hz) ** 2);
  }

  /** The experiment's own formula: fc = sqrt(f^2 - (c/lambda_g)^2). Null when no physical solution. */
  cutoffFromMeasurement(f_Hz: number, lambdaG_m: number): CutoffEstimate | null {
    if (!(lambdaG_m > 0) || !Number.isFinite(lambdaG_m) || !Number.isFinite(f_Hz)) return null;
    const g = C0 / lambdaG_m;
    if (!(f_Hz > g)) return null;
    const fc = Math.sqrt(f_Hz * f_Hz - g * g);
    return { fc_Hz: fc, lambdaC_m: C0 / fc };
  }

  /** d(fc)/fc = kf d(f)/f + kl d(lambdaG)/lambdaG at the operating point. At 9.4 GHz: 2.055, 1.055. */
  sensitivity(f_Hz: number): { kf: number; kl: number } {
    const g2 = (C0 / this.lambdaG_m(f_Hz)) ** 2;
    const fc2 = f_Hz * f_Hz - g2;
    return { kf: (f_Hz * f_Hz) / fc2, kl: g2 / fc2 };
  }

  /** GUM combined relative uncertainty of fc from uncorrelated relative uncertainties. */
  fcRelUncertainty(f_Hz: number, uF_rel: number, uLambdaG_rel: number): number {
    const { kf, kl } = this.sensitivity(f_Hz);
    return Math.hypot(kf * uF_rel, kl * uLambdaG_rel);
  }
}
