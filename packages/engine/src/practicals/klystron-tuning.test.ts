import type { PracticalRecord, PracticalValues } from '../practical';
import experiment from '../../../../experiments/klystron-tuning/config.json';
import { klystronTuningModel } from './klystron-tuning';

const model = klystronTuningModel;
const seed = 1301054341;
const initial = Object.fromEntries(model.controls.map((control) => [control.id, control.initial]));
const active = { ...initial, power: 1, beam: 300, repeller: -205 };

function tuneDrum(values: PracticalValues): PracticalValues {
  const sample = model.read(values, seed);
  const positions = sample['drumSweep_mm'];
  const depths = sample['drumSweep_dB'];
  if (!Array.isArray(positions) || !Array.isArray(depths)) throw new Error('Expected CW chart data.');
  const chosen = positions[depths.indexOf(Math.max(...depths))];
  if (typeof chosen !== 'number') throw new Error('Expected a wavemeter dip.');
  return { ...values, drum: Math.round(chosen * 100) / 100 };
}

function capture(key: string, values: PracticalValues, records: readonly PracticalRecord[] = []): PracticalRecord {
  const readings = model.read(values, seed);
  expect(model.validateRecord?.(key, { revision: 0, values, readings, records, results: {} })).toBeUndefined();
  return { key, values, readings };
}

it('calculates tuning range from two same-mode half-power wavemeter observations', () => {
  const peak = capture('cw-peak', active);
  expect(peak.readings['sourcePower_mW']).toBeCloseTo(25, 5);
  const center = capture('cw-frequency', tuneDrum(active), [peak]);

  const untuned = { ...active, repeller: -214 };
  expect(model.validateRecord?.('more-negative-edge', {
    revision: 0, values: untuned, readings: model.read(untuned, seed), records: [peak], results: {},
  })).toMatch(/dip/i);

  const left = capture('more-negative-edge', tuneDrum(untuned), [peak, center]);
  const right = capture('less-negative-edge', tuneDrum({ ...active, repeller: -196 }), [peak, center, left]);
  const result = model.summarize?.([peak, center, left, right]);
  expect(result?.['halfPower_mW']).toBeCloseTo(12.5, 5);
  expect(Number(result?.['tuningRange_MHz'])).toBeGreaterThan(25);
  expect(Number(result?.['tuningRange_MHz'])).toBeLessThan(29);
  expect(result?.['sensitivity_MHz_per_V']).toBeCloseTo(1.5, 1);
  const anotherMode = capture('cw-peak', { ...active, repeller: -21.5 });
  expect(model.summarize?.([peak, center, left, right, anotherMode])?.['tuningRange_MHz']).toBeNull();
});

it('expands the AM trace at the actual modulating rate and limits the FM plot to the configured sweep', () => {
  const off = model.read({ ...active, power: 0, mode: 1 }, seed);
  expect(off['beamCurrent_mA']).toBe(0);
  expect(off['envelope_mVpp']).toBe(0);

  const amValues = { ...active, mode: 1, amFrequency: 500 };
  const am = capture('am-trace', amValues);
  expect(Number(am.readings['envelope_mVpp'])).toBeGreaterThan(0);
  expect(am.readings['time_ms']).toMatchObject([0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6]);
  expect(model.read({ ...amValues, amFrequency: 1000 }, seed)['time_ms']).not.toEqual(am.readings['time_ms']);

  const fm = capture('fm-sweep', { ...active, mode: 2, fmAmplitude: 60, fmFrequency: 125 });
  const axis = fm.readings['sweep_V'];
  if (!Array.isArray(axis)) throw new Error('Expected an FM sweep.');
  expect(axis[0]).toBe(-235);
  expect(axis.at(-1)).toBe(-175);
  expect(fm.readings['sweepPeriod_ms']).toBe(8);
  expect(fm.readings['sweepPeak_mW']).toBeCloseTo(25, 5);
});

