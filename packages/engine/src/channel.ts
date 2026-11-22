import { makeDrift, gaussianAt, uniformAt, type BenchEnvironment } from '@lab/core';

export type NoiseProfile = 'ideal' | 'realistic';

export interface ChannelConfig {
  freqWanderRel: number;
  detMultSigma: number;
  detAddSigmaFS: number;
  meterQuantise: boolean;
  backlash_mm: number;
  wavemeterCalBound: number;
  attenuatorCalBound: number;
  vernier_mm: number;
  meterFullScale_V: number;
  meterDivisions: number;
  loadPlaneBase_mm: number;
}

/**
 * The only place randomness enters the lab.
 * reading = quantise( true * (1 + mult*g1) + add*FS*g2 ), every draw pure in (seed, channel, eventId),
 * so the same user action always gives the same number however often the UI redraws
 * (AGENT.md rule 7: determinism).
 */
export class MeasurementChannel {
  private readonly wander: (t: number) => number;
  private readonly wmCal: number;
  private readonly attCal: number;
  private readonly plunger: number;

  constructor(
    readonly seed: number,
    readonly profile: NoiseProfile,
    readonly cfg: ChannelConfig,
  ) {
    this.wander = makeDrift(seed, 'klystron.f', cfg.freqWanderRel);
    this.wmCal = cfg.wavemeterCalBound * (2 * uniformAt(seed, 'cal.wavemeter', 0) - 1);
    this.attCal = cfg.attenuatorCalBound * (2 * uniformAt(seed, 'cal.attenuator', 0) - 1);
    // Hidden set-up: the detector plunger optimum is drawn in both profiles, so even ideal
    // students have to tune the detector.
    this.plunger = 3 + 10 * uniformAt(seed, 'detector.plunger', 0);
  }

  /** Hidden per-session truth at bench time t (seconds). */
  environment(t_s: number): BenchEnvironment {
    return {
      freqWander: this.wander(t_s),
      wavemeterCalErr: this.wmCal,
      attenuatorCalErr: this.attCal,
      detectorOptimum_mm: this.plunger,
      loadPlaneBase_mm: this.cfg.loadPlaneBase_mm,
    };
  }

  /** Meter or CRO reading, tied to the user action (eventId) that caused it. */
  readMeter(trueV: number, eventId: number): number {
    const c = this.cfg;
    const v =
      trueV * (1 + c.detMultSigma * gaussianAt(this.seed, 'det.mult', eventId)) +
      c.detAddSigmaFS * c.meterFullScale_V * gaussianAt(this.seed, 'det.add', eventId);
    const noisy = Math.max(0, v);
    if (!c.meterQuantise) return noisy;
    const q = c.meterFullScale_V / c.meterDivisions;
    return Math.round(noisy / q) * q;
  }

  /** Cosmetic noise for the 60 FPS CRO trace: a separate channel, never used in grading. */
  displayNoise(frame: number): number {
    return gaussianAt(this.seed, 'display', frame);
  }

  newCarriage(): Carriage {
    return new Carriage(this.cfg.vernier_mm, this.cfg.backlash_mm);
  }
}

/**
 * The student sets the INDICATED position; the nut sits on one thread flank, so TRUE = indicated - side * backlash.
 * Approach every null from the same side and the error cancels in the spacing.
 */
export class Carriage {
  private sideV = 0;
  private last = 0;

  /** +1, -1, or 0 before the first move. */
  get side(): number {
    return this.sideV;
  }

  constructor(
    private readonly vernier: number,
    private readonly backlash: number,
  ) {}

  move(requested_mm: number): { indicated_mm: number; true_mm: number; reversed: boolean } {
    const q = Math.round(requested_mm / this.vernier) * this.vernier;
    const dir = Math.sign(q - this.last);
    const reversed = dir !== 0 && this.sideV !== 0 && dir !== this.sideV;
    if (dir !== 0) this.sideV = dir;
    this.last = q;
    return { indicated_mm: q, true_mm: q - this.sideV * this.backlash, reversed };
  }
}
