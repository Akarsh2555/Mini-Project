import { describe, expect, it } from 'vitest';
import benchConfig from '../../../../experiments/cutoff-frequency/config.json';
import parameters from '../../../../experiments/swr-reflection/config.json';
import { buildModels, parseConfig } from '../factory';
import { PracticalSession, type PracticalRecord, type PracticalSnapshot, type PracticalValues } from '../practical';
import { answerControl, checkRecord, practicalBench } from '../practical-bench';
import { swrReflectionModel as model } from './swr-reflection';

const seed = 24;
const base = Object.fromEntries(model.controls.map((c) => [c.id, c.initial]));
const valuesFor = (depth_mm: number): PracticalValues => ({ ...base, beamV: 300, repellerV: -205, tunerDepth_mm: depth_mm });

function reading(key: string, values: PracticalValues, x_mm: number): PracticalRecord {
  const at = { ...values, carriage_mm: x_mm };
  return { key, values: at, readings: model.read(at, seed) };
}

function physicalMinimum(values: PracticalValues): { minimum: number; lambdaG: number; swr: number } {
  const lambdaG = Number(model.read(values, seed)['lambdaG_mm']);
  const b = Number(values['tunerDepth_mm']) * 0.6;
  const phi = Math.atan2(-2 * b, -b * b);
  const offset = lambdaG * (Math.PI - phi) / (4 * Math.PI);
  const minimum = 200 + offset - Math.ceil((200 + offset - 75) / (lambdaG / 2)) * (lambdaG / 2);
  const gamma = b / Math.hypot(2, b);
  return { minimum, lambdaG, swr: (1 + gamma) / (1 - gamma) };
}

function snapshot(record: PracticalRecord, records: readonly PracticalRecord[]): PracticalSnapshot {
  return { revision: records.length, values: record.values, readings: record.readings, records, results: {} };
}

