import { solveBench, SlottedLine, type BenchModels, type BenchOutputs, type Complex } from '@lab/core';
import benchConfig from '../../../../experiments/cutoff-frequency/config.json' with { type: 'json' };
import parameters from '../../../../experiments/swr-reflection/config.json' with { type: 'json' };
import { buildModels, controlsById, parseConfig, sessionFrequency_Hz } from '../factory';
import type { PracticalControl, PracticalModel, PracticalReadings, PracticalRecord, PracticalSnapshot, PracticalValues } from '../practical';

const cfg = parseConfig(benchConfig);
const benchControls = controlsById(cfg);

function instrumentControl(id: string): PracticalControl {
  const control = benchControls.get(id);
  if (!control || control.min === undefined || control.max === undefined || control.step === undefined || typeof control.default !== 'number') {
    throw new Error(`Missing numeric instrument control ${id}.`);
  }
  const { component, label, unit, min, max, step, pageStep, turns } = control;
  return { id, component, label, unit: unit ?? '', min, max, step, initial: control.default,
    ...(pageStep === undefined ? {} : { pageStep }), ...(turns === undefined ? {} : { turns }) };
}

const controls = [
  ...['beamV', 'repellerV', 'wavemeterDrum_mm', 'attenuatorDial_dB', 'probeDepth', 'carriage_mm', 'detectorPlunger_mm'].map(instrumentControl),
  ...parameters.controls,
];
const keys = ['source', 'frequency', 'detuned', 'low-max', 'low-min', 'medium-max', 'medium-min', 'high-min', 'adjacent-min', 'double-left', 'double-right'] as const;

/** Pages 20–21 describe the discontinuity in front of the matched load. Model it as y = 1 + jB. */
export function tunerReflection(depth_mm: number): Complex {
  const b = parameters.tuner.susceptancePerMm * depth_mm;
  const norm = 4 + b * b;
  return { re: -b * b / norm, im: -2 * b / norm };
}

function meterReadings(values: PracticalValues, models: BenchModels, bench: BenchOutputs): PracticalReadings {
  const { fullScale_V, detectionFloor_V, unityGainRange_dB } = parameters.meter;
  const range_dB = values['meterRange_dB'] ?? unityGainRange_dB;
  const gain = 10 ** ((range_dB - unityGainRange_dB + (values['meterGain_dB'] ?? 0)) / 20);
  const signal_V = bench.acAmplitude_V * gain;
  const status = values['meterPower'] === 0 ? 'Off'
    : values['amOn'] === 0 ? 'AM required'
    : signal_V > fullScale_V ? 'Overload'
    : signal_V < detectionFloor_V ? 'Below range'
    : 'On scale';
  const swrScale = values['meterScale'] === 1;
  const meterUnit = swrScale ? 'SWR' : 'dB';
  if (status !== 'On scale' || bench.lambdaG_m === null) {
    return { meterStatus: status, meterPower_W: null, meterReading: null, meterUnit, meterIndication: status };
  }
  const tuning = models.detector.tuning(values['detectorPlunger_mm'] ?? 0, 0, bench.lambdaG_m);
  const inputPower_W = (voltage_V: number) => {
    // Invert the detector's shared power law to calibrate the meter outside the square-law regime.
    const y_W = voltage_V / (gain * models.detector.p.K_V_per_W);
    const s = y_W / models.detector.p.Pc_W;
    return y_W * (Math.hypot(2, s) + s) / (2 * tuning);
  };
  const meterPower_W = inputPower_W(signal_V);
  const powerRatio = inputPower_W(fullScale_V) / meterPower_W;
  const meterReading = swrScale ? Math.sqrt(powerRatio) : -10 * Math.log10(powerRatio);
  return { meterStatus: status, meterPower_W, meterReading, meterUnit, meterIndication: `${meterReading.toFixed(2)} ${meterUnit}` };
}

