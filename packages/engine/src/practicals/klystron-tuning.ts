import { MATCHED, ReflexKlystron, solveBench } from '@lab/core';
import rawBench from '../../../../experiments/cutoff-frequency/config.json' with { type: 'json' };
import experiment from '../../../../experiments/klystron-tuning/config.json' with { type: 'json' };
import { channelConfig, buildModels, parseConfig, sessionFrequency_Hz } from '../factory';
import { MeasurementChannel } from '../channel';
import type { PracticalModel, PracticalReadings, PracticalRecord, PracticalValues } from '../practical';

const config = parseConfig(rawBench);
const controls = experiment.controls;
const control = (id: string) => controls.find((item) => item.id === id);
const get = (values: PracticalValues, id: string) => values[id] ?? control(id)?.initial ?? 0;
const CW = 0;
const AM = 1;
const FM = 2;
const peakKey = 'cw-peak';
const frequencyKey = 'cw-frequency';
const firstEdgeKey = 'more-negative-edge';
const secondEdgeKey = 'less-negative-edge';
const amKey = 'am-trace';
const fmKey = 'fm-sweep';

const samples = (start: number, end: number, count: number): number[] =>
  Array.from({ length: count }, (_, index) => start + (end - start) * index / (count - 1));

function squareWave(low_mV: number, high_mV: number, modulation_Hz: number) {
  const step_ms = 500 / modulation_Hz;
  const stop_ms = experiment.scope.amWindow_ms;
  const time_ms = [0];
  const voltage_mV = [high_mV];
  let next_mV = high_mV;
  for (let t = step_ms; t < stop_ms; t += step_ms) {
    time_ms.push(t, t);
    voltage_mV.push(next_mV);
    next_mV = next_mV === high_mV ? low_mV : high_mV;
    voltage_mV.push(next_mV);
  }
  time_ms.push(stop_ms);
  voltage_mV.push(next_mV);
  return { time_ms, voltage_mV };
}

function readAmmeter(detector_mV: number, fullScale_uA: number) {
  // I = V/R through the meter load. Convert millivolts / ohms to microamps.
  const current_uA = detector_mV * 1000 / experiment.ammeter.detectorLoad_ohm;
  const resolution_uA = fullScale_uA / experiment.ammeter.counts;
  const overRange = current_uA > fullScale_uA;
  return {
    detectorCurrent_uA: overRange ? null : Math.round(current_uA / resolution_uA) * resolution_uA,
    meterStatus: overRange ? 'Over range' : 'On scale',
  };
}