describe('standing-wave-ratio practical', () => {
  it('replays a complete run captured with the instrument dial resolution', () => {
    const session = new PracticalSession(model, seed);
    const set = (id: string, value: number) => session.apply({ type: 'control', id, value });
    const record = (key: string) => session.apply({ type: 'record', key });
    const captureAt = (key: string, x_mm: number) => {
      set('carriage_mm', x_mm);
      record(key);
    };
    set('beamV', 300);
    set('repellerV', -205);
    const { devices, wires } = practicalBench(model.id);
    devices.forEach((device) => set(`bench:place:${device}`, 1));
    wires.forEach((_, i) => set(`bench:wire:${i}`, i + 1));
    expect(session.snapshot(session.log.length).readings['probe_W']).toBe(0);
    expect(() => record('source')).toThrow(/bolt/i);
    wires.forEach((_, i) => set(`bench:bolt:${i}`, 1));
    record('source');
    set('wavemeterDrum_mm', 11.58);
    record('frequency');
    set('wavemeterDrum_mm', 0);
    record('detuned');

    set('tunerDepth_mm', 1);
    captureAt('low-max', 76.13);
    set('meterScale', 1);
    captureAt('low-min', 65.27);
    set('tunerDepth_mm', 1.8);
    captureAt('medium-max', 76.83);
    captureAt('medium-min', 65.97);
    set('tunerDepth_mm', 8);
    captureAt('high-min', 68.32);
    captureAt('adjacent-min', 90.04);
    set('scanWindow', 1);
    captureAt('double-left', 68.05);
    captureAt('double-right', 68.60);

    set(answerControl('lowSwr'), 1.806);
    set(answerControl('lowReflection'), 0.287);
    set(answerControl('doubleSwr'), 25.14);
    record(checkRecord);
    const report = session.snapshot(session.log.length);
    expect(report.records).toHaveLength(model.recordKeys.length);
    expect(report.results['lowSwr']).toBeCloseTo(1.8064, 3);
    expect(report.results['mediumSwr']).toBeCloseTo(2.8106, 3);
    expect(report.results['lambdaG_mm']).toBeCloseTo(43.44, 2);
    expect(Number(report.results['exactDoubleSwr'])).toBeCloseTo(25, 0);
    expect(report.checks).toHaveLength(3);
    expect(report.checks?.every((check) => check.passed)).toBe(true);
    expect(new PracticalSession(model, seed, session.log).snapshot(session.log.length)).toEqual(report);
  });

  it('replays a legacy observation captured below the new meter sensitivity floor', () => {
    const session = new PracticalSession(model, seed, [
      { type: 'control', id: 'beamV', value: 300 },
      { type: 'control', id: 'repellerV', value: -205 },
      { type: 'control', id: 'attenuatorDial_dB', value: 40 },
      { type: 'control', id: 'tunerDepth_mm', value: 1 },
      { type: 'control', id: 'carriage_mm', value: 76.13 },
      { type: 'record', key: 'low-max' },
      { type: 'control', id: 'carriage_mm', value: 65.27 },
      { type: 'record', key: 'low-min' },
    ]);
    const report = session.snapshot(0);
    expect(report.readings['meterStatus']).toBe('Below range');
    expect(report.results['lowSwr']).toBeCloseTo(1.8064, 3);
  });

  it('measures the cavity dip and requires detuning before SWR measurement', () => {
    const values = valuesFor(0);
    const baseline = model.read(values, seed);
    const source_Hz = Number(baseline['freq_Hz']);
    expect(source_Hz).toBeGreaterThan(0);
    const { wavemeter } = buildModels(parseConfig(benchConfig), source_Hz);
    const drum_mm = wavemeter.drumForFreq_mm(source_Hz, 0);
    const resonant = reading('frequency', { ...values, wavemeterDrum_mm: drum_mm }, 0);
    expect(resonant.readings['meterFrequency_Hz']).toBeCloseTo(source_Hz, 3);
    expect(Number(resonant.readings['probe_W']) / Number(baseline['probe_W'])).toBeCloseTo(0.6, 5);
    expect(model.validateRecord?.('frequency', snapshot(resonant, []))).toBeUndefined();
    expect(model.validateRecord?.('frequency', snapshot(reading('frequency', values, 0), []))).toMatch(/dip/i);
    expect(model.validateRecord?.('detuned', snapshot(resonant, [resonant]))).toMatch(/away/i);
    const detuned = reading('detuned', values, 0);
    expect(model.validateRecord?.('detuned', snapshot(detuned, [resonant]))).toBeUndefined();
    const changedSource = reading('detuned', { ...values, repellerV: -204 }, 0);
    expect(model.validateRecord?.('detuned', snapshot(changedSource, [resonant]))).toMatch(/same/i);
  });

  it('responds to every added meter control and records calibrated power only on scale', () => {
    const values = valuesFor(1);
    const live = model.read(values, seed);
    expect(live['meterStatus']).toBe('On scale');
    expect(live['meterPower_W']).toBeCloseTo(Number(live['probe_W']), 12);
    expect(Number(live['acAmplitude_V'])).toBeGreaterThan(0);
    const drifts = [
      ['meterPower', 0, 'meterStatus'],
      ['meterRange_dB', 20, 'meterReading'],
      ['meterGain_dB', -4, 'meterReading'],
      ['meterScale', 1, 'meterUnit'],
      ['amOn', 0, 'acAmplitude_V'],
      ['detectorPlunger_mm', 8, 'detectorV_V'],
      ['wavemeterDrum_mm', 12, 'meterFrequency_Hz'],
    ] as const;
    for (const [id, value, readingKey] of drifts) {
      expect(model.read({ ...values, [id]: value }, seed)[readingKey], id).not.toBe(live[readingKey]);
    }
    const adjusted = model.read({ ...values, detectorPlunger_mm: 8, meterGain_dB: -4 }, seed);
    expect(adjusted['meterPower_W']).toBeCloseTo(Number(live['probe_W']), 12);
    expect(Number(adjusted['detectorV_V'])).toBeLessThan(Number(live['detectorV_V']));
    for (const cfg of parameters.controls) {
      expect(cfg.affects.length, cfg.id).toBeGreaterThan(0);
      for (const key of cfg.affects) expect(live).toHaveProperty(key);
    }
    const { minimum, lambdaG } = physicalMinimum(values);
    const overloaded = reading('low-max', { ...values, meterRange_dB: 50, meterGain_dB: 20 }, minimum + lambdaG / 4);
    expect(overloaded.readings['meterStatus']).toBe('Overload');
    expect(overloaded.readings['meterPower_W']).toBeNull();
    expect(model.validateRecord?.('low-max', snapshot(overloaded, []))).toMatch(/lower.*gain/i);
    const off = reading('low-max', { ...values, meterPower: 0 }, minimum + lambdaG / 4);
    expect(model.validateRecord?.('low-max', snapshot(off, []))).toMatch(/switch on/i);
    const below = reading('low-max', { ...values, meterRange_dB: 10, attenuatorDial_dB: 50 }, minimum + lambdaG / 4);
    expect(below.readings['meterStatus']).toBe('Below range');
    expect(model.validateRecord?.('low-max', snapshot(below, []))).toMatch(/increase.*gain/i);
  });

  it('generates a flat matched trace and changes the pattern as tuner depth increases', () => {
    const matched = model.read(valuesFor(0), seed)['tracePower_uW'] as readonly number[];
    const mismatch = model.read(valuesFor(3), seed)['tracePower_uW'] as readonly number[];
    expect(Math.max(...matched)).toBeCloseTo(Math.min(...matched), 10);
    expect(Math.max(...mismatch) / Math.min(...mismatch)).toBeGreaterThan(10);
    const closeup = model.read({ ...valuesFor(8), scanWindow: 1, carriage_mm: 70 }, seed)['traceX_mm'];
    expect(Array.isArray(closeup) && [closeup[0], closeup.at(-1)]).toEqual([68, 72]);
  });

  it('measures direct SWR and reflection from the square root of the captured power ratio', () => {
    const values = valuesFor(1);
    const { minimum, lambdaG, swr } = physicalMinimum(values);
    const max = reading('low-max', values, minimum + lambdaG / 4);
    const min = reading('low-min', values, minimum);
    expect(model.validateRecord?.('low-max', snapshot(max, []))).toBeUndefined();
    expect(model.validateRecord?.('low-min', snapshot(min, [max]))).toBeUndefined();
    const result = model.summarize?.([max, min]);
    expect(result?.['lowSwr']).toBeCloseTo(swr, 9);
    expect(result?.['lowReflection']).toBeCloseTo((swr - 1) / (swr + 1), 9);
    const changed = reading('low-min', { ...values, attenuatorDial_dB: 1 }, minimum);
    expect(model.validateRecord?.('low-min', snapshot(changed, [max]))).toMatch(/keep all settings/i);
  });

  it('recovers the high SWR from measured double-power width and rejects the wrong side of the null', () => {
    const values = valuesFor(8);
    const { minimum, lambdaG, swr } = physicalMinimum(values);
    const delta = lambdaG * Math.asin(1 / Math.sqrt(swr * swr - 1)) / (2 * Math.PI);
    const centre = reading('high-min', values, minimum);
    const adjacent = reading('adjacent-min', values, minimum + lambdaG / 2);
    const left = reading('double-left', values, minimum - delta);
    const right = reading('double-right', values, minimum + delta);
    expect(model.validateRecord?.('adjacent-min', snapshot(adjacent, [centre]))).toBeUndefined();
    expect(model.validateRecord?.('double-left', snapshot(left, [centre, adjacent]))).toBeUndefined();
    expect(model.validateRecord?.('double-left', snapshot(right, [centre, adjacent]))).toMatch(/left side/i);
    expect(Number(left.readings['probe_W']) / Number(centre.readings['probe_W'])).toBeCloseTo(2, 9);
    const result = model.summarize?.([centre, adjacent, left, right]);
    expect(result?.['lambdaG_mm']).toBeCloseTo(lambdaG, 9);
    expect(result?.['exactDoubleSwr']).toBeCloseTo(swr, 9);
    expect(Number(result?.['doubleSwr']) / swr).toBeCloseTo(1, 2);
  });
});
