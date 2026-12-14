import {
  Detector,
  Isolator,
  ReflexKlystron,
  SlottedLine,
  VariableAttenuator,
  WaveguideDispersion,
  Wavemeter,
  uniformAt,
  type BenchModels,
} from '@lab/core';
import type { ChannelConfig, NoiseProfile } from './channel';
import type { ComponentKind, PlacedComponent, Stage, TopologyRule } from './topology';
import type { StageName } from './fsm';
import type { Tolerances } from './verify';

/**
 * One data file defines the experiment (AGENT.md rule 10: no decorative numbers). This module is
 * the only place that knows the shape of config.json; everything downstream takes typed objects.
 */

export type ControlKind = 'knob' | 'switch' | 'drum' | 'vernier' | 'mode';

export interface ControlConfig {
  id: string;
  component: string;
  kind: ControlKind;
  label: string;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  pageStep?: number;
  turns?: number;
  default: number | boolean;
  affects: string[];
}

export interface WaveguideConfig {
  a_mm: number;
  b_mm: number;
  designation: string;
}

export interface KlystronModelConfig {
  anchor: { n: number; vrMag_V: number; v0_V: number };
  kf_Hz_per_V: number;
  kPush_Hz_per_V: number;
  pAnchor_W: number;
  sigmaAnchor_V: number;
  v0Threshold_V: number;
  powerExponent: number;
  modeRolloff: number;
  nMax: number;
  beamGun: { emittingArea_mm2: number; gap_mm: number; provenance: string };
  provenance: string;
}

export interface WavemeterModelConfig {
  fLo_Hz: number;
  fHi_Hz: number;
  drumMax_mm: number;
  curvature: number;
  Q_L: number;
  A_dip: number;
  provenance: string;
}

export interface DetectorModelConfig {
  K_V_per_W: number;
  Pc_W: number;
  mMin: number;
  provenance: string;
}

export interface LineModelConfig {
  alpha_NpPerM: number;
  coupling: number;
  travel_mm: number;
  loadPlaneBase_mm: number;
  provenance: string;
}

export interface IsolatorModelConfig {
  forwardLoss_dB: number;
  reverseIsolation_dB: number;
  provenance: string;
}

export interface AttenuatorModelConfig {
  insertionLoss_dB: number;
  maxDial_dB: number;
  provenance: string;
}

export interface ModelsConfig {
  klystron: KlystronModelConfig;
  wavemeter: WavemeterModelConfig;
  detector: DetectorModelConfig;
  line: LineModelConfig;
  isolator: IsolatorModelConfig;
  attenuator: AttenuatorModelConfig;
}

export interface SessionConfig {
  frequencyRange_GHz: [number, number];
  frequencyStep_MHz: number;
  seedFrom: string;
  matchedLoadGammaBound: number;
}

export interface NoiseProfileConfig {
  freqWanderRel: number;
  detMultSigma: number;
  detAddSigmaFS: number;
  meterQuantise: boolean;
  backlash_mm: number;
  wavemeterCalBound: number;
  attenuatorCalBound: number;
}

export interface NoiseCommonConfig {
  vernier_mm: number;
  meterFullScale_V: number;
  meterDivisions: number;
}

export interface NoiseConfig {
  ideal: NoiseProfileConfig;
  realistic: NoiseProfileConfig;
  common: NoiseCommonConfig;
  provenance: string;
}

export interface TolerancesConfig {
  lambdaG_rel: number;
  fc_rel: number;
  goldSigmas: number;
  minimumPosition_mm: number;
  uncertainty: { minLocateSigma_mm: number; frequencyReadSigma_rel: number };
  frequency_rel: number;
}

export interface TaskConfig {
  id: string;
  title: string;
  stage: StageName;
  steps?: string[];
  minDip_dB?: number;
  minRecords?: number;
  minSeparation_mm?: number;
}

export interface ReportConfig {
  sections: string[];
  formats: string[];
}

export interface ExperimentConfig {
  schema: string;
  id: string;
  title: string;
  waveguide: WaveguideConfig;
  components: PlacedComponent[];
  topology: { required: Stage[]; terminal: ComponentKind[]; why: Record<string, string> };
  controls: ControlConfig[];
  models: ModelsConfig;
  session: SessionConfig;
  noise: NoiseConfig;
  tolerances: TolerancesConfig;
  tasks: TaskConfig[];
  report?: ReportConfig;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function req(root: Record<string, unknown>, keys: string[], where: string): void {
  for (const k of keys) if (!(k in root)) throw new TypeError(`config: ${where} is missing "${k}"`);
}

/**
 * Runtime gate on an untyped JSON document, so no `any` escapes into the engine.
 * The full shape is enforced by config.schema.json (Ajv, test ENG-31); this checks the keys the
 * engine dereferences so a malformed file fails loudly at load instead of as NaN at the meter.
 */
export function parseConfig(raw: unknown): ExperimentConfig {
  if (!isObj(raw)) throw new TypeError('config: expected an object');
  req(raw, ['schema', 'id', 'waveguide', 'components', 'topology', 'controls', 'models', 'session', 'noise', 'tolerances', 'tasks'], 'root');
  if (raw['schema'] !== 'vlab.experiment/1') throw new TypeError(`config: unknown schema ${String(raw['schema'])}`);
  const models = raw['models'];
  if (!isObj(models)) throw new TypeError('config: models must be an object');
  for (const k of ['klystron', 'wavemeter', 'detector', 'line', 'isolator', 'attenuator']) {
    const m = models[k];
    if (!isObj(m)) throw new TypeError(`config: models.${k} is missing`);
    if (typeof m['provenance'] !== 'string') throw new TypeError(`config: models.${k} has no provenance note`);
  }
  const klystron = models['klystron'];
  const gun = isObj(klystron) ? klystron['beamGun'] : undefined;
  if (!isObj(gun) || typeof gun['provenance'] !== 'string' ||
    ![gun['emittingArea_mm2'], gun['gap_mm']].every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)) {
    throw new TypeError('config: beam gun requires a positive emitting area, positive gap and provenance.');
  }
  if (!Array.isArray(raw['controls']) || raw['controls'].length === 0)
    throw new TypeError('config: controls must be a non-empty array');
  for (const c of raw['controls']) {
    if (!isObj(c)) throw new TypeError('config: a control is not an object');
    if (!Array.isArray(c['affects']) || c['affects'].length === 0)
      throw new TypeError(`config: control ${String(c['id'])} has an empty affects list (no dead controls)`);
  }
  // Checked above and by the JSON Schema; the cast is the single boundary between JSON and types.
  return raw as unknown as ExperimentConfig;
}