/** The SWR and impedance practicals share the same calibrated detector, meter, and slotted line. */
export function readSwrBench(values: PracticalValues, seed: number, linkOk: boolean, termination: Complex): PracticalReadings {
  const models = buildModels(cfg, sessionFrequency_Hz(cfg, seed));
  models.line = new SlottedLine(models.wg, { ...models.line.p, alpha_NpPerM: parameters.line.alpha_NpPerM });
  const x_mm = values['carriage_mm'] ?? 0;
  const probeDepth = values['probeDepth'] ?? 0;
  const loadPlaneBase_mm = cfg.models.line.loadPlaneBase_mm;
  const drum_mm = values['wavemeterDrum_mm'] ?? 0;
  const o = solveBench({
    beamV: values['supplyOn'] === 0 ? 0 : values['beamV'] ?? 0, repellerV: values['repellerV'] ?? 0,
    amOn: values['amOn'] !== 0, isolatorReversed: false, wavemeterDrum_mm: drum_mm,
    attenuatorDial_dB: values['attenuatorDial_dB'] ?? 0, carriageTrue_mm: x_mm,
    probeDepth, detectorPlunger_mm: values['detectorPlunger_mm'] ?? 0, shortPos_mm: 0, termination, linkOk,
  }, models, { freqWander: 0, wavemeterCalErr: 0, attenuatorCalErr: 0, detectorOptimum_mm: 0, loadPlaneBase_mm });

  const span = cfg.models.line.travel_mm;
  // A four-millimetre window lets students locate the narrow high-SWR flanks with the same carriage.
  const local = values['scanWindow'] === 1;
  const localStart_mm = Math.min(Math.max(x_mm - 2, 0), span - 4);
  const traceX_mm = local ? Array.from({ length: 81 }, (_, i) => localStart_mm + i / 20)
    : Array.from({ length: 151 }, (_, i) => span * i / 150);
  const powerAt_uW = (position_mm: number) => {
    if (o.lambdaG_m === null) return 0;
    const distance_m = models.line.distanceFromLoad_m(position_mm, o.xLoad_mm);
    if (distance_m === null) return 0;
    const field = models.line.fieldMagnitude(distance_m, o.freq_Hz, termination);
    return 1e6 * o.incidentPower_W * models.line.p.coupling * (probeDepth * field) ** 2;
  };
  const beta = !linkOk || o.lambdaG_m === null ? 0 : 2 * Math.PI / o.lambdaG_m;
  const phase = Math.atan2(termination.im, termination.re) - 2 * beta * (o.xLoad_mm - x_mm) * 1e-3;
  const wrapped = (angle: number) => Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)));
  const wavemeter = models.wavemeter;
  // Sample the narrow resonance at its own linewidth so it stays visible on the full-drum plot.
  const drumTraceX_mm = Array.from({ length: 81 }, (_, i) => wavemeter.p.drumMax_mm * i / 80);
  if (linkOk && o.freq_Hz > 0) {
    const halfWidth_Hz = o.freq_Hz / (2 * wavemeter.p.Q_L);
    for (let i = -12; i <= 12; i++) {
      drumTraceX_mm.push(wavemeter.drumForFreq_mm(o.freq_Hz + i * halfWidth_Hz / 4, 0));
    }
    drumTraceX_mm.sort((a, b) => a - b);
  }
  return {
    power_W: o.sourcePower_W, current_A: o.supplyCurrent_A, probe_W: o.probePower_W,
    freq_Hz: o.oscillating ? o.freq_Hz : null, sourcePower_W: o.sourcePower_W,
    meterFrequency_Hz: wavemeter.nominalFreq_Hz(drum_mm), dip_dB: linkOk ? o.dip_dB : 0,
    detectorV_V: o.detectorV_V, acAmplitude_V: o.acAmplitude_V, dcLevel_V: o.dcLevel_V,
    klystronMode: o.klystronMode, oscillating: o.oscillating,
    ...meterReadings(values, models, o),
    x_mm, lambdaG_mm: !linkOk || o.lambdaG_m === null ? null : o.lambdaG_m * 1e3,
    distanceFromMax_mm: beta > 0 ? 500 * wrapped(phase) / beta : null,
    distanceFromMin_mm: beta > 0 ? 500 * wrapped(phase - Math.PI) / beta : null,
    traceX_mm, tracePower_uW: traceX_mm.map(powerAt_uW),
    drumTraceX_mm, drumTraceDip_dB: drumTraceX_mm.map((x) => linkOk && o.freq_Hz > 0 ? wavemeter.dipDepth_dB(o.freq_Hz, x, 0) : 0),
  };
}

