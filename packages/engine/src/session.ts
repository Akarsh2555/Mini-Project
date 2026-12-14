import {
  MATCHED,
  SHORT,
  gammaPolar,
  solveBench,
  uniformAt,
  type BenchControls,
  type BenchModels,
  type BenchOutputs,
  type Complex,
} from '@lab/core';
import { Carriage, MeasurementChannel, type NoiseProfile } from './channel';
import {
  validateTopology,
  type Link,
  type PlacedComponent,
  type TopologyResult,
  type TopologyRule,
} from './topology';
import { allowedActions, deriveStage, type StageInputs, type StageName } from './fsm';
import { verify, type Submission, type Tolerances, type Truth, type VerifyResult } from './verify';
import {
  buildModels,
  channelConfig,
  controlDefaults,
  sessionFrequency_Hz,
  taskById,
  tolerancesOf,
  topologyRule,
  type ExperimentConfig,
} from './factory';

/**
 * One session = a seed, a profile and an append-only event log; everything else is derived
 * (AGENT.md rule 3). Replaying a student's log with their seed rebuilds their exact bench,
 * readings and verdict, which is how an instructor regrades or audits a submission.
 *
 * The event schema is a contract: old logs must still replay, so fields are only ever added.
 */
export type SessionEvent =
  | { seq: number; t: number; type: 'place'; components: PlacedComponent[] }
  | { seq: number; t: number; type: 'link'; links: Link[] }
  | { seq: number; t: number; type: 'control'; id: string; value: number | boolean }
  | { seq: number; t: number; type: 'recordFrequency'; drum_mm: number; f_user_Hz: number }
  | { seq: number; t: number; type: 'recordMinimum'; x_mm: number }
  | { seq: number; t: number; type: 'submit'; f_Hz: number; lambdaG_m: number; fc_Hz: number };

/** Omit that distributes over a union, so `do()` can take any event without its stamps. */
export type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

export type NewEvent = DistributiveOmit<SessionEvent, 'seq' | 't'>;

/** A point on the standing-wave curve: what the meter said, where the carriage said it was. */
export interface ReadingRecord {
  x_mm: number;
  reading_V: number;
  t: number;
}

export interface FreqRecord {
  drum_mm: number;
  f_user_Hz: number;
  dip_dB: number;
  t: number;
}

/** A recorded null, with the bench state at that instant: verify() needs dip_dB and approach. */
export interface MinRecord {
  x_mm: number;
  xTrue_mm: number;
  reading_V: number;
  dip_dB: number;
  /** Carriage approach direction when the null was recorded: +1, -1 or 0. */
  approach: number;
  fTrue_Hz: number;
  lambdaG_m: number;
  t: number;
}

export interface SubmissionRecord {
  t: number;
  sub: Submission;
  result: VerifyResult;
}

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

export class Session {
  readonly channel: MeasurementChannel;
  readonly models: BenchModels;
  readonly tolerances: Tolerances;
  readonly rule: TopologyRule;
  /** The session's own klystron frequency at the anchor operating point. */
  readonly f0_Hz: number;
  readonly minDip_dB: number;
  readonly minRecords: number;
  readonly minSeparation_mm: number;

  private readonly carriage: Carriage;
  private readonly ctrl: Map<string, number | boolean>;
  private readonly gammaMatched: Complex;
  private readonly logV: SessionEvent[] = [];
  private readonly readingsV: ReadingRecord[] = [];
  private readonly freqV: FreqRecord[] = [];
  private readonly minimaV: MinRecord[] = [];
  private readonly subsV: SubmissionRecord[] = [];
  private componentsV: PlacedComponent[] = [];
  private linksV: Link[] = [];
  private carriageIndicated_mm = 0;
  private carriageTrue_mm = 0;
  private tLast = 0;
  private topoCache: TopologyResult | null = null;

  constructor(
    readonly cfg: ExperimentConfig,
    readonly seed: number,
    readonly profile: NoiseProfile,
  ) {
    this.f0_Hz = sessionFrequency_Hz(cfg, seed);
    this.models = buildModels(cfg, this.f0_Hz);
    this.channel = new MeasurementChannel(seed, profile, channelConfig(cfg, profile));
    this.carriage = this.channel.newCarriage();
    this.rule = topologyRule(cfg);
    this.tolerances = tolerancesOf(cfg);
    this.ctrl = controlDefaults(cfg);
    this.minDip_dB = taskById(cfg, 'frequency')?.minDip_dB ?? 1;
    this.minRecords = taskById(cfg, 'minima')?.minRecords ?? 2;
    this.minSeparation_mm = taskById(cfg, 'minima')?.minSeparation_mm ?? 5;
    // A matched load is never perfect: a small residual reflection, fixed for the session.
    const bound = cfg.session.matchedLoadGammaBound;
    this.gammaMatched = gammaPolar(
      bound * uniformAt(seed, 'load.gamma.mag', 0),
      2 * Math.PI * uniformAt(seed, 'load.gamma.phase', 0),
    );
    const start = this.carriage.move(this.num('carriage_mm'));
    this.carriageIndicated_mm = start.indicated_mm;
    this.carriageTrue_mm = start.true_mm;
  }

