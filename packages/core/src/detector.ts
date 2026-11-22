/**
 * Crystal (diode) detector. One law shared by the slotted-line probe, the SWR meter and
 * experiment E2 (architecture gap #8): V = K P / sqrt(1 + P/Pc).
 * For P << Pc this is the specification's square law V ∝ P; for P >> Pc it becomes linear
 * detection V ∝ sqrt(P). Local exponent n = d ln V / d ln P runs from 1 down to 1/2.
 */
export interface DetectorParams {
  K_V_per_W: number;
  Pc_W: number;
  /** Floor of the plunger mismatch factor: a badly tuned detector still passes some power. */
  mMin: number;
}

export class Detector {
  constructor(readonly p: DetectorParams) {}

  voltage_V(P_W: number, tuning = 1): number {
    const P = Math.max(P_W, 0) * tuning;
    return (this.p.K_V_per_W * P) / Math.sqrt(1 + P / this.p.Pc_W);
  }

  /** Local log-log slope: 1 in the square-law region, 0.5 when saturated. */
  localExponent(P_W: number): number {
    const r = Math.max(P_W, 0) / this.p.Pc_W;
    return 1 - r / (2 * (1 + r));
  }

  /** Plunger tuning factor in [mMin, 1], period lambdaG/2 in plunger travel. */
  tuning(plunger_mm: number, optimum_mm: number, lambdaG_m: number): number {
    const c = Math.cos((Math.PI * (plunger_mm - optimum_mm) * 1e-3) / (lambdaG_m / 2));
    return this.p.mMin + (1 - this.p.mMin) * c * c;
  }
}
