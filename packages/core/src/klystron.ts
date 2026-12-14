import { ELECTRON_MASS_kg, ELEMENTARY_CHARGE_C, EPSILON_0_F_per_m } from './constants';

/**
 * Reflex klystron, modelled from the transit-time condition rather than from a table.
 *
 * Oscillation needs the round-trip transit angle in the repeller space to be
 * theta = 2 pi (n + 3/4). For a planar repeller the transit time scales as
 * sqrt(V0) / (|Vr| + V0), so the centre of mode n obeys
 *
 *      |Vr| + V0 = Kc sqrt(V0) / (n + 3/4)
 *
 * with one constant Kc fixed by a single observed anchor. Architecture gap #1: the
 * specification's fixed mode centre reproduces the legacy dead beam-voltage knob, so the
 * transit-time law is used instead and V0 moves the mode, the power and the frequency.
 */
export interface KlystronParams {
  /** One observed mode used to fix Kc: n=1 at |Vr| = 205 V when V0 = 300 V (IITR procedure). */
  anchor: { n: number; vrMag_V: number; v0_V: number };
  /** Frequency at mode centre for the anchor beam voltage; drawn per session from the seed. */
  f0_Hz: number;
  /** Electronic tuning slope d f / d Vr. */
  kf_Hz_per_V: number;
  /** Beam-voltage pushing d f / d V0. */
  kPush_Hz_per_V: number;
  pAnchor_W: number;
  sigmaAnchor_V: number;
  /** Starting-current threshold: below this beam voltage the tube cannot oscillate. */
  v0Threshold_V: number;
  /** 2.5 for a space-charge-limited beam (Child-Langmuir current times voltage). */
  powerExponent: number;
  /** P_n ~ (Na/N)^modeRolloff: higher modes are weaker. */
  modeRolloff: number;
  nMax: number;
  /** Electron-gun dimensions for the planar, space-charge-limited model. */
  beamGun?: { emittingArea_m2: number; gap_m: number };
}

export interface KlystronState {
  oscillating: boolean;
  power_W: number;
  freq_Hz: number;
  mode: number | null;
  vrCentre_V: number | null;
}

const OFF: KlystronState = { oscillating: false, power_W: 0, freq_Hz: 0, mode: null, vrCentre_V: null };
const OSC_MIN_W = 1e-6;

export class ReflexKlystron {
  private readonly kc: number;
  private readonly sTheta: number;
  private readonly perveance_A_per_V32: number;

  constructor(readonly p: KlystronParams) {
    const Na = p.anchor.n + 0.75;
    this.kc = ((p.anchor.vrMag_V + p.anchor.v0_V) * Na) / Math.sqrt(p.anchor.v0_V);
    // Mode width expressed as a fraction of the transit parameter, so it scales with the mode.
    this.sTheta = (p.sigmaAnchor_V * Na) / (p.anchor.vrMag_V + p.anchor.v0_V);
    const gun = p.beamGun;
    if (gun && (!Number.isFinite(gun.emittingArea_m2) || gun.emittingArea_m2 <= 0 || !Number.isFinite(gun.gap_m) || gun.gap_m <= 0)) {
      throw new RangeError('The electron gun requires a positive emitting area and gap.');
    }
    this.perveance_A_per_V32 = gun ? (4 / 9) * EPSILON_0_F_per_m *
      Math.sqrt((2 * ELEMENTARY_CHARGE_C) / ELECTRON_MASS_kg) * (gun.emittingArea_m2 / gun.gap_m ** 2) : 0;
  }

  /** Signed repeller voltage at the centre of mode n for beam voltage V0, or null if unreachable. */
  modeCentre_V(n: number, v0_V: number): number | null {
    if (v0_V <= 0) return null;
    const mag = (this.kc * Math.sqrt(v0_V)) / (n + 0.75) - v0_V;
    return mag > 0 ? -mag : null;
  }

  sigma_V(n: number, v0_V: number): number {
    return (this.sTheta * this.kc * Math.sqrt(v0_V)) / (n + 0.75) ** 2;
  }

  /** Starting-current gate: no oscillation below v0Threshold_V, smooth above it. */
  private gate(v0: number): number {
    if (v0 <= 0) return 0;
    return Math.max(0, 1 - Math.pow(this.p.v0Threshold_V / v0, 1.5));
  }

  peakPower_W(n: number, v0_V: number): number {
    const p = this.p;
    const g0 = this.gate(p.anchor.v0_V);
    if (v0_V <= 0 || g0 === 0) return 0;
    return (
      p.pAnchor_W *
      Math.pow(v0_V / p.anchor.v0_V, p.powerExponent) *
      (this.gate(v0_V) / g0) *
      Math.pow((p.anchor.n + 0.75) / (n + 0.75), p.modeRolloff)
    );
  }

  /** Child–Langmuir law for a planar gun. This is the beam current, separate from heater current. */
  supplyCurrent_A(v0_V: number): number {
    if (!Number.isFinite(v0_V) || v0_V <= 0) return 0;
    return this.perveance_A_per_V32 * v0_V ** 1.5;
  }

  /** v0_V >= 0 beam voltage; vr_V <= 0 repeller voltage as set on the supply dial. */
  state(v0_V: number, vr_V: number, selectedMode?: number): KlystronState {
    if (v0_V <= 0 || vr_V >= 0) return OFF;
    let total = 0;
    let best = 0;
    let bestN: number | null = null;
    let bestVc = 0;
    for (let n = 0; n <= this.p.nMax; n++) {
      if (selectedMode !== undefined && selectedMode !== n) continue;
      const vc = this.modeCentre_V(n, v0_V);
      if (vc === null) continue;
      const s = this.sigma_V(n, v0_V);
      const pn = this.peakPower_W(n, v0_V) * Math.exp(-((vr_V - vc) ** 2) / (2 * s * s));
      total += pn;
      if (pn > best) {
        best = pn;
        bestN = n;
        bestVc = vc;
      }
    }
    if (bestN === null || total < OSC_MIN_W) return OFF;
    const f =
      this.p.f0_Hz +
      this.p.kf_Hz_per_V * (vr_V - bestVc) +
      this.p.kPush_Hz_per_V * (v0_V - this.p.anchor.v0_V);
    return { oscillating: true, power_W: total, freq_Hz: f, mode: bestN, vrCentre_V: bestVc };
  }
}
