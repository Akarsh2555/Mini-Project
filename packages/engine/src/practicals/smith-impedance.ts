import { impedanceFromSlottedLine, SHORT } from '@lab/core';
import benchConfig from '../../../../experiments/cutoff-frequency/config.json' with { type: 'json' };
import parameters from '../../../../experiments/smith-impedance/config.json' with { type: 'json' };
import swrParameters from '../../../../experiments/swr-reflection/config.json' with { type: 'json' };
import { buildWaveguide, parseConfig } from '../factory';
import type { PracticalModel, PracticalReadings, PracticalRecord, PracticalSnapshot, PracticalValues } from '../practical';
import { readSwrBench, swrReflectionModel, tunerReflection } from './swr-reflection';

const controls = [...swrReflectionModel.controls, ...parameters.controls];
const waveguide = buildWaveguide(parseConfig(benchConfig));
const recordKeys = ['source', 'frequency', 'detuned', 'load-max', 'load-min', 'short-min-a', 'short-min-b'] as const;
const sourceSettings = ['beamV', 'repellerV', 'supplyOn', 'amOn'];
const loadSettings = [...sourceSettings, 'wavemeterDrum_mm', 'attenuatorDial_dB', 'probeDepth',
  'detectorPlunger_mm', 'meterRange_dB', 'meterGain_dB', 'tunerDepth_mm'];
const { loadExtremumTolerance_mm, shortMinimumTolerance_mm } = parameters.capture;

const isShort = (values: PracticalValues) => values['terminationMode'] === 1;
const matches = (a: PracticalValues, b: PracticalValues, settings: readonly string[]) =>
  settings.every((id) => a[id] === b[id]);
