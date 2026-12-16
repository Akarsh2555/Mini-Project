import { gammaFromNormalizedImpedance, SHORT } from '@lab/core';
import { describe, expect, it } from 'vitest';
import benchConfig from '../../../../experiments/cutoff-frequency/config.json';
import experiment from '../../../../experiments/smith-impedance/config.json';
import swrConfig from '../../../../experiments/swr-reflection/config.json';
import { buildModels, parseConfig, sessionFrequency_Hz } from '../factory';
import { PracticalSession } from '../practical';
import { answerControl, checkRecord } from '../practical-bench';
import { smithImpedanceModel as model } from './smith-impedance';

const seed = 24;
const bench = parseConfig(benchConfig);

function configuredRun() {
  const session = new PracticalSession(model, seed);
  const set = (id: string, value: number) => session.apply({ type: 'control', id, value });
  const record = (key: string) => session.apply({ type: 'record', key });
  const capture = (key: string, x_mm: number) => {
    set('carriage_mm', Math.round(x_mm * 100) / 100);
    record(key);
  };
  const snapshot = () => session.snapshot(session.log.length);
  set('beamV', 300);
  set('repellerV', -205);
  set('bench:assemble', 1);
  return { session, set, record, capture, snapshot };
}

function prepareLoad(run: ReturnType<typeof configuredRun>) {
  const { set, record, snapshot } = run;
  const f_Hz = Number(snapshot().readings['freq_Hz']);
  const models = buildModels(bench, sessionFrequency_Hz(bench, seed));
  const lambdaG_mm = models.wg.lambdaG_m(f_Hz) * 1000;
  const loadPlane_mm = bench.models.line.loadPlaneBase_mm;
  record('source');
  set('wavemeterDrum_mm', Math.round(models.wavemeter.drumForFreq_mm(f_Hz, 0) * 100) / 100);
  record('frequency');
  set('wavemeterDrum_mm', 0);
  record('detuned');
  const depth_mm = 3.4;
  set('tunerDepth_mm', depth_mm);
  const b = depth_mm * swrConfig.tuner.susceptancePerMm;
  const impedance = { re: 1 / (1 + b ** 2), im: -b / (1 + b ** 2) };
  const gamma = gammaFromNormalizedImpedance(impedance);
  if (!gamma) throw new Error('The chosen tuner depth should describe a passive load.');
  const loadMin_mm = models.line.minimaRuler_mm(f_Hz, gamma, loadPlane_mm, 10)
    .find((position) => position > 55 && position < 90);
  if (loadMin_mm === undefined) throw new Error('Expected an unknown-load minimum within carriage travel.');
  const shortA_mm = models.line.minimaRuler_mm(f_Hz, SHORT, loadPlane_mm, 10)
    .sort((a, b) => Math.abs(a - loadMin_mm) - Math.abs(b - loadMin_mm))[0];
  if (shortA_mm === undefined) throw new Error('Expected a nearby short-circuit minimum.');
  const shortB_mm = shortA_mm + lambdaG_mm / 2;
  const max_mm = loadMin_mm + lambdaG_mm / 4;
  return { lambdaG_mm, loadMin_mm, max_mm, shortA_mm, shortB_mm, impedance, gamma };
}