export function buildWaveguide(cfg: ExperimentConfig): WaveguideDispersion {
  return new WaveguideDispersion(cfg.waveguide.a_mm * 1e-3, cfg.waveguide.b_mm * 1e-3);
}

/** Models for one session: everything from config.json plus the session's own klystron frequency. */
export function buildModels(cfg: ExperimentConfig, f0_Hz: number): BenchModels {
  const m = cfg.models;
  const wg = buildWaveguide(cfg);
  return {
    wg,
    klystron: new ReflexKlystron({
      anchor: m.klystron.anchor,
      f0_Hz,
      kf_Hz_per_V: m.klystron.kf_Hz_per_V,
      kPush_Hz_per_V: m.klystron.kPush_Hz_per_V,
      pAnchor_W: m.klystron.pAnchor_W,
      sigmaAnchor_V: m.klystron.sigmaAnchor_V,
      v0Threshold_V: m.klystron.v0Threshold_V,
      powerExponent: m.klystron.powerExponent,
      modeRolloff: m.klystron.modeRolloff,
      nMax: m.klystron.nMax,
      beamGun: { emittingArea_m2: m.klystron.beamGun.emittingArea_mm2 * 1e-6, gap_m: m.klystron.beamGun.gap_mm * 1e-3 },
    }),
    wavemeter: new Wavemeter({
      fLo_Hz: m.wavemeter.fLo_Hz,
      fHi_Hz: m.wavemeter.fHi_Hz,
      drumMax_mm: m.wavemeter.drumMax_mm,
      curvature: m.wavemeter.curvature,
      Q_L: m.wavemeter.Q_L,
      A_dip: m.wavemeter.A_dip,
    }),
    line: new SlottedLine(wg, {
      alpha_NpPerM: m.line.alpha_NpPerM,
      coupling: m.line.coupling,
      travel_mm: m.line.travel_mm,
    }),
    detector: new Detector({ K_V_per_W: m.detector.K_V_per_W, Pc_W: m.detector.Pc_W, mMin: m.detector.mMin }),
    isolator: new Isolator({
      forwardLoss_dB: m.isolator.forwardLoss_dB,
      reverseIsolation_dB: m.isolator.reverseIsolation_dB,
    }),
    attenuator: new VariableAttenuator({
      insertionLoss_dB: m.attenuator.insertionLoss_dB,
      maxDial_dB: m.attenuator.maxDial_dB,
    }),
  };
}

/** The "Ideal vs Realistic" switch selects a row of noise and merges the common instrument scales. */
export function channelConfig(cfg: ExperimentConfig, profile: NoiseProfile): ChannelConfig {
  const p = cfg.noise[profile];
  return { ...p, ...cfg.noise.common, loadPlaneBase_mm: cfg.models.line.loadPlaneBase_mm };
}

export function tolerancesOf(cfg: ExperimentConfig): Tolerances {
  const t = cfg.tolerances;
  return {
    lambdaG_rel: t.lambdaG_rel,
    fc_rel: t.fc_rel,
    frequency_rel: t.frequency_rel,
    goldSigmas: t.goldSigmas,
    minimumPosition_mm: t.minimumPosition_mm,
    uncertainty: {
      minLocateSigma_mm: t.uncertainty.minLocateSigma_mm,
      frequencyReadSigma_rel: t.uncertainty.frequencyReadSigma_rel,
    },
  };
}

export function topologyRule(cfg: ExperimentConfig): TopologyRule {
  return { required: cfg.topology.required, terminal: cfg.topology.terminal, why: cfg.topology.why };
}

export function controlsById(cfg: ExperimentConfig): Map<string, ControlConfig> {
  return new Map(cfg.controls.map((c) => [c.id, c]));
}

export function controlDefaults(cfg: ExperimentConfig): Map<string, number | boolean> {
  return new Map(cfg.controls.map((c) => [c.id, c.default]));
}

export function componentsById(cfg: ExperimentConfig): Map<string, PlacedComponent> {
  return new Map(cfg.components.map((c) => [c.id, c]));
}

export function taskById(cfg: ExperimentConfig, id: string): TaskConfig | undefined {
  return cfg.tasks.find((t) => t.id === id);
}

/**
 * Per-session klystron frequency: drawn from the seed in frequencyStep_MHz steps across the
 * configured band, so no two students share an answer and nobody can copy a number from a friend.
 */
export function sessionFrequency_Hz(cfg: ExperimentConfig, seed: number): number {
  const [lo, hi] = cfg.session.frequencyRange_GHz;
  const step_Hz = cfg.session.frequencyStep_MHz * 1e6;
  const steps = Math.max(1, Math.round(((hi - lo) * 1e9) / step_Hz));
  const k = Math.min(steps, Math.floor(uniformAt(seed, 'session.f0', 0) * (steps + 1)));
  return lo * 1e9 + k * step_Hz;
}
