/**
 * Absorption cavity wavemeter.
 *
 * The drum sets the cavity frequency through a printed chart; the real cavity deviates by a hidden
 * per-session fractional error (calErr), so two students reading the same drum get different truths.
 * T(f) = 1 - A / (1 + 4 Q^2 ((f - fcav)/fcav)^2); FWHM = fcav / Q.
 * The dip attenuates everything downstream (architecture gap #10), it is not display-only.
 */
export interface WavemeterParams {
  fLo_Hz: number;
  fHi_Hz: number;
  drumMax_mm: number;
  /** Mild nonlinearity of the printed chart, so the drum is not a straight line in frequency. */
  curvature: number;
  Q_L: number;
  A_dip: number;
}

export class Wavemeter {
  constructor(readonly p: WavemeterParams) {}

  /** The printed chart: the frequency the student reads for a drum setting. */
  nominalFreq_Hz(drum_mm: number): number {
    const u = Math.min(Math.max(drum_mm / this.p.drumMax_mm, 0), 1);
    return this.p.fLo_Hz + (this.p.fHi_Hz - this.p.fLo_Hz) * (u + this.p.curvature * u * (1 - u));
  }

  /** The physical cavity: the chart scaled by the instrument's hidden calibration error. */
  cavityFreq_Hz(drum_mm: number, calErr: number): number {
    return this.nominalFreq_Hz(drum_mm) * (1 + calErr);
  }

  /** Power transmission in (0, 1]; 1 means detuned. */
  transmission(fosc_Hz: number, drum_mm: number, calErr: number): number {
    const fc = this.cavityFreq_Hz(drum_mm, calErr);
    const d = (fosc_Hz - fc) / fc;
    return 1 - this.p.A_dip / (1 + 4 * this.p.Q_L ** 2 * d * d);
  }

  dipDepth_dB(fosc_Hz: number, drum_mm: number, calErr: number): number {
    return -10 * Math.log10(this.transmission(fosc_Hz, drum_mm, calErr));
  }

  /** Ground truth only: the drum setting at which the cavity resonates at f. */
  drumForFreq_mm(f_Hz: number, calErr: number): number {
    let lo = 0;
    let hi = this.p.drumMax_mm;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (this.cavityFreq_Hz(mid, calErr) < f_Hz) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }
}
