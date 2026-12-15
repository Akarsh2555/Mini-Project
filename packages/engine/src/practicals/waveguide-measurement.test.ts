import rawBench from '../../../../experiments/cutoff-frequency/config.json';
import { MeasurementChannel } from '../channel';
import { buildModels, channelConfig, parseConfig, sessionFrequency_Hz } from '../factory';
import { PracticalSession, type PracticalRecord, type PracticalSnapshot, type PracticalValues } from '../practical';
import { waveguideMeasurementModel as model } from './waveguide-measurement';

const cfg = parseConfig(rawBench);
const seed = 42;
const models = buildModels(cfg, sessionFrequency_Hz(cfg, seed));
const env = new MeasurementChannel(seed, 'realistic', channelConfig(cfg, 'realistic')).environment(0);
const { v0_V, vrMag_V } = cfg.models.klystron.anchor;
const source = { supplyOn: 1, amOn: 1, beamV: v0_V, repellerV: -vrMag_V };
const actual_Hz = models.klystron.state(source.beamV, source.repellerV).freq_Hz * (1 + env.freqWander);
const drum_mm = Number(models.wavemeter.drumForFreq_mm(actual_Hz, env.wavemeterCalErr).toFixed(2));
const spacing_mm = (models.wg.lambdaG_m(actual_Hz) * 1000) / 2;
const position = (index: number) => Number((env.loadPlaneBase_mm - index * spacing_mm).toFixed(2));
const antinode_mm = position(4.5);

function snapshot(values: PracticalValues, records: readonly PracticalRecord[] = []): PracticalSnapshot {
  return { revision: 0, values, readings: model.read(values, seed), records, results: {} };
}

function observation(key: string, values: PracticalValues): PracticalRecord {
  return { key, values, readings: model.read(values, seed) };
}

it('checks a real wavemeter dip and two adjacent probe minima before comparing their frequencies', () => {
  const sourceRecord = observation('source', source);
  const tuned = { ...source, wavemeterDrum_mm: drum_mm, carriage_mm: antinode_mm };
  const frequencyRecord = observation('frequency', tuned);
  const first = { ...source, wavemeterDrum_mm: 0, carriage_mm: position(4) };
  const second = { ...first, carriage_mm: position(5) };
  const firstRecord = observation('first-minimum', first);
  const secondRecord = observation('second-minimum', second);

  const preview = snapshot(first, [sourceRecord]).readings;
  const positions = preview['sweepDrum_mm'];
  const depths = preview['sweepDip_dB'];
  expect(Array.isArray(positions) && Array.isArray(depths)).toBe(true);
  if (!Array.isArray(positions) || !Array.isArray(depths)) throw new Error('The preview needs paired samples.');
  expect(positions.length).toBeLessThan(150);
  expect(positions.length).toBe(depths.length);
  const previewPeak = Math.max(...depths);
  expect(previewPeak).toBeGreaterThan(2);
  expect(positions[depths.indexOf(previewPeak)]).toBeCloseTo(drum_mm, 2);
  expect(model.validateRecord?.('frequency', snapshot({ ...tuned, wavemeterDrum_mm: 0 }, [sourceRecord]))).toMatch(/deepest dip/);
  expect(model.validateRecord?.('frequency', snapshot(tuned, [sourceRecord]))).toBeUndefined();
  expect(model.validateRecord?.('first-minimum', snapshot({ ...first, wavemeterDrum_mm: drum_mm }, [frequencyRecord]))).toMatch(/Detune/);
  expect(model.validateRecord?.('first-minimum', snapshot(first, [frequencyRecord]))).toBeUndefined();
  expect(model.validateRecord?.('second-minimum', snapshot(second, [frequencyRecord, firstRecord]))).toBeUndefined();
  expect(model.validateRecord?.('second-minimum', snapshot({ ...first, carriage_mm: position(6) }, [frequencyRecord, firstRecord])))
    .toMatch(/next minimum/);

  const results = model.summarize?.([sourceRecord, frequencyRecord, firstRecord, secondRecord]);
  expect(Number(results?.['lambdaG_m'])).toBeCloseTo(models.wg.lambdaG_m(actual_Hz), 4);
  expect(Number(results?.['frequencyCalculated_Hz']) / actual_Hz).toBeCloseTo(1, 3);
  expect(Number(results?.['frequencyError_percent'])).toBeLessThan(0.2);
});