function read(values: PracticalValues, seed: number, linkOk = true): PracticalReadings {
  const reference_Hz = sessionFrequency_Hz(config, seed);
  const { matchedPosition_mm, capacitanceChange_per_mm, mountLoadedQ } = experiment.cavity;
  const displacement_mm = get(values, 'cavityPlunger') - matchedPosition_mm;
  // Capacitive tuning changes the resonant frequency as 1/sqrt(LC). A fixed
  // waveguide launch presents a single-pole loaded power response (Pozar, Microwave Engineering, resonators).
  const cavityFrequencyRatio = 1 / Math.sqrt(1 + capacitanceChange_per_mm * displacement_mm);
  const mountDetuning = 2 * mountLoadedQ * (cavityFrequencyRatio - 1);
  const mountGain = 1 / (1 + mountDetuning ** 2);
  const baseModels = buildModels(config, reference_Hz * cavityFrequencyRatio);
  const models = {
    ...baseModels,
    klystron: new ReflexKlystron({
      ...baseModels.klystron.p,
      pAnchor_W: baseModels.klystron.p.pAnchor_W * mountGain,
    }),
  };
  const env = new MeasurementChannel(seed, 'realistic', channelConfig(config, 'realistic')).environment(0);
  const beam_V = get(values, 'power') === 1 ? get(values, 'beam') : 0;
  const repeller_V = get(values, 'repeller');
  const mode = get(values, 'mode');
  const drum_mm = get(values, 'drum');
  const fullScale_uA = get(values, 'meterRange');
  // The detector mount samples at the matched load plane in the direct CW/AM setup.
  const solve = (beamV: number, repellerV = repeller_V, drumPosition_mm = drum_mm) => solveBench({
    beamV, repellerV, amOn: false, isolatorReversed: false,
    wavemeterDrum_mm: drumPosition_mm, attenuatorDial_dB: get(values, 'attenuation'),
    carriageTrue_mm: env.loadPlaneBase_mm, probeDepth: 1, detectorPlunger_mm: get(values, 'plunger'),
    shortPos_mm: 0, termination: MATCHED, linkOk,
  }, models, env);
  const source = solve(beam_V);
  const f_Hz = source.freq_Hz;
  const detector_mV = source.detectorV_V * 1000;
  const cw = {
    beam_V,
    repeller_V,
    beamCurrent_mA: source.supplyCurrent_A * 1000,
    sourcePower_mW: source.sourcePower_W * 1000,
    detector_mV,
    ...readAmmeter(detector_mV, fullScale_uA),
    klystronMode: source.klystronMode,
    peakFraction: source.klystronMode === null ? 0 : source.sourcePower_W / models.klystron.peakPower_W(source.klystronMode, beam_V),
    mountGain,
    chart_GHz: models.wavemeter.nominalFreq_Hz(drum_mm) / 1e9,
    dip_dB: linkOk ? source.dip_dB : 0,
  };

  if (mode === AM) {
    const amplitude_V = get(values, 'amAmplitude');
    const modulation_Hz = get(values, 'amFrequency');
    // The bench applies square-wave AM to the beam supply. Both levels pass through the same detector.
    const a_mV = solve(Math.max(0, beam_V - amplitude_V / 2)).detectorV_V * 1000;
    const b_mV = beam_V > 0 ? solve(beam_V + amplitude_V / 2).detectorV_V * 1000 : 0;
    const [low_mV, high_mV] = [Math.min(a_mV, b_mV), Math.max(a_mV, b_mV)];
    const mean_mV = (a_mV + b_mV) / 2;
    const trace = squareWave(low_mV, high_mV, modulation_Hz);
    return {
      ...cw, detector_mV: mean_mV, ...readAmmeter(mean_mV, fullScale_uA),
      modulation_Hz, envelope_mVpp: high_mV - low_mV,
      ...trace, scopeTime_ms: trace.time_ms, scopeTrace_mV: trace.voltage_mV,
    };
  }

  const repeller = control('repeller');
  const min_V = repeller?.min ?? repeller_V;
  const max_V = repeller?.max ?? repeller_V;
  const width_V = get(values, 'fmAmplitude');
  const sweep_V = mode === FM
    ? samples(Math.max(min_V, repeller_V - width_V / 2), Math.min(max_V, repeller_V + width_V / 2), experiment.scope.modeSamples)
    : samples(min_V, max_V, experiment.scope.modeSamples);
  if (mode === FM) {
    const modulation_Hz = get(values, 'fmFrequency');
    const sweepPeriod_ms = 1000 / modulation_Hz;
    const sweep = sweep_V.map((v) => solve(beam_V, v));
    const sweep_mW = sweep.map(({ sourcePower_W }) => sourcePower_W * 1000);
    const sweepDetector_mV = sweep.map(({ detectorV_V }) => detectorV_V * 1000);
    const low_mV = Math.min(...sweepDetector_mV);
    const high_mV = Math.max(...sweepDetector_mV);
    // A triangle ramp visits each repeller voltage in both directions during one period.
    const scopeTrace_mV = sweepDetector_mV.concat(sweepDetector_mV.slice(0, -1).reverse());
    const scopeTime_ms = samples(0, sweepPeriod_ms, scopeTrace_mV.length);
    const mean_mV = (scopeTrace_mV.reduce((sum, v) => sum + v, 0) -
      (scopeTrace_mV[0] ?? 0)) / (scopeTrace_mV.length - 1);
    return {
      ...cw, detector_mV: mean_mV, ...readAmmeter(mean_mV, fullScale_uA),
      sweep_V, sweep_mW, sweepDetector_mV, sweepPeriod_ms, modulation_Hz, sweepPeak_mW: Math.max(...sweep_mW),
      envelope_mVpp: high_mV - low_mV, scopeTime_ms, scopeTrace_mV,
    };
  }

  const end_mm = models.wavemeter.p.drumMax_mm;
  const coarse = samples(0, end_mm, experiment.scope.drumCoarseSamples);
  const resonantDrum_mm = source.oscillating && linkOk ? models.wavemeter.drumForFreq_mm(f_Hz, env.wavemeterCalErr) : 0;
  const halfWindow_mm = experiment.scope.drumFineWindow_mm / 2;
  // Local sampling resolves the narrow resonance without sending thousands of graph points.
  const drumSweep_mm = resonantDrum_mm > 0 ? coarse.concat(samples(
    Math.max(0, resonantDrum_mm - halfWindow_mm), Math.min(end_mm, resonantDrum_mm + halfWindow_mm),
    experiment.scope.drumFineSamples,
  )).sort((a, b) => a - b) : coarse;
  const drumSweep = drumSweep_mm.map((d) => solve(beam_V, repeller_V, d));
  return {
    ...cw, sweep_V, sweep_mW: sweep_V.map((v) => models.klystron.state(beam_V, v).power_W * 1000), drumSweep_mm,
    modulation_Hz: 0, envelope_mVpp: 0,
    drumSweep_mV: drumSweep.map(({ detectorV_V }) => detectorV_V * 1000),
    drumSweep_dB: drumSweep.map(({ dip_dB }) => linkOk ? dip_dB : 0),
  };
}

