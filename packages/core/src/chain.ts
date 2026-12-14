import type { WaveguideDispersion } from './waveguide';
import type { ReflexKlystron } from './klystron';
import type { Wavemeter } from './wavemeter';
import type { SlottedLine, Complex } from './slottedline';
import type { Detector } from './detector';
import type { Isolator, VariableAttenuator } from './passives';

/** Knob positions. carriageTrue_mm is the TRUE probe position (indicated minus backlash). */
export interface BenchControls {
  beamV: number;
  repellerV: number;
  klystronMode?: number;
  amOn: boolean;
  isolatorReversed: boolean;
  wavemeterDrum_mm: number;
  attenuatorDial_dB: number;
  carriageTrue_mm: number;
  probeDepth: number;
  detectorPlunger_mm: number;
  shortPos_mm: number;
  /** Reflection coefficient of whatever terminates the line. */
  termination: Complex;
  /** Topology valid AND every flange bolted. A loose joint delivers no power. */
  linkOk: boolean;
}

export interface BenchModels {
  wg: WaveguideDispersion;
  klystron: ReflexKlystron;
  wavemeter: Wavemeter;
  line: SlottedLine;
  detector: Detector;
  isolator: Isolator;
  attenuator: VariableAttenuator;
}

/** Hidden per-session truth supplied by the engine's MeasurementChannel. */
export interface BenchEnvironment {
  freqWander: number;
  wavemeterCalErr: number;
  attenuatorCalErr: number;
  detectorOptimum_mm: number;
  loadPlaneBase_mm: number;
}

export interface BenchOutputs {
  oscillating: boolean;
  freq_Hz: number;
  sourcePower_W: number;
  supplyCurrent_A: number;
  klystronMode: number | null;
  wavemeterT: number;
  dip_dB: number;
  incidentPower_W: number;
  probePower_W: number;
  detectorV_V: number;
  acAmplitude_V: number;
  dcLevel_V: number;
  lambdaG_m: number | null;
  xLoad_mm: number;
  probeBeyondLoad: boolean;
}

/**
 * The one pure function from knob positions to noise-free instrument values.
 * Every number a student sees comes from here (AGENT.md rule 1: no lookup tables).
 */
export function solveBench(c: BenchControls, m: BenchModels, env: BenchEnvironment): BenchOutputs {
  const xLoad = env.loadPlaneBase_mm + c.shortPos_mm;
  const dead: BenchOutputs = {
    oscillating: false,
    freq_Hz: 0,
    sourcePower_W: 0,
    supplyCurrent_A: m.klystron.supplyCurrent_A(c.beamV),
    klystronMode: null,
    wavemeterT: 1,
    dip_dB: 0,
    incidentPower_W: 0,
    probePower_W: 0,
    detectorV_V: 0,
    acAmplitude_V: 0,
    dcLevel_V: 0,
    lambdaG_m: null,
    xLoad_mm: xLoad,
    probeBeyondLoad: false,
  };

  const k = m.klystron.state(c.beamV, c.repellerV, c.klystronMode);
  if (!k.oscillating) return dead;

  const f = k.freq_Hz * (1 + env.freqWander); // thermal wander from the channel
  if (!(f > m.wg.fc_Hz)) return { ...dead, oscillating: true, freq_Hz: f, sourcePower_W: k.power_W };

  const T = m.wavemeter.transmission(f, c.wavemeterDrum_mm, env.wavemeterCalErr);
  const link = c.linkOk ? 1 : 0;
  const pInc =
    k.power_W *
    m.isolator.gain(c.isolatorReversed) *
    T *
    m.attenuator.gain(c.attenuatorDial_dB, env.attenuatorCalErr) *
    link;

  const lg = m.wg.lambdaG_m(f);
  const d = m.line.distanceFromLoad_m(c.carriageTrue_mm, xLoad);
  const base: BenchOutputs = {
    ...dead,
    oscillating: true,
    klystronMode: k.mode,
    freq_Hz: f,
    sourcePower_W: k.power_W,
    wavemeterT: T,
    dip_dB: -10 * Math.log10(T),
    incidentPower_W: pInc,
    lambdaG_m: lg,
  };
  if (d === null) return { ...base, probeBeyondLoad: true };

  const v = m.line.fieldMagnitude(d, f, c.termination);
  const depth = Math.min(Math.max(c.probeDepth, 0), 1);
  const pProbe = pInc * m.line.p.coupling * depth * depth * v * v; // coupling ~ depth^2
  const vdet = m.detector.voltage_V(pProbe, m.detector.tuning(c.detectorPlunger_mm, env.detectorOptimum_mm, lg));

  return {
    ...base,
    probePower_W: pProbe,
    detectorV_V: vdet,
    acAmplitude_V: c.amOn ? vdet : 0,
    dcLevel_V: c.amOn ? vdet / 2 : vdet,
  };
}