it('changes the detector and scope signals as the physical source and probe controls move', () => {
  const atPeak = { ...source, carriage_mm: antinode_mm, detectorPlunger_mm: env.detectorOptimum_mm };
  const peak = model.read(atPeak, seed);
  const off = model.read({ ...atPeak, supplyOn: 0 }, seed);
  const unmodulated = model.read({ ...atPeak, amOn: 0 }, seed);
  expect(off['beamCurrent_A']).toBe(0);
  expect(off['acAmplitude_V']).toBe(0);
  expect(peak['beamCurrent_A']).toBeGreaterThan(0);
  expect(peak['acAmplitude_V']).toBeGreaterThan(0);
  expect(unmodulated['acAmplitude_V']).toBe(0);
  expect(unmodulated['dcLevel_V']).toBe(2 * Number(peak['dcLevel_V']));
  expect(model.read({ ...atPeak, probeDepth: 0 }, seed)['detector_V']).toBe(0);
  expect(model.read({ ...atPeak, attenuatorDial_dB: 10 }, seed)['detector_V']).toBeLessThan(Number(peak['detector_V']));
  expect(model.read({ ...atPeak, detectorPlunger_mm: env.detectorOptimum_mm + spacing_mm / 2 }, seed)['detector_V'])
    .toBeLessThan(Number(peak['detector_V']));
  expect(model.read({ ...atPeak, klystronMode: 5 }, seed)['sourcePower_W']).toBeLessThan(Number(peak['sourcePower_W']));
  expect(model.read({ ...atPeak, shortPos_mm: spacing_mm / 2 }, seed)['detector_V'])
    .toBeLessThan(Number(peak['detector_V']));
  const wideRange = model.read({ ...atPeak, meterRange_dB: -20 }, seed);
  const narrowRange = model.read({ ...atPeak, meterRange_dB: 20 }, seed);
  const meterOff = model.read({ ...atPeak, meterPower: 0 }, seed);
  expect(wideRange['meter_V']).toBeGreaterThan(0);
  expect(wideRange['meterFullScale_V']).toBe(1);
  expect(narrowRange['meterStatus']).toBe('Over range');
  expect(narrowRange['meter_V']).toBeNull();
  expect(meterOff['meterStatus']).toBe('Off');
  for (const reading of [wideRange, narrowRange, meterOff]) expect(reading['acAmplitude_V']).toBe(peak['acAmplitude_V']);
});

it('rejects a dark detector and measurements whose reflection plane moved between observations', () => {
  const first = { ...source, carriage_mm: position(4) };
  const second = { ...source, carriage_mm: position(5) };
  const records = [
    observation('source', source),
    observation('frequency', { ...source, wavemeterDrum_mm: drum_mm, carriage_mm: antinode_mm }),
    observation('first-minimum', first),
  ];
  expect(model.validateRecord?.('source', snapshot({ ...source, supplyOn: 0 }))).toMatch(/Power on/);
  expect(model.validateRecord?.('second-minimum', snapshot({ ...second, meterPower: 0 }, records))).toMatch(/Switch on/);
  expect(model.validateRecord?.('second-minimum', snapshot({ ...second, amOn: 0 }, records))).toMatch(/square-wave AM/);
  expect(model.validateRecord?.('second-minimum', snapshot({ ...second, probeDepth: 0 }, records))).toMatch(/too weak/);
  const shifted = { ...second, carriage_mm: second.carriage_mm + 5, shortPos_mm: 5 };
  expect(model.validateRecord?.('second-minimum', snapshot(shifted, records))).toMatch(/short has moved/);
  expect(model.summarize?.([...records, observation('second-minimum', shifted)])).toEqual({});
});

it('completes the assembled experiment and reproduces the observations from its log', () => {
  const session = new PracticalSession(model, seed);
  const set = (id: string, value: number) => session.apply({ type: 'control', id, value });
  const capture = (key: string) => session.apply({ type: 'record', key });
  for (const [id, value] of Object.entries(source)) set(id, value);
  expect(session.snapshot(0).readings['sourcePower_W']).toBe(0);
  expect(() => capture('source')).toThrow(/Connect and bolt/);
  set('bench:assemble', 1);
  capture('source');
  set('carriage_mm', antinode_mm);
  set('wavemeterDrum_mm', drum_mm);
  capture('frequency');
  set('wavemeterDrum_mm', 0);
  set('carriage_mm', position(4));
  capture('first-minimum');
  set('carriage_mm', position(5));
  capture('second-minimum');
  const replayed = new PracticalSession(model, seed, session.log);
  expect(replayed.snapshot(1)).toEqual(session.snapshot(1));
  expect(session.snapshot(1).results['frequencyAgreement']).toBe('The frequencies agree within the bench tolerance.');
});