describe('Smith chart impedance practical', () => {
  it('reconstructs the load from measured powers and carriage readings and grades the replay identically', () => {
    const run = configuredRun();
    const { session, capture, set, record, snapshot } = run;
    const expected = prepareLoad(run);
    capture('load-max', expected.max_mm);
    set('meterScale', 1);
    capture('load-min', expected.loadMin_mm);
    expect(snapshot().results['normalizedResistance']).toBeNull();
    set('terminationMode', 1);
    capture('short-min-a', expected.shortA_mm);
    expect(snapshot().readings['meterStatus']).toBe('Below range');
    capture('short-min-b', expected.shortB_mm);

    const complete = snapshot();
    const { results } = complete;
    expect(complete.records).toHaveLength(model.recordKeys.length);
    expect(results['swr']).toBeGreaterThan(1);
    expect(results['lambdaG_mm']).toBeCloseTo(expected.lambdaG_mm, 1);
    expect(results['shift_mm']).toBeCloseTo(expected.shortA_mm - expected.loadMin_mm, 1);
    expect(results['normalizedResistance']).toBeCloseTo(expected.impedance.re, 3);
    expect(results['normalizedReactance']).toBeCloseTo(expected.impedance.im, 3);
    const referenceImpedance_ohm = Number(results['referenceImpedance_ohm']);
    expect(referenceImpedance_ohm).toBeGreaterThan(500);
    expect(referenceImpedance_ohm).toBeLessThan(550);
    expect(results['resistance_ohm']).toBeCloseTo(expected.impedance.re * referenceImpedance_ohm, 0);
    expect(results['reactance_ohm']).toBeCloseTo(expected.impedance.im * referenceImpedance_ohm, 0);
    expect(results['gammaReal']).toBeCloseTo(expected.gamma.re, 2);
    expect(results['gammaImag']).toBeCloseTo(expected.gamma.im, 2);
    for (const key of ['swr', 'lambdaG_mm', 'shift_mm', 'normalizedResistance', 'normalizedReactance']) {
      set(answerControl(key), Number(results[key]));
    }
    record(checkRecord);
    expect(snapshot().checks).toHaveLength(5);
    expect(snapshot().checks?.every(({ passed }) => passed)).toBe(true);
    expect(new PracticalSession(model, seed, session.log).snapshot(session.log.length)).toEqual(snapshot());
  });

  it('rejects the wrong termination, incompatible power samples, and nonadjacent short nulls', () => {
    const run = configuredRun();
    const { set, capture, record, snapshot } = run;
    const expected = prepareLoad(run);
    expect(() => record('short-min-a')).toThrow(/reference short/i);
    set('terminationMode', 1);
    expect(() => capture('short-min-a', expected.shortA_mm)).toThrow(/valid unknown-load maximum and minimum/i);
    set('terminationMode', 0);
    expect(() => capture('load-max', expected.max_mm + 2)).toThrow(/closer.*maximum/i);
    capture('load-max', expected.max_mm);
    set('meterGain_dB', -1);
    expect(() => capture('load-min', expected.loadMin_mm)).toThrow(/range and gain fixed/i);
    set('meterGain_dB', 0);
    capture('load-min', expected.loadMin_mm);
    set('terminationMode', 1);
    expect(() => capture('short-min-a', expected.shortB_mm)).toThrow(/closest/i);
    capture('short-min-a', expected.shortA_mm);
    expect(() => capture('short-min-b', expected.shortA_mm)).toThrow(/adjacent/i);
    expect(snapshot().results['normalizedReactance']).toBeNull();
    capture('short-min-b', expected.shortB_mm);
    expect(snapshot().results['normalizedReactance']).toBeCloseTo(expected.impedance.im, 3);

    set('terminationMode', 0);
    capture('load-max', expected.max_mm + expected.lambdaG_mm / 2);
    expect(snapshot().results['swr']).toBeNull();
    capture('load-min', expected.loadMin_mm + expected.lambdaG_mm / 2);
    expect(snapshot().results['swr']).toBeGreaterThan(1);
    expect(snapshot().results['normalizedReactance']).toBeNull();
  });

  it('updates the detector and standing-wave trace when the load is switched, and removes RF when a flange is loosened', () => {
    const { set, snapshot } = configuredRun();
    set('tunerDepth_mm', 3.4);
    set('carriage_mm', 70);
    const unknown = snapshot().readings;
    expect(unknown['probe_W']).toBeGreaterThan(0);
    set('terminationMode', 1);
    const short = snapshot().readings;
    for (const control of experiment.controls) {
      for (const affects of control.affects) expect(short[affects], affects).not.toEqual(unknown[affects]);
    }
    set('bench:bolt:0', 0);
    const disconnected = snapshot().readings;
    expect(disconnected['probe_W']).toBe(0);
    expect(disconnected['acAmplitude_V']).toBe(0);
    expect(disconnected['current_A']).toBe(short['current_A']);
  });
});