const recorded = (records: readonly PracticalRecord[], key: string) => records.find((record) => record.key === key);
function numeric(readings: PracticalReadings, key: string): number | undefined {
  const value = readings[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function read(values: PracticalValues, seed: number, linkOk = true): PracticalReadings {
  const short = isShort(values);
  const termination = short ? SHORT : tunerReflection(values['tunerDepth_mm'] ?? 0);
  return {
    ...readSwrBench(values, seed, linkOk, termination),
    terminationLabel: short ? 'Reference short' : 'Tuner and matched load',
  };
}

function measuredSwr(max: PracticalRecord | undefined, min: PracticalRecord | undefined): number | null {
  if (!max || !min || !matches(max.values, min.values, loadSettings) || isShort(max.values) || isShort(min.values)) return null;
  const max_mm = numeric(max.readings, 'x_mm');
  const min_mm = numeric(min.readings, 'x_mm');
  const lambdaG_mm = numeric(min.readings, 'lambdaG_mm');
  if (max_mm === undefined || min_mm === undefined || lambdaG_mm === undefined ||
    Math.abs(Math.abs(max_mm - min_mm) - lambdaG_mm / 4) > 2 * loadExtremumTolerance_mm) return null;
  const maximum = numeric(max.readings, 'meterPower_W');
  const minimum = numeric(min.readings, 'meterPower_W');
  return maximum !== undefined && minimum !== undefined && minimum > 0 && maximum > minimum
    ? Math.sqrt(maximum / minimum) : null;
}

function meterProblem(readings: PracticalReadings, shortNull: boolean): string | undefined {
  switch (readings['meterStatus']) {
    case 'Off': return 'Switch on the SWR meter before recording.';
    case 'AM required': return 'Select 1 kHz AM so the SWR meter can detect the signal.';
    case 'Overload': return 'Lower the meter range or gain, or increase bench attenuation until the meter is on scale.';
    case 'Below range': return shortNull ? undefined : 'Increase the meter range or gain, or reduce bench attenuation until the meter is on scale.';
  }
}

function validateRecord(key: string, snapshot: PracticalSnapshot): string | undefined {
  const { values, readings, records } = snapshot;
  const shortNull = key === 'short-min-a' || key === 'short-min-b';
  if (isShort(values) !== shortNull) return shortNull
    ? 'Replace the tuner and matched load with the reference short.'
    : 'Select the tuner and matched load for this observation.';
  const lambdaG_mm = numeric(readings, 'lambdaG_mm');
  if (!lambdaG_mm || !(readings['oscillating'] && (values['probeDepth'] ?? 0) > 0 &&
    (shortNull || (numeric(readings, 'probe_W') ?? 0) > 0))) {
    return 'Start the klystron and insert the probe before recording.';
  }
  const problem = meterProblem(readings, shortNull);
  if (problem) return problem;
  if (key === 'source') return;
  const source = recorded(records, 'source');
  if (!source || !matches(source.values, values, sourceSettings)) return 'Record the source and keep its tuning fixed.';

  const { wavemeterMinimumDip_dB, wavemeterMaximumResidualDip_dB } = swrParameters.capture;
  const dip_dB = numeric(readings, 'dip_dB') ?? 0;
  if (key === 'frequency') return dip_dB >= wavemeterMinimumDip_dB ? undefined : 'Tune the wavemeter to its absorption dip.';
  const frequency = recorded(records, 'frequency');
  if (!frequency || !matches(frequency.values, values, sourceSettings)) return 'Record the tuned wavemeter frequency first.';
  if (dip_dB > wavemeterMaximumResidualDip_dB) return 'Detune the wavemeter before recording this observation.';
  if (key === 'detuned') return;
  const detuned = recorded(records, 'detuned');
  if (!detuned || !matches(detuned.values, values, sourceSettings)) return 'Record the detuned wavemeter before measuring the standing wave.';

  const x_mm = numeric(readings, 'x_mm') ?? 0;
  const maximum = recorded(records, 'load-max');
  const minimum = recorded(records, 'load-min');
  if (shortNull) {
    const distance_mm = numeric(readings, 'distanceFromMin_mm');
    if (!minimum || measuredSwr(maximum, minimum) === null || !matches(minimum.values, values, sourceSettings)) {
      return 'Record a valid unknown-load maximum and minimum before switching to the reference short.';
    }
    if (distance_mm === undefined || distance_mm > shortMinimumTolerance_mm) {
      return 'Use fine carriage steps to locate the bottom of the short-circuit null.';
    }
    if (key === 'short-min-a') {
      const loadMinimum_mm = numeric(minimum.readings, 'x_mm');
      if (loadMinimum_mm === undefined || Math.abs(x_mm - loadMinimum_mm) > lambdaG_mm / 4 + shortMinimumTolerance_mm + loadExtremumTolerance_mm) {
        return 'Choose the short-circuit minimum closest to the recorded unknown-load minimum.';
      }
    } else {
      const first = recorded(records, 'short-min-a');
      const first_mm = first && numeric(first.readings, 'x_mm');
      if (first_mm === undefined || !first || !matches(first.values, values, sourceSettings) ||
        Math.abs(Math.abs(x_mm - first_mm) - lambdaG_mm / 2) > 2 * shortMinimumTolerance_mm) {
        return 'Record the first short-circuit minimum and then the adjacent minimum with the same source tuning.';
      }
    }
    return;
  }

  if (!((values['tunerDepth_mm'] ?? 0) > 0)) return 'Insert the tuner pin to create a measurable standing wave.';
  const peak = key === 'load-max';
  const distance_mm = numeric(readings, peak ? 'distanceFromMax_mm' : 'distanceFromMin_mm');
  if (distance_mm === undefined || distance_mm > loadExtremumTolerance_mm) {
    return `Move the carriage closer to an unknown-load power ${peak ? 'maximum' : 'minimum'}.`;
  }
  if (peak) return;
  if (!maximum || !matches(maximum.values, values, loadSettings)) {
    return 'Record the unknown-load maximum first and keep the tuner, source, and meter range and gain fixed.';
  }
  const maximum_mm = numeric(maximum.readings, 'x_mm');
  if (maximum_mm === undefined || Math.abs(Math.abs(x_mm - maximum_mm) - lambdaG_mm / 4) > 2 * loadExtremumTolerance_mm) {
    return 'Find the unknown-load minimum adjacent to the recorded maximum.';
  }
  const max_W = numeric(maximum.readings, 'meterPower_W');
  const min_W = numeric(readings, 'meterPower_W');
  if (max_W === undefined || min_W === undefined || min_W >= max_W) return 'The minimum must be weaker than the recorded maximum.';
}

function summarize(records: readonly PracticalRecord[]): PracticalReadings {
  const frequency = recorded(records, 'frequency');
  const maximum = recorded(records, 'load-max');
  const minimum = recorded(records, 'load-min');
  const shortA = recorded(records, 'short-min-a');
  const shortB = recorded(records, 'short-min-b');
  const swr = measuredSwr(maximum, minimum);
  const loadMin_mm = minimum && numeric(minimum.readings, 'x_mm');
  const shortA_mm = shortA && numeric(shortA.readings, 'x_mm');
  const shortB_mm = shortB && numeric(shortB.readings, 'x_mm');
  const referenceLambdaG_mm = shortA && numeric(shortA.readings, 'lambdaG_mm');
  const compatible = frequency && minimum && shortA && shortB && isShort(shortA.values) && isShort(shortB.values) &&
    [frequency, shortA, shortB].every(({ values }) => matches(minimum.values, values, sourceSettings));
  // Re-recording a minimum can invalidate later observations that still use its old reference.
  const impedance = compatible && swr !== null && loadMin_mm !== undefined && shortA_mm !== undefined && shortB_mm !== undefined &&
    referenceLambdaG_mm !== undefined &&
    Math.abs(shortA_mm - loadMin_mm) <= referenceLambdaG_mm / 4 + shortMinimumTolerance_mm + loadExtremumTolerance_mm &&
    Math.abs(Math.abs(shortB_mm - shortA_mm) - referenceLambdaG_mm / 2) <= 2 * shortMinimumTolerance_mm
    ? impedanceFromSlottedLine(swr, loadMin_mm / 1000, shortA_mm / 1000, shortB_mm / 1000) : null;
  const measuredFrequency_Hz = frequency ? (numeric(frequency.readings, 'meterFrequency_Hz') ?? null) : null;
  const referenceImpedance_ohm = measuredFrequency_Hz === null ? null : waveguide.te10WaveImpedance_ohm(measuredFrequency_Hz);

  return {
    measuredFrequency_Hz,
    swr,
    lambdaG_mm: impedance ? impedance.lambdaG_m * 1000 : null,
    shift_mm: impedance ? impedance.shift_m * 1000 : null,
    reflectionMagnitude: impedance ? Math.hypot(impedance.reflection.re, impedance.reflection.im) : null,
    gammaReal: impedance?.reflection.re ?? null,
    gammaImag: impedance?.reflection.im ?? null,
    normalizedResistance: impedance?.normalizedImpedance.re ?? null,
    normalizedReactance: impedance?.normalizedImpedance.im ?? null,
    referenceImpedance_ohm,
    resistance_ohm: impedance && referenceImpedance_ohm !== null ? impedance.normalizedImpedance.re * referenceImpedance_ohm : null,
    reactance_ohm: impedance && referenceImpedance_ohm !== null ? impedance.normalizedImpedance.im * referenceImpedance_ohm : null,
  };
}

export const smithImpedanceModel: PracticalModel = { id: 'smith-impedance', controls, recordKeys, read, validateRecord, summarize };
