import type { WaveguideDispersion } from './waveguide';

export interface Complex {
  re: number;
  im: number;
}

export const gammaPolar = (mag: number, phase_rad: number): Complex => ({
  re: mag * Math.cos(phase_rad),
  im: mag * Math.sin(phase_rad),
});

/** A short circuit: Gamma = -1 = 1 * exp(j pi). */
export const SHORT: Complex = gammaPolar(1, Math.PI);
export const MATCHED: Complex = { re: 0, im: 0 };

export const gammaMag = (g: Complex): number => Math.hypot(g.re, g.im);

export const swrFromGamma = (g: Complex): number => {
  const m = gammaMag(g);
  return m >= 1 ? Infinity : (1 + m) / (1 - m);
};

/** Gamma of a purely resistive load giving standing-wave ratio S (S >= 1). */
export const gammaFromSwr = (S: number): Complex => ({ re: (S - 1) / (S + 1), im: 0 });

export const returnLoss_dB = (g: Complex): number => -20 * Math.log10(gammaMag(g));
export const mismatchLoss_dB = (g: Complex): number => -10 * Math.log10(1 - gammaMag(g) ** 2);

export interface SlottedLineParams {
  /** Wall attenuation, Np/m. Copper WR-90 near 10 GHz is about 0.0127 Np/m (0.11 dB/m). */
  alpha_NpPerM: number;
  /** Fraction of guide power the probe picks up at full insertion. */
  coupling: number;
  travel_mm: number;
}

export class SlottedLine {
  constructor(
    readonly wg: WaveguideDispersion,
    readonly p: SlottedLineParams,
  ) {}

  /**
   * |V(d)| relative to the incident amplitude at the load plane; d is the distance toward
   * the generator. With wall loss the forward wave grows as exp(+alpha d) looking back from
   * the load, so a short no longer gives an exact zero (architecture: "wall loss").
   */
  fieldMagnitude(d_m: number, f_Hz: number, gamma: Complex): number {
    const bd = this.wg.beta_radPerM(f_Hz) * d_m;
    const ep = Math.exp(this.p.alpha_NpPerM * d_m);
    const em = 1 / ep;
    const c = Math.cos(bd);
    const s = Math.sin(bd);
    const re = ep * c + em * (gamma.re * c + gamma.im * s);
    const im = ep * s + em * (gamma.im * c - gamma.re * s);
    return Math.hypot(re, im);
  }

  /** The ruler reads increasing toward the load. Null when the probe would sit past the load plane. */
  distanceFromLoad_m(xCarriage_mm: number, xLoad_mm: number): number | null {
    const d = (xLoad_mm - xCarriage_mm) * 1e-3;
    return d >= 0 ? d : null;
  }

  /** Analytic null positions on the ruler (mm), nearest the load first. Ground truth for scoring. */
  minimaRuler_mm(f_Hz: number, gamma: Complex, xLoad_mm: number, count: number): number[] {
    const beta = (2 * Math.PI) / this.wg.lambdaG_m(f_Hz);
    const phiL = Math.atan2(gamma.im, gamma.re);
    const out: number[] = [];
    for (let k = -4; out.length < count && k < 400; k++) {
      // Minimum where phiL - 2 beta d = -pi (mod 2 pi).
      const d = (phiL + Math.PI + 2 * Math.PI * k) / (2 * beta);
      if (d >= 0) out.push(xLoad_mm - d * 1e3);
    }
    return out.sort((a, b) => b - a);
  }
}
