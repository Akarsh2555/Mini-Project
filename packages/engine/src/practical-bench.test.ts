import { practicalBench } from './practical-bench';
import { PracticalSession, type PracticalAction } from './practical';
import { klystronTuningModel } from './practicals/klystron-tuning';
import { swrReflectionModel } from './practicals/swr-reflection';
import { waveguideMeasurementModel } from './practicals/waveguide-measurement';

const seed = 24;

const experiments = [
  { model: klystronTuningModel, controls: [['power', 1], ['beam', 300], ['repeller', -205]], output: 'sourcePower_mW', detector: 'detector_mV', key: 'cw-peak' },
  { model: waveguideMeasurementModel, controls: [['supplyOn', 1], ['amOn', 1], ['beamV', 300], ['repellerV', -205]], output: 'sourcePower_W', detector: 'acAmplitude_V', key: 'source' },
  { model: swrReflectionModel, controls: [['beamV', 300], ['repellerV', -205]], output: 'power_W', detector: 'detectorV_V', key: 'source' },
] as const;

it.each(experiments)('gates $model.id measurements until the intended connections are bolted', ({ model, controls, output, detector, key }) => {
  const session = new PracticalSession(model, seed);
  const set = (id: string, value: number) => session.apply({ type: 'control', id, value });
  const record = () => session.apply({ type: 'record', key });
  const snapshot = () => session.snapshot(session.log.length);
  const { devices, wires } = practicalBench(model.id);

  controls.forEach(([id, value]) => set(id, value));
  expect(snapshot().readings[output]).toBe(0);
  expect(() => record()).toThrow(/connect and bolt/i);

  devices.forEach((device) => set(`bench:place:${device}`, 1));
  expect(() => set('bench:bolt:0', 1)).toThrow(/connect the cable/i);
  // Exchange two outputs. Every input is occupied and every joint is bolted, but the RF path is wrong.
  wires.forEach((_, i) => {
    set(`bench:wire:${i}`, i === 0 ? 3 : i === 2 ? 1 : i + 1);
    set(`bench:bolt:${i}`, 1);
  });
  const crossed = snapshot();
  expect(crossed.bench?.connections).toHaveLength(wires.length);
  expect(crossed.bench?.connections.every((joint) => joint.bolted)).toBe(true);
  expect(crossed.bench?.ready).toBe(false);
  expect(crossed.readings[detector]).toBe(0);
  expect(() => record()).toThrow(/connect and bolt/i);
  expect(snapshot().records).toEqual([]);

  set('bench:wire:0', 0);
  set('bench:wire:2', 0);
  set('bench:wire:0', 1);
  set('bench:wire:2', 3);
  set('bench:bolt:0', 1);
  expect(snapshot().bench?.ready).toBe(false);
  set('bench:bolt:2', 1);
  expect(snapshot().bench?.ready).toBe(true);
  expect(Number(snapshot().readings[output])).toBeGreaterThan(0);
  expect(Number(snapshot().readings[detector])).toBeGreaterThan(0);
  record();
  expect(snapshot().records.map((entry) => entry.key)).toEqual([key]);

  set('bench:bolt:0', 0);
  expect(snapshot().readings[detector]).toBe(0);
  expect(snapshot().readings[output]).toBe(crossed.readings[output]);
  expect(Number(snapshot().readings[output])).toBeGreaterThan(0);
  expect(() => record()).toThrow(/connect and bolt/i);
  expect(snapshot().records).toHaveLength(1);
  expect(new PracticalSession(model, seed, session.log).snapshot(session.log.length)).toEqual(snapshot());
});

it('retains old meter readings when a restored run is saved and reopened', () => {
  const log: readonly PracticalAction[] = [
    { type: 'control', id: 'beamV', value: 300 },
    { type: 'control', id: 'repellerV', value: -205 },
    { type: 'control', id: 'attenuatorDial_dB', value: 40 },
    { type: 'control', id: 'tunerDepth_mm', value: 1 },
    { type: 'control', id: 'carriage_mm', value: 76.13 },
    { type: 'record', key: 'low-max' },
  ];
  const session = new PracticalSession(swrReflectionModel, seed, log);
  const oldReading = session.snapshot(log.length).records[0];
  expect(oldReading?.readings['meterStatus']).toBe('Below range');
  expect(() => session.apply({ type: 'record', key: 'low-max' })).toThrow(/range/i);

  session.apply({ type: 'control', id: 'attenuatorDial_dB', value: 0 });
  session.apply({ type: 'record', key: 'source' });
  const saved = session.snapshot(session.log.length);
  expect(saved.records.map(({ key }) => key)).toEqual(['low-max', 'source']);
  expect(saved.records[0]).toEqual(oldReading);
  const reopened = new PracticalSession(swrReflectionModel, seed, session.log);
  expect(reopened.snapshot(reopened.log.length)).toEqual(saved);
});

it('restores measurements from a TE10 run that predates the on and AM switches', () => {
  const log: readonly PracticalAction[] = [
    { type: 'control', id: 'beamV', value: 300 },
    { type: 'control', id: 'repellerV', value: -205 },
    { type: 'record', key: 'source' },
  ];
  const restored = new PracticalSession(waveguideMeasurementModel, seed, log);
  const observation = restored.snapshot(0).records[0];
  expect(Number(observation?.readings['acAmplitude_V'])).toBeGreaterThan(0);
  expect(new PracticalSession(waveguideMeasurementModel, seed, restored.log).snapshot(0)).toEqual(restored.snapshot(0));
});
