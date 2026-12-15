import { acquireFrame, periodOf, scopeSpectrum, signalLevels, triggerPhase, type ScopeSettings } from './cro';

const settings: ScopeSettings = {
  voltsPerDiv: 0.05, timePerDiv_s: 0.0005, coupling: 'DC', trigger: 'auto', edge: 'rising',
  trigger_V: null, verticalDiv: 0, horizontalDiv: 0, intensity: 1, focus: 1, spectrum: false,
};

it('derives the trigger and coupling from the live detector signal', () => {
  const signal = { ac_V: 0.08, dc_V: 0.04, amOn: true };
  expect(triggerPhase(signal, settings)).toBe(0);
  expect(triggerPhase(signal, { ...settings, edge: 'falling' })).toBe(0.0005);
  expect(triggerPhase(signal, { ...settings, trigger_V: 0.1 })).toBeNull();
  expect(signalLevels(signal, 'AC')).toEqual([-0.04, 0.04]);
  expect(signalLevels(signal, 'GND')).toEqual([0, 0]);
  expect(signalLevels({ ...signal, amOn: false }, 'DC')).toEqual([0.04, 0.04]);
});

it('displays the 1 kHz detected envelope and its odd harmonics', () => {
  const bins = scopeSpectrum({ ac_V: 0.08, dc_V: 0.04, amOn: true }, 'AC');
  expect(bins[0]).toBeCloseTo(0, 9);
  expect(bins.indexOf(Math.max(...bins))).toBe(8);
  expect(bins[8]).toBeCloseTo((2 * 0.08) / Math.PI, 3);
  expect(bins[16]).toBeCloseTo(0, 9);
  expect(bins[24]).toBeGreaterThan(0);
});

it('preserves a held frame and requires a trigger even in spectrum view', () => {
  const input = { ac_V: 0.08, dc_V: 0.04, amOn: true };
  const captured = acquireFrame(undefined, input, settings, true);
  expect(captured).toMatchObject({ signal: input, coupling: 'DC', phase_s: 0 });
  const different = { ac_V: 0.12, dc_V: 0.06, amOn: true };
  expect(acquireFrame(captured, different, { ...settings, coupling: 'AC' }, false)).toBe(captured);
  expect(acquireFrame(captured, different, {
    ...settings, trigger: 'single', spectrum: true, trigger_V: 0.2,
  }, true)).toBe(captured);
  expect(acquireFrame(captured, different, {
    ...settings, trigger: 'normal', coupling: 'AC', edge: 'falling',
  }, true)).toMatchObject({ signal: different, coupling: 'AC', phase_s: 0.0005 });
});

it('triggers on the sampled sweep rather than treating it as a 1 kHz rectangle', () => {
  const signal = { ac_V: 0.04, dc_V: 0.025, amOn: true, modulation_Hz: 125, trace_mV: [5, 45, 5] };
  expect(periodOf(signal)).toBeCloseTo(0.008, 12);
  expect(signalLevels(signal, 'AC')[0]).toBeCloseTo(-0.02, 12);
  expect(signalLevels(signal, 'AC')[1]).toBeCloseTo(0.02, 12);
  expect(triggerPhase(signal, settings)).toBeCloseTo(0.002, 12);
  expect(triggerPhase(signal, { ...settings, edge: 'falling', coupling: 'AC' })).toBeCloseTo(0.006, 12);
  const bins = scopeSpectrum(signal, 'AC');
  expect(bins[0]).toBeCloseTo(0, 12);
  expect(bins[24]).toBeLessThan((bins[8] ?? 0) / 7);
});