function read(values: PracticalValues, seed: number, linkOk = true): PracticalReadings {
  return readSwrBench(values, seed, linkOk, tunerReflection(values['tunerDepth_mm'] ?? 0));
}

const recorded = (records: readonly PracticalRecord[], key: string) => records.find((r) => r.key === key);
const number = (r: PracticalReadings, key: string): number => {
  const value = r[key];
  return typeof value === 'number' ? value : 0;
};
// Older reading logs stored probe power before the SWR meter's adjustable range was modeled.
const capturedPower_W = (record: PracticalRecord): number =>
  number(record.readings, 'meterPower_W') || number(record.readings, 'probe_W');
const commonSetup = ['beamV', 'repellerV', 'amOn', 'probeDepth', 'detectorPlunger_mm', 'attenuatorDial_dB', 'tunerDepth_mm'];
const sameSetup = (a: PracticalValues, b: PracticalValues): boolean =>
  [...commonSetup, 'wavemeterDrum_mm'].every((id) => a[id] === b[id]);

function validateRecord(key: string, snapshot: PracticalSnapshot): string | undefined {
  const { values, readings, records } = snapshot;
  if (!(number(readings, 'probe_W') > 0)) return 'Start the klystron and couple the probe before recording a reading.';
  switch (readings['meterStatus']) {
    case 'Off': return 'Switch on the SWR meter before recording.';
    case 'AM required': return 'Select 1 kHz AM on the klystron so the SWR meter can detect the signal.';
    case 'Overload': return 'Lower the meter range or gain, or increase bench attenuation until the meter is on scale.';
    case 'Below range': return 'Increase the meter range or gain, or reduce bench attenuation until the meter is on scale.';
  }
  if (key === 'source') return;
  if (key === 'frequency') {
    if (number(readings, 'dip_dB') < parameters.capture.wavemeterMinimumDip_dB) {
      return 'Adjust the wavemeter drum to the deepest absorption dip before recording the frequency.';
    }
    return;
  }
  if (number(readings, 'dip_dB') > parameters.capture.wavemeterMaximumResidualDip_dB) {
    return 'Turn the wavemeter away from the absorption dip so it does not load the standing-wave measurement.';
  }
  if (key === 'detuned') {
    const resonance = recorded(records, 'frequency');
    if (!resonance || ![...commonSetup, 'carriage_mm'].every((id) => values[id] === resonance.values[id])) {
      return 'Record the resonant frequency first and keep the same setup while detuning the wavemeter.';
    }
    return;
  }

  const depth = values['tunerDepth_mm'] ?? 0;
  if (depth <= 0) return 'Increase tuner penetration to create a standing wave with measurable peaks and minima.';

  if (key.startsWith('low-') || key.startsWith('medium-')) {
    const maximum = key.endsWith('-max');
    const isMedium = key.startsWith('medium-');
    const low = recorded(records, 'low-min');
    if (isMedium && (low === undefined || depth <= (low.values['tunerDepth_mm'] ?? 0))) return 'Use a higher tuner penetration than the first direct measurement.';
    const peak = recorded(records, isMedium ? 'medium-max' : 'low-max');
    if (!maximum && (!peak || !sameSetup(peak.values, values))) return 'Record the maximum first and keep all settings except carriage position fixed.';
    const distance = number(readings, maximum ? 'distanceFromMax_mm' : 'distanceFromMin_mm');
    if (distance > parameters.capture.directExtremumTolerance_mm) return `Move the carriage closer to a ${maximum ? 'power maximum' : 'power minimum'} before recording.`;
    return;
  }

  if (key === 'high-min') {
    const medium = recorded(records, 'medium-min');
    if (!medium || depth <= (medium.values['tunerDepth_mm'] ?? 0)) return 'Increase tuner penetration above the direct-measurement settings.';
    if (number(readings, 'distanceFromMin_mm') > parameters.capture.highMinimumTolerance_mm) return 'Use fine carriage steps to find the bottom of this minimum.';
    return;
  }

  const centre = recorded(records, 'high-min');
  if (!centre || !sameSetup(centre.values, values)) return 'Return to the source and tuner settings used for the high-SWR reference minimum.';
  const offset_mm = number(readings, 'x_mm') - number(centre.readings, 'x_mm');
  const halfWave_mm = number(readings, 'lambdaG_mm') / 2;
  if (key === 'adjacent-min') {
    if (number(readings, 'distanceFromMin_mm') > parameters.capture.highMinimumTolerance_mm ||
      Math.abs(Math.abs(offset_mm) - halfWave_mm) > 2 * parameters.capture.highMinimumTolerance_mm) {
      return 'Record the next adjacent minimum, approximately half a guide wavelength away.';
    }
    return;
  }

  if ((key === 'double-left' ? offset_mm >= 0 : offset_mm <= 0) || Math.abs(offset_mm) >= halfWave_mm / 2) {
    return `Move to the ${key === 'double-left' ? 'left' : 'right'} side of the original minimum before recording.`;
  }
  const relative_dB = 10 * Math.log10(number(readings, 'meterPower_W') / capturedPower_W(centre));
  if (Math.abs(relative_dB - 10 * Math.log10(2)) > parameters.capture.doublePowerTolerance_dB) {
    return 'Use the fine carriage steps to find the point at twice the reference minimum power.';
  }
}