const lastRecord = (records: readonly PracticalRecord[], key: string) => [...records].reverse().find((record) => record.key === key);

function sameOperatingPoint(peak: PracticalRecord, values: PracticalValues, readings: PracticalReadings): boolean {
  return peak.readings['klystronMode'] === readings['klystronMode'] &&
    get(peak.values, 'beam') === get(values, 'beam') &&
    get(peak.values, 'cavityPlunger') === get(values, 'cavityPlunger');
}

function endpointProblem(key: string, peak: PracticalRecord, values: PracticalValues, readings: PracticalReadings): string | undefined {
  if (!sameOperatingPoint(peak, values, readings)) return 'Use the same mode, beam voltage and mount plunger position as the recorded peak.';
  const ratio = Number(readings['sourcePower_mW']) / Number(peak.readings['sourcePower_mW']);
  if (key === frequencyKey) {
    if (ratio < experiment.measurement.minPeakFraction) return 'Set the repeller back to the mode peak to measure the center frequency.';
  } else {
    const offset_V = get(values, 'repeller') - get(peak.values, 'repeller');
    if ((key === firstEdgeKey && offset_V >= 0) || (key === secondEdgeKey && offset_V <= 0)) return 'Use the indicated side of the recorded repeller peak.';
    if (Math.abs(ratio - 0.5) > experiment.measurement.halfPowerTolerance) return 'Adjust the repeller until the source power is about half of the recorded peak.';
  }
  if (Number(readings['dip_dB']) < experiment.measurement.minDip_dB) return 'Tune the wavemeter to the dip before recording the frequency.';
}

export const klystronTuningModel: PracticalModel = {
  id: 'klystron-tuning',
  controls,
  recordKeys: [peakKey, frequencyKey, firstEdgeKey, secondEdgeKey, amKey, fmKey],
  read,
  validateRecord(key, { readings, values, records }) {
    const mode = get(values, 'mode');
    if (get(values, 'power') === 0) return 'Switch on the beam supply before recording.';
    if (key === amKey) {
      if (mode !== AM || Number(readings['envelope_mVpp']) <= 0) return 'Select AM and adjust the klystron for a visible square wave.';
      return;
    }
    if (key === fmKey) {
      if (mode !== FM || Number(readings['envelope_mVpp']) <= 0) return 'Select FM and sweep through an oscillating mode to produce a changing detector signal.';
      return;
    }
    if (mode !== CW || readings['klystronMode'] === null) return 'Select CW and tune to an oscillating mode.';
    if (readings['detectorCurrent_uA'] === null) return 'Select a higher DC range on the microammeter before recording.';
    if (key === peakKey) {
      if (Number(readings['peakFraction']) < experiment.measurement.minPeakFraction) return 'Bring the repeller closer to the top of the mode before recording the peak.';
      if (Number(readings['mountGain']) < experiment.measurement.minPeakFraction) return 'Tune the klystron mount plunger for a stronger detector reading.';
      return;
    }

    const peak = lastRecord(records, peakKey);
    if (!peak) return 'Record the CW peak first.';
    return endpointProblem(key, peak, values, readings);
  },
  summarize(records) {
    const peak = lastRecord(records, peakKey);
    const matching = (key: string) => {
      const record = lastRecord(records, key);
      return peak && record && !endpointProblem(key, peak, record.values, record.readings) ? record : undefined;
    };
    const mid = matching(frequencyKey);
    const left = matching(firstEdgeKey);
    const right = matching(secondEdgeKey);
    const peakPower_mW = peak?.readings['sourcePower_mW'];
    const center_GHz = mid?.readings['chart_GHz'];
    const first_GHz = left?.readings['chart_GHz'];
    const second_GHz = right?.readings['chart_GHz'];
    // The tuning range comes from the two observed chart readings, not the generator's frequency slope.
    const tuningRange_MHz = typeof first_GHz === 'number' && typeof second_GHz === 'number' ? Math.abs(second_GHz - first_GHz) * 1000 : null;
    const repellerSpan_V = left && right ? Math.abs(get(right.values, 'repeller') - get(left.values, 'repeller')) : 0;
    return {
      peakPower_mW: typeof peakPower_mW === 'number' ? peakPower_mW : null,
      peakDetector_uA: typeof peak?.readings['detectorCurrent_uA'] === 'number' ? peak.readings['detectorCurrent_uA'] : null,
      halfPower_mW: typeof peakPower_mW === 'number' ? peakPower_mW / 2 : null,
      center_GHz: typeof center_GHz === 'number' ? center_GHz : null,
      first_GHz: typeof first_GHz === 'number' ? first_GHz : null,
      second_GHz: typeof second_GHz === 'number' ? second_GHz : null,
      tuningRange_MHz,
      sensitivity_MHz_per_V: tuningRange_MHz !== null && repellerSpan_V > 0 ? tuningRange_MHz / repellerSpan_V : null,
    };
  },
};