  /** Rebuild a session from its log: same seed, same profile, same numbers, same report hash. */
  static replay(
    cfg: ExperimentConfig,
    seed: number,
    profile: NoiseProfile,
    log: readonly SessionEvent[],
  ): Session {
    const s = new Session(cfg, seed, profile);
    for (const e of log) s.apply(e);
    return s;
  }

  /** Stamp an event with its sequence number and the bench time the caller supplies, then apply it. */
  do(event: NewEvent, t: number): void {
    // The spread of a discriminated union loses the tag for TypeScript; the runtime object is exact.
    this.apply({ ...event, seq: this.logV.length, t } as SessionEvent);
  }

  /** The only mutation in the engine. Records capture the bench state at that instant. */
  apply(e: SessionEvent): void {
    this.logV.push(e);
    this.tLast = e.t;
    switch (e.type) {
      case 'place':
        this.componentsV = e.components.map((c) => ({ ...c }));
        this.topoCache = null;
        break;
      case 'link':
        this.linksV = e.links.map((l) => ({ ...l }));
        this.topoCache = null;
        break;
      case 'control': {
        this.ctrl.set(e.id, e.value);
        if (e.id === 'carriage_mm' && typeof e.value === 'number') {
          const m = this.carriage.move(e.value);
          this.carriageIndicated_mm = m.indicated_mm;
          this.carriageTrue_mm = m.true_mm;
        }
        break;
      }
      case 'recordFrequency': {
        const o = this.outputs(e.t);
        this.freqV.push({ drum_mm: e.drum_mm, f_user_Hz: e.f_user_Hz, dip_dB: o.dip_dB, t: e.t });
        break;
      }
      case 'recordMinimum': {
        const o = this.outputs(e.t);
        const reading_V = this.channel.readMeter(o.detectorV_V, e.seq);
        this.readingsV.push({ x_mm: e.x_mm, reading_V, t: e.t });
        this.minimaV.push({
          x_mm: e.x_mm,
          // The ruler lies by the backlash of the last approach; the truth is what the field saw.
          xTrue_mm: this.carriageTrue_mm + (e.x_mm - this.carriageIndicated_mm),
          reading_V,
          dip_dB: o.dip_dB,
          approach: this.carriage.side,
          fTrue_Hz: this.trueFreqAt(e.t),
          lambdaG_m: o.lambdaG_m ?? this.models.wg.lambdaG_m(this.trueFreqAt(e.t)),
          t: e.t,
        });
        break;
      }
      case 'submit': {
        const sub: Submission = { f_Hz: e.f_Hz, lambdaG_m: e.lambdaG_m, fc_Hz: e.fc_Hz };
        const result = verify(sub, this.truth(e.t), this.tolerances, this.verifyContext(), this.models.wg);
        this.subsV.push({ t: e.t, sub, result });
        break;
      }
    }
  }

  // ---- derived state -------------------------------------------------------

  get log(): readonly SessionEvent[] {
    return this.logV;
  }

  get readings(): readonly ReadingRecord[] {
    return this.readingsV;
  }

  get freq(): readonly FreqRecord[] {
    return this.freqV;
  }

  get minima(): readonly MinRecord[] {
    return this.minimaV;
  }

  get submissions(): readonly SubmissionRecord[] {
    return this.subsV;
  }

  get components(): readonly PlacedComponent[] {
    return this.componentsV;
  }

  get links(): readonly Link[] {
    return this.linksV;
  }

  get controls(): ReadonlyMap<string, number | boolean> {
    return this.ctrl;
  }

  /** Bench time of the last event: the instant the derived stage is evaluated at. */
  get now(): number {
    return this.tLast;
  }

  get topology(): TopologyResult {
    if (this.topoCache === null) this.topoCache = validateTopology(this.componentsV, this.linksV, this.rule);
    return this.topoCache;
  }

  /** Whatever terminates the line sets the reflection coefficient. A fault is physics, not a flag. */
  get termination(): Complex {
    const k = this.topology.terminal;
    if (k === 'short') return SHORT;
    if (k === 'matchedLoad') return this.gammaMatched;
    return MATCHED;
  }

  controlValue(id: string): number | boolean | undefined {
    return this.ctrl.get(id);
  }

  num(id: string): number {
    const v = this.ctrl.get(id);
    return typeof v === 'number' ? v : 0;
  }

  bool(id: string): boolean {
    return this.ctrl.get(id) === true;
  }

  /** Indicated (ruler) and true (backlash-corrected) probe positions. */
  get carriagePosition(): { indicated_mm: number; true_mm: number; approach: number } {
    return { indicated_mm: this.carriageIndicated_mm, true_mm: this.carriageTrue_mm, approach: this.carriage.side };
  }

