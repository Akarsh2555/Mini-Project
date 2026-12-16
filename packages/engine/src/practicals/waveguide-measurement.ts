import { C0, SHORT, solveBench, type BenchControls, type Wavemeter } from '@lab/core';
import rawBench from '../../../../experiments/cutoff-frequency/config.json' with { type: 'json' };
import procedure from '../../../../experiments/waveguide-measurement/config.json' with { type: 'json' };
import { MeasurementChannel } from '../channel';
import { buildModels, channelConfig, parseConfig, sessionFrequency_Hz, taskById } from '../factory';
import type { PracticalControl, PracticalModel, PracticalRecord, PracticalValues } from '../practical';

const cfg = parseConfig(rawBench);
const minDip_dB = taskById(cfg, 'frequency')?.minDip_dB;
if (minDip_dB === undefined) throw new Error('Waveguide measurement needs a wavemeter dip threshold.');

function benchControl(id: string): PracticalControl {
  const control = cfg.controls.find((item) => item.id === id);
  if (!control || control.min === undefined || control.max === undefined ||
    control.step === undefined || typeof control.default !== 'number') {
    throw new Error(`Waveguide measurement requires a numeric ${id} control.`);
  }
  const { label, component, min, max, step, unit, pageStep, turns } = control;
  return { id, label, component, min, max, step, initial: control.default,
    ...(unit === undefined ? {} : { unit }), ...(pageStep === undefined ? {} : { pageStep }), ...(turns === undefined ? {} : { turns }) };
}

const beam = benchControl('beamV');
const repeller = benchControl('repellerV');
const drum = benchControl('wavemeterDrum_mm');
const carriage = benchControl('carriage_mm');
const attenuator = benchControl('attenuatorDial_dB');
const probeDepth = benchControl('probeDepth');
const detectorPlunger = benchControl('detectorPlunger_mm');
const shortPosition = benchControl('shortPos_mm');
const { supply, modulation, meterPower, meterRange } = procedure;
const mode: PracticalControl = {
  ...benchControl('klystronMode'),
  options: [{ value: -1, label: 'Automatic' }, ...Array.from({ length: cfg.models.klystron.nMax + 1 },
    (_, value) => ({ value, label: `Mode ${value}` }))],
};

function coarseStep(control: PracticalControl): number {
  const step = cfg.controls.find(({ id }) => id === control.id)?.pageStep;
  if (!step) throw new Error(`Waveguide measurement needs a coarse step for ${control.id}.`);
  return step;
}

const coarseProbeStep_mm = coarseStep(carriage);
const coarseDrumStep_mm = coarseStep(drum);
const sweepPosition_mm = Array.from(
  { length: Math.floor((carriage.max - carriage.min) / coarseProbeStep_mm) + 1 },
  (_, i) => carriage.min + i * coarseProbeStep_mm,
);

const readControl = (values: PracticalValues, control: PracticalControl): number => values[control.id] ?? control.initial;

function mostRecent(records: readonly PracticalRecord[], key: string): PracticalRecord | undefined {
  return [...records].reverse().find((record) => record.key === key);
}

function sameSource(a: PracticalValues, b: PracticalValues): boolean {
  return [supply, beam, repeller, mode].every((control) => readControl(a, control) === readControl(b, control));
}

function wavemeterPreview(meter: Wavemeter, f_Hz: number, calibration: number) {
  const resonance_mm = meter.drumForFreq_mm(f_Hz, calibration);
  const coarseDrum_mm = drum.min + Math.round((resonance_mm - drum.min) / coarseDrumStep_mm) * coarseDrumStep_mm;
  // One coarse step on each side gives the narrow cavity dip enough room at mobile widths.
  const start = Math.max(drum.min, coarseDrum_mm - coarseDrumStep_mm);
  const end = Math.min(drum.max, coarseDrum_mm + coarseDrumStep_mm);
  const sweepDrum_mm = Array.from({ length: Math.round((end - start) / drum.step) + 1 }, (_, i) => start + i * drum.step);
  return { coarseDrum_mm, sweepDrum_mm, sweepDip_dB: sweepDrum_mm.map((x) => meter.dipDepth_dB(f_Hz, x, calibration)) };
}