it('shifts the measured cavity frequency and lowers coupled power when the mount plunger is detuned', () => {
  const matched = tuneDrum(active);
  const detuned = tuneDrum({ ...active, cavityPlunger: 9 });
  const reference = model.read(matched, seed);
  const retuned = model.read(detuned, seed);
  expect(Number(reference['chart_GHz']) - Number(retuned['chart_GHz'])).toBeGreaterThan(0.05);
  expect(retuned['beamCurrent_mA']).toBe(reference['beamCurrent_mA']);
  expect(Number(retuned['sourcePower_mW'])).toBeLessThan(Number(reference['sourcePower_mW']));
  expect(Number(retuned['detector_mV'])).toBeLessThan(Number(reference['detector_mV']));
  expect(model.validateRecord?.('cw-peak', {
    revision: 0, values: detuned, readings: retuned, records: [], results: {},
  })).toMatch(/mount plunger/i);
  const peak = capture('cw-peak', active);
  expect(model.validateRecord?.('cw-frequency', {
    revision: 0, values: detuned, readings: retuned, records: [peak], results: {},
  })).toMatch(/same .*mount plunger/i);
});

it('requires a valid DC range while leaving microwave power independent of the meter scale', () => {
  const onScale = model.read(active, seed);
  expect(onScale['meterStatus']).toBe('On scale');
  expect(Math.abs(Number(onScale['detectorCurrent_uA']) - Number(onScale['detector_mV']))).toBeLessThanOrEqual(0.05);
  const smallRange = { ...active, meterRange: 20 };
  const over = model.read(smallRange, seed);
  expect(over['meterStatus']).toBe('Over range');
  expect(over['detectorCurrent_uA']).toBeNull();
  expect(over['detector_mV']).toBe(onScale['detector_mV']);
  expect(over['sourcePower_mW']).toBe(onScale['sourcePower_mW']);
  expect(model.validateRecord?.('cw-peak', {
    revision: 0, values: smallRange, readings: over, records: [], results: {},
  })).toMatch(/higher DC range/i);
  expect(model.read({ ...smallRange, attenuation: 30 }, seed)['meterStatus']).toBe('On scale');
});

it('passes FM through the complete detector path and produces a periodic CRO trace', () => {
  const fm = { ...active, mode: 2, fmAmplitude: 60, fmFrequency: 125 };
  const before = model.read(fm, seed);
  const reduced = model.read({ ...fm, attenuation: 10 }, seed);
  expect(reduced['sweep_mW']).toEqual(before['sweep_mW']);
  expect(Number(reduced['envelope_mVpp'])).toBeLessThan(Number(before['envelope_mVpp']));
  expect(reduced['sweepDetector_mV']).not.toEqual(before['sweepDetector_mV']);
  const samples = before['scopeTrace_mV'];
  const times = before['scopeTime_ms'];
  if (!Array.isArray(samples) || !Array.isArray(times)) throw new Error('Expected a time-domain detector trace.');
  expect(samples).toHaveLength(times.length);
  expect(samples[0]).toBe(samples.at(-1));
  expect(times[0]).toBe(0);
  expect(times.at(-1)).toBe(8);
  const slower = model.read({ ...fm, fmFrequency: 50 }, seed);
  expect(slower['scopeTrace_mV']).toEqual(samples);
  expect(slower['scopeTime_ms']).not.toEqual(times);
});

it('links each configured control to a live measurement or sweep when it is in use', () => {
  const am = { ...active, mode: 1 };
  const fm = { ...active, mode: 2 };
  const adjustments: Readonly<Record<string, { operatingPoint: PracticalValues; value: number }>> = {
    power: { operatingPoint: active, value: 0 },
    mode: { operatingPoint: active, value: 1 },
    beam: { operatingPoint: active, value: 330 },
    repeller: { operatingPoint: active, value: -214 },
    cavityPlunger: { operatingPoint: active, value: 9 },
    attenuation: { operatingPoint: active, value: 10 },
    plunger: { operatingPoint: active, value: 22 },
    drum: { operatingPoint: active, value: 1 },
    meterRange: { operatingPoint: active, value: 20 },
    amAmplitude: { operatingPoint: am, value: 30 },
    amFrequency: { operatingPoint: am, value: 500 },
    fmAmplitude: { operatingPoint: fm, value: 60 },
    fmFrequency: { operatingPoint: fm, value: 125 },
  };
  for (const { id, affects } of experiment.controls) {
    const adjustment = adjustments[id];
    if (!adjustment) throw new Error(`No test adjustment for ${id}.`);
    const { operatingPoint, value } = adjustment;
    const before = model.read(operatingPoint, seed);
    const after = model.read({ ...operatingPoint, [id]: value }, seed);
    expect(affects.some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])), id).toBe(true);
  }
});