  benchControls(): BenchControls {
    const top = this.topology;
    const mode = this.num('klystronMode');
    return {
      beamV: this.num('beamV'),
      repellerV: this.num('repellerV'),
      ...(mode < 0 || !this.ctrl.has('klystronMode') ? {} : { klystronMode: mode }),
      amOn: this.bool('amOn'),
      isolatorReversed: this.bool('isolatorReversed'),
      wavemeterDrum_mm: this.num('wavemeterDrum_mm'),
      attenuatorDial_dB: this.num('attenuatorDial_dB'),
      carriageTrue_mm: this.carriageTrue_mm,
      probeDepth: this.num('probeDepth'),
      detectorPlunger_mm: this.num('detectorPlunger_mm'),
      shortPos_mm: this.num('shortPos_mm'),
      termination: this.termination,
      // A loose joint leaks: the topology may be right and still deliver no power.
      linkOk: top.ok && top.allBolted,
    };
  }

  /** Noise-free instrument values at bench time t: knobs -> solveBench. */
  outputs(t_s: number): BenchOutputs {
    return solveBench(this.benchControls(), this.models, this.channel.environment(t_s));
  }

  /** What the meter shows now: the true value through the channel, tied to the current event id. */
  readMeter(t_s: number): number {
    return this.channel.readMeter(this.outputs(t_s).detectorV_V, this.logV.length);
  }

  /** The oscillator frequency at time t, independent of whether the chain delivers any power. */
  private trueFreqAt(t_s: number): number {
    const c = this.benchControls();
    const k = this.models.klystron.state(c.beamV, c.repellerV, c.klystronMode);
    const w = this.channel.environment(t_s).freqWander;
    const f = k.oscillating ? k.freq_Hz : this.f0_Hz;
    return f * (1 + w);
  }

  /** Prior to power-up, show the modes reachable at the reference beam voltage. */
  availableModes(): { mode: number; centre_V: number }[] {
    const model = this.models.klystron;
    const repeller = this.cfg.controls.find((c) => c.id === 'repellerV');
    const beam = this.num('beamV');
    const operatingBeam = beam > model.p.v0Threshold_V ? beam : model.p.anchor.v0_V;
    const modes: { mode: number; centre_V: number }[] = [];
    for (let mode = 0; mode <= model.p.nMax; mode++) {
      const centre_V = model.modeCentre_V(mode, operatingBeam);
      if (centre_V !== null && centre_V >= (repeller?.min ?? -Infinity) && centre_V <= (repeller?.max ?? 0)) {
        modes.push({ mode, centre_V });
      }
    }
    return modes;
  }

  private verifyContext(): { backlash_mm: number; minima: { x_mm: number; dip_dB: number; approach: number }[] } {
    return {
      backlash_mm: this.channel.cfg.backlash_mm,
      minima: this.minimaV.map((m) => ({ x_mm: m.x_mm, dip_dB: m.dip_dB, approach: m.approach })),
    };
  }

  /**
   * Hidden truth. fc is exactly c/2a from the geometry; f and lambda_g are averaged over the bench
   * state at the instants the student recorded minima, so klystron wander is not held against them.
   */
  truth(t_s: number): Truth {
    const wg = this.models.wg;
    const f_Hz = this.minimaV.length ? mean(this.minimaV.map((m) => m.fTrue_Hz)) : this.trueFreqAt(t_s);
    const lambdaG_m = this.minimaV.length ? mean(this.minimaV.map((m) => m.lambdaG_m)) : wg.lambdaG_m(f_Hz);
    const xLoad_mm = this.cfg.models.line.loadPlaneBase_mm + this.num('shortPos_mm');
    const halfG_mm = (wg.lambdaG_m(f_Hz) * 1e3) / 2;
    const count = Math.min(64, Math.ceil(xLoad_mm / halfG_mm) + 2);
    return {
      f_Hz,
      lambda0_m: wg.lambda0_m(f_Hz),
      lambdaG_m,
      fc_Hz: wg.fc_Hz,
      minimaRuler_mm: this.models.line.minimaRuler_mm(f_Hz, this.termination, xLoad_mm, count),
    };
  }

  /** Minima counted as distinct only when they are at least minSeparation_mm from the ones kept. */
  private distinctMinima(): number {
    const kept: number[] = [];
    for (const m of this.minimaV) {
      if (kept.every((x) => Math.abs(x - m.x_mm) >= this.minSeparation_mm)) kept.push(m.x_mm);
    }
    return kept.length;
  }

  stageInputsAt(t_s: number): StageInputs {
    const top = this.topology;
    const o = this.outputs(t_s);
    return {
      assembled: top.ok && top.allBolted,
      oscillating: o.oscillating && o.sourcePower_W > 0,
      validFrequencyRecords: this.freqV.filter((f) => f.dip_dB >= this.minDip_dB).length,
      distinctMinima: this.distinctMinima(),
      verifiedPass: this.subsV.some((s) => s.result.passed),
    };
  }

  get stageInputs(): StageInputs {
    return this.stageInputsAt(this.tLast);
  }

  get stage(): StageName {
    return deriveStage(this.stageInputs, 1, this.minRecords);
  }

  get allowed(): Record<'recordFrequency' | 'recordMinimum' | 'submit', boolean> {
    return allowedActions(this.stageInputs);
  }
}
