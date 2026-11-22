/** Passive components. Faults are physics, not special cases (AGENT.md rule 9). */

const dB = (x: number): number => Math.pow(10, -x / 10);

export class Isolator {
  constructor(readonly p: { forwardLoss_dB: number; reverseIsolation_dB: number }) {}
  /** Reversed is not a special case: it is 40 dB of loss. */
  gain(reversed: boolean): number {
    return dB(reversed ? this.p.reverseIsolation_dB : this.p.forwardLoss_dB);
  }
}

export class VariableAttenuator {
  constructor(readonly p: { insertionLoss_dB: number; maxDial_dB: number }) {}
  /** calErr is the hidden per-session dial calibration error (fraction of the dial reading). */
  gain(dial_dB: number, calErr: number): number {
    const d = Math.min(Math.max(dial_dB, 0), this.p.maxDial_dB);
    return dB(this.p.insertionLoss_dB + d * (1 + calErr));
  }
}