const reflectionMagnitude = (swr: number) => (swr - 1) / (swr + 1);

function directSwr(records: readonly PracticalRecord[], level: 'low' | 'medium'): number | null {
  const max = recorded(records, `${level}-max`);
  const min = recorded(records, `${level}-min`);
  if (!max || !min || !sameSetup(max.values, min.values)) return null;
  const pMax = capturedPower_W(max);
  const pMin = capturedPower_W(min);
  return pMin > 0 && pMax >= pMin ? Math.sqrt(pMax / pMin) : null;
}

function summarize(records: readonly PracticalRecord[]): PracticalReadings {
  const lowSwr = directSwr(records, 'low');
  const mediumSwr = directSwr(records, 'medium');
  const centre = recorded(records, 'high-min');
  const first = centre && number(centre.readings, 'x_mm');
  const adjacent = recorded(records, 'adjacent-min');
  const left = recorded(records, 'double-left');
  const right = recorded(records, 'double-right');
  const frequency = recorded(records, 'frequency');
  const doubleTarget_W = centre ? 2 * capturedPower_W(centre) : null;
  const lambdaG_mm = first !== undefined && adjacent && centre && sameSetup(adjacent.values, centre.values)
    ? 2 * Math.abs(number(adjacent.readings, 'x_mm') - first) : null;
  const width_mm = left && right && centre && sameSetup(left.values, centre.values) && sameSetup(right.values, centre.values)
    ? number(right.readings, 'x_mm') - number(left.readings, 'x_mm') : null;
  const angle = lambdaG_mm && width_mm && width_mm > 0 && width_mm < lambdaG_mm / 2 ? Math.PI * width_mm / lambdaG_mm : null;
  // In a lossless line P/Pmin = 1 + (S² − 1)sin²(βΔx). The manual uses the small-angle approximation.
  const doubleSwr = angle === null ? null : 1 / angle;
  const exactDoubleSwr = angle === null ? null : Math.hypot(1, 1 / Math.sin(angle));
  return {
    measuredFrequency_Hz: frequency ? number(frequency.readings, 'meterFrequency_Hz') : null,
    lowSwr, lowReflection: lowSwr === null ? null : reflectionMagnitude(lowSwr),
    mediumSwr, mediumReflection: mediumSwr === null ? null : reflectionMagnitude(mediumSwr),
    doubleTarget_W, lambdaG_mm, width_mm, doubleSwr, exactDoubleSwr,
    doubleReflection: doubleSwr === null ? null : reflectionMagnitude(doubleSwr),
  };
}

export const swrReflectionModel: PracticalModel = { id: 'swr-reflection', controls, recordKeys: keys, read, validateRecord, summarize };