export const waveguideMeasurementModel: PracticalModel = {
  id: 'waveguide-measurement',
  controls: [supply, beam, repeller, mode, modulation, drum, carriage, attenuator, probeDepth, detectorPlunger, shortPosition,
    meterPower, meterRange],
  recordKeys: ['source', 'frequency', 'first-minimum', 'second-minimum'],
  read(values, seed, linkOk = true) {
    const models = buildModels(cfg, sessionFrequency_Hz(cfg, seed));
    const env = new MeasurementChannel(seed, 'realistic', channelConfig(cfg, 'realistic')).environment(0);
    const carriage_mm = readControl(values, carriage);
    const drum_mm = readControl(values, drum);
    const supplyOn = readControl(values, supply) === 1;
    const amOn = readControl(values, modulation) === 1;
    const modeIndex = readControl(values, mode);
    const controls: BenchControls = {
      beamV: supplyOn ? readControl(values, beam) : 0,
      repellerV: readControl(values, repeller),
      ...(modeIndex < 0 ? {} : { klystronMode: modeIndex }),
      amOn,
      isolatorReversed: false,
      wavemeterDrum_mm: drum_mm,
      attenuatorDial_dB: readControl(values, attenuator),
      carriageTrue_mm: carriage_mm,
      probeDepth: readControl(values, probeDepth),
      detectorPlunger_mm: readControl(values, detectorPlunger),
      shortPos_mm: readControl(values, shortPosition),
      // The short gives a clear standing wave to measure with the slotted line.
      termination: SHORT,
      linkOk,
    };
    const outputs = solveBench(controls, models, env);
    const sweepDetector_V = sweepPosition_mm.map((x) => solveBench({ ...controls, carriageTrue_mm: x }, models, env).acAmplitude_V);
    const meterFullScale_V = cfg.noise.common.meterFullScale_V * 10 ** (-readControl(values, meterRange) / 20);
    const meterResolution_V = meterFullScale_V / cfg.noise.common.meterDivisions;
    const meterStatus = readControl(values, meterPower) === 0 ? 'Off' : !amOn ? 'AM required'
      : outputs.acAmplitude_V > meterFullScale_V ? 'Over range' : 'Ready';
    const meter_V = meterStatus === 'Ready' ? Math.round(outputs.acAmplitude_V / meterResolution_V) * meterResolution_V : null;

    let minimumIndex: number | null = null;
    if (linkOk && outputs.lambdaG_m !== null && !outputs.probeBeyondLoad) {
      const spacing_mm = (outputs.lambdaG_m * 1000) / 2;
      const distanceFromShort_mm = outputs.xLoad_mm - carriage_mm;
      const nearestIndex = Math.round(distanceFromShort_mm / spacing_mm);
      if (Math.abs(distanceFromShort_mm - nearestIndex * spacing_mm) <= cfg.tolerances.minimumPosition_mm) {
        minimumIndex = nearestIndex;
      }
    }

    return {
      supplyOn,
      amOn,
      oscillating: outputs.oscillating,
      klystronMode: outputs.klystronMode,
      sourcePower_W: outputs.sourcePower_W,
      beamCurrent_A: outputs.supplyCurrent_A,
      chartFrequency_Hz: models.wavemeter.nominalFreq_Hz(drum_mm),
      dip_dB: linkOk ? outputs.dip_dB : 0,
      detector_V: outputs.acAmplitude_V,
      acAmplitude_V: outputs.acAmplitude_V,
      dcLevel_V: outputs.dcLevel_V,
      meterStatus,
      meterFullScale_V,
      meterResolution_V,
      meter_V,
      // The meter scale here is a voltage level relative to its selected full scale.
      meterLevel_dB: meter_V !== null && meter_V > 0 ? 20 * Math.log10(meter_V / meterFullScale_V) : null,
      peakDetector_V: Math.max(...sweepDetector_V),
      carriage_mm,
      broadDimension_mm: models.wg.a_m * 1000,
      minimumIndex,
      sweepPosition_mm,
      sweepDetector_mV: sweepDetector_V.map((v) => v * 1000),
      ...(!linkOk || outputs.lambdaG_m === null ? { coarseDrum_mm: null, sweepDrum_mm: [], sweepDip_dB: [] }
        : wavemeterPreview(models.wavemeter, outputs.freq_Hz, env.wavemeterCalErr)),
    };
  },
  validateRecord(key, snapshot) {
    const { values, readings, records } = snapshot;
    if (readings['supplyOn'] !== true) return 'Power on the klystron supply.';
    if (readings['oscillating'] !== true) return 'Tune the repeller until the source is oscillating.';
    if (key === 'source') return undefined;
    if (readings['amOn'] !== true) return 'Enable square-wave AM to use the AC detector meter.';
    if (readings['meterStatus'] === 'Off') return 'Switch on the detector meter before recording.';
    const meterResolution_V = readings['meterResolution_V'];
    const peakDetector_V = readings['peakDetector_V'];
    if (typeof peakDetector_V !== 'number' || typeof meterResolution_V !== 'number' || peakDetector_V < meterResolution_V) {
      return 'The AC detector signal is too weak. Reduce attenuation, insert the probe and tune the detector plunger.';
    }

    const dip_dB = readings['dip_dB'];
    if (typeof dip_dB !== 'number') return 'The wavemeter dip is unavailable.';
    if (key === 'frequency') {
      const source = mostRecent(records, 'source');
      if (!source || !sameSource(source.values, values)) return 'Record the working source at the current settings before measuring frequency.';
      if (dip_dB < minDip_dB) return 'Tune to the deepest dip before recording the wavemeter frequency.';
      if (readings['meterStatus'] === 'Over range') return 'Reduce meter sensitivity or increase attenuation until the wavemeter dip is on scale.';
      const detector_V = readings['detector_V'];
      if (typeof detector_V !== 'number' || detector_V < meterResolution_V) return 'Move the probe to a stronger detector reading before tuning the wavemeter.';
      return undefined;
    }

    const frequency = mostRecent(records, 'frequency');
    if (!frequency || !sameSource(frequency.values, values)) return 'Record the wavemeter frequency at the current source settings first.';
    if (dip_dB > procedure.maxDetunedDip_dB) return 'Detune the wavemeter before locating a standing-wave minimum.';
    if (readings['meterStatus'] === 'Over range') return 'Reduce meter sensitivity or increase attenuation until you can see the dip.';
    const minimumIndex = readings['minimumIndex'];
    if (typeof minimumIndex !== 'number') return 'Move the probe to the bottom of a dip in the detector reading.';
    if (key === 'second-minimum') {
      const first = mostRecent(records, 'first-minimum');
      const firstIndex = first?.readings['minimumIndex'];
      if (!first || !sameSource(first.values, values) || typeof firstIndex !== 'number') return 'Record the first minimum at the current source settings.';
      if (readControl(first.values, shortPosition) !== readControl(values, shortPosition)) {
        return 'The short has moved, shifting all the minima. Restore its position or record the first minimum again.';
      }
      if (Math.abs(minimumIndex - firstIndex) !== 1) return 'Record the next minimum. Adjacent minima are half a guide wavelength apart.';
    }
    return undefined;
  },
  summarize(records) {
    const frequency = mostRecent(records, 'frequency');
    const first = mostRecent(records, 'first-minimum');
    const second = mostRecent(records, 'second-minimum');
    if (!frequency || !first || !second || !sameSource(frequency.values, first.values) || !sameSource(first.values, second.values) ||
      readControl(first.values, shortPosition) !== readControl(second.values, shortPosition)) return {};

    const d1_mm = first.readings['carriage_mm'];
    const d2_mm = second.readings['carriage_mm'];
    const firstIndex = first.readings['minimumIndex'];
    const secondIndex = second.readings['minimumIndex'];
    const frequencyMeasured_Hz = frequency.readings['chartFrequency_Hz'];
    if (typeof d1_mm !== 'number' || typeof d2_mm !== 'number' || typeof frequencyMeasured_Hz !== 'number' ||
      typeof firstIndex !== 'number' || typeof secondIndex !== 'number' || Math.abs(firstIndex - secondIndex) !== 1) return {};

    const spacing_mm = Math.abs(d2_mm - d1_mm);
    if (spacing_mm === 0 || frequencyMeasured_Hz <= 0) return {};
    const lambdaG_m = (2 * spacing_mm) / 1000;
    const lambdaC_m = (2 * cfg.waveguide.a_mm) / 1000;
    // NV9004 manual, Experiment 2. The known guide width supplies λc for TE10 dispersion.
    const frequencyCalculated_Hz = C0 * Math.hypot(1 / lambdaG_m, 1 / lambdaC_m);
    const frequencyError_percent = (100 * Math.abs(frequencyCalculated_Hz - frequencyMeasured_Hz)) / frequencyMeasured_Hz;
    return {
      spacing_mm,
      lambdaG_m,
      lambda0_m: C0 / frequencyCalculated_Hz,
      frequencyMeasured_Hz,
      frequencyCalculated_Hz,
      frequencyError_percent,
      frequencyAgreement: frequencyError_percent <= 100 * cfg.tolerances.frequency_rel
        ? 'The frequencies agree within the bench tolerance.'
        : 'The difference exceeds the bench tolerance. Refine both minimum positions and the wavemeter dip.',
    };
  },
};
