import { createHash } from 'node:crypto';
import { answerControl, checkRecord, Session } from '@lab/engine';
import goldenV1 from './golden-v1.json';
import {
  applyRunActions, buildRunReport, canonicalJson, computeLogHash, createRunConfig, engineSeedV1, getExperiment,
  getRunGrade, importCutoffEvents, importPracticalEvents, listExperiments, replayFrames, replayRun, RunEngineError,
  runActionSchema, seedSchema, submitRun, type RunAction,
} from './index';

const control = (id: string, value: number | boolean): RunAction => ({ type: 'control', id, value });
const record = (key: string): RunAction => ({ type: 'record', key });

it('catalogues all experiments with real engine controls and calibration metadata', () => {
  const catalogue = listExperiments();
  expect(catalogue.map(({ id }) => id)).toEqual(['klystron-tuning', 'waveguide-measurement', 'swr-reflection', 'smith-impedance', 'cutoff-frequency']);
  for (const { id, controls } of catalogue) {
    expect(controls.length).toBeGreaterThan(5);
    const details = getExperiment(id);
    expect(details).toMatchObject({ config: { experimentId: id, engineVersion: 'v1' } });
    expect(details.procedure.length).toBeGreaterThan(3);
    expect(details.observations.length).toBeGreaterThan(2);
  }
  expect(() => createRunConfig('swr-reflection', 'ideal')).toThrow(RunEngineError);
});

it('keeps each v1 calibration and its replay output pinned to the release fixtures', () => {
  for (const { id } of listExperiments()) {
    const golden = goldenV1.fixtures[id];
    const config = createRunConfig(id);
    expect(config.engineVersion).toBe(goldenV1.engineVersion);
    expect(createHash('sha256').update(canonicalJson(config), 'utf8').digest('hex')).toBe(golden.sha256);
    const view = replayRun(config, goldenV1.seed, golden.events, 1);
    const readings: Readonly<Record<string, unknown>> = 'outputs' in view ? { ...view.outputs } : view.readings;
    for (const [key, expected] of Object.entries(golden.samples)) {
      const reading = readings[key];
      if (typeof reading !== 'number') throw new Error(`Missing numeric ${key} in ${id} replay`);
      expect(reading / expected).toBeCloseTo(1, 11);
    }
  }
});

it('encodes signed seeds exactly while preserving legacy uint32 engine inputs', () => {
  expect(engineSeedV1('4294967295')).toBe(4294967295);
  expect(engineSeedV1('4294967296')).toBe(1);
  expect(engineSeedV1('-9223372036854775808')).toBe(0x80000000);
  expect(seedSchema.safeParse('9223372036854775807').success).toBe(true);
  for (const seed of ['9223372036854775808', '-9223372036854775809', '01', '-0', '1.0', '1e4']) {
    expect(seedSchema.safeParse(seed).success).toBe(false);
  }
});

it('hashes exactly the canonical UTF-8 event envelope across SHA-256 implementations', async () => {
  const left = { seq: 0, eventType: 'control', payload: { value: 7, id: 'cavité' } };
  const right = { eventType: 'control', payload: { id: 'cavité', value: 7 }, seq: 0 };
  const input = {
    experimentId: 'cutoff-frequency', seed: '-9223372036854775808', profile: 'realistic', engineVersion: 'v1',
  } as const;
  const bytes = '{"engineVersion":"v1","events":[{"eventType":"control","payload":{"id":"cavité","value":7},"seq":0}],"experimentId":"cutoff-frequency","profile":"realistic","seed":"-9223372036854775808"}';
  expect(canonicalJson({ '2': 'second', '10': 'first', foo: [NaN, undefined] })).toBe('{"10":"first","2":"second","foo":[null,null]}');
  const expected = createHash('sha256').update(bytes, 'utf8').digest('hex');
  expect(await computeLogHash({ ...input, events: [left] })).toBe(expected);
  expect(await computeLogHash({ ...input, events: [right] })).toBe(expected);
  expect(await computeLogHash({ ...input, seed: '2147483648', events: [right] })).not.toBe(expected);
});

it('uses the same cutoff events on the client and replay server and preserves legacy logical time', () => {
  const config = createRunConfig('cutoff-frequency', 'ideal');
  if (config.experimentId !== 'cutoff-frequency') throw new Error('Expected WR-90 calibration');
  const manual = new Session(config.config, 42, 'ideal');
  manual.do({ type: 'control', id: 'beamV', value: 150 }, 1.35);
  const original = importCutoffEvents(manual.log);
  const preview = applyRunActions(config, '42', original, [control('beamV', 295), control('amOn', true)], 4);
  const events = [...original, ...preview.events];
  expect(events.map(({ seq }) => seq)).toEqual([0, 1, 2]);
  expect(events.map(({ payload }) => payload['logicalTime_s'])).toEqual([1.35, 1.6, 1.85]);
  const cached: unknown = JSON.parse(JSON.stringify(preview.view));
  expect(replayRun(config, '42', events, 4)).toEqual(cached);
  expect(replayFrames(config, '42', events, { offset: 2, limit: 1 })[0]?.view).toEqual(cached);
  expect(() => replayRun(config, '42', events.slice(1), 4)).toThrow('contiguous');
  const bench = applyRunActions(config, '42', [], [{ type: 'place', components: [{ id: 'klystron' }] }], 1);
  expect(replayRun(config, '42', bench.events, 1)).toEqual(bench.view);
});

it('leaves the committed events untouched when any tentative action fails', () => {
  const config = createRunConfig('cutoff-frequency');
  const committed = applyRunActions(config, '23', [], [control('beamV', 275)], 1);
  expect(() => applyRunActions(config, '23', committed.events, [control('beamV', 300), { type: 'recordMinimum' }], 2))
    .toThrow('Start the source before recording a minimum.');
  expect(replayRun(config, '23', committed.events, 1)).toEqual(committed.view);
  expect(runActionSchema.safeParse({ type: 'recordFrequency', f_user_Hz: 1 }).success).toBe(false);
  expect(runActionSchema.safeParse({ type: 'reset' }).success).toBe(false);
});

it('normalizes practical files saved before bench assembly became an explicit action', () => {
  const id = 'waveguide-measurement';
  const events = importPracticalEvents(id, '42', [
    control('beamV', 300), control('repellerV', -205), record('source'),
  ]);
  expect(events[0]).toEqual({ seq: 0, eventType: 'control', payload: { id: 'bench:assemble', value: 1 } });
  const view = replayRun(createRunConfig(id), '42', events, 4);
  expect(view).toMatchObject({ records: [{ key: 'source' }], bench: { ready: true } });
});

it('uses the practical engine for server submissions and deterministic reports', async () => {
  const config = createRunConfig('waveguide-measurement');
  const actions = [
    control('bench:assemble', 1),
    control('supplyOn', 1), control('beamV', 300), control('repellerV', -205), control('amOn', 1), record('source'),
    control('carriage_mm', 102.48), control('wavemeterDrum_mm', 11.64), record('frequency'),
    control('wavemeterDrum_mm', 0), control('carriage_mm', 113.32), record('first-minimum'),
    control('carriage_mm', 91.65), record('second-minimum'),
  ];
  const answers = { lambda0_m: 0.03145375, frequencyCalculated_Hz: 9.531215460e9, lambdaG_m: 0.04334 };
  const active = applyRunActions(config, '42', [], actions, 1);
  expect(getRunGrade(config, active.view)).toBeNull();
  expect(() => applyRunActions(config, '42', active.events, [record(checkRecord)], 2)).toThrow('cannot be used');
  expect(() => submitRun(config, '42', active.events, { lambdaG_m: 1 }, 2)).toThrow('Enter all required');
  const submitted = submitRun(config, '42', active.events, answers, 2);
  expect(submitted).toMatchObject({ grade: 'pass', checks: [{ passed: true }, { passed: true }, { passed: true }], hints: [] });
  expect(submitted.events.map(({ payload }) => payload['id'] ?? payload['key']))
    .toEqual([answerControl('lambdaG_m'), answerControl('lambda0_m'), answerControl('frequencyCalculated_Hz'), checkRecord]);
  const events = [...active.events, ...submitted.events];
  expect(replayRun(config, '42', events, 2)).toEqual(submitted.view);
  expect(submitRun(config, '42', active.events, { ...answers, lambdaG_m: 0.5 }, 2).grade).toBe('fail');
  const left = await buildRunReport(config, '42', events, 'student-42', 'run-42');
  const right = await buildRunReport(structuredClone(config), '42', structuredClone(events), 'student-42', 'run-42');
  expect(left).toEqual(right);
  expect(left.json).toContain('"grade":"pass"');
  expect(JSON.parse(left.json)).toMatchObject({
    header: { runId: 'run-42' },
    captureTraces: {
      frequency: { sweepDrum_mm: expect.arrayContaining([expect.any(Number)]) },
      'first-minimum': { sweepPosition_mm: expect.arrayContaining([expect.any(Number)]) },
    },
  });
  expect(left.csv).toContain('"within tolerance","lambdaG_m","true"');
});

it('preserves cutoff gold and rejects submission before measurements', () => {
  const config = createRunConfig('cutoff-frequency');
  if (config.experimentId !== 'cutoff-frequency') throw new Error('Expected WR-90 calibration');
  const engine = new Session(config.config, 42, config.profile);
  const { f_Hz, lambdaG_m, fc_Hz } = engine.truth(0.25);
  const answers = { f_Hz, lambdaG_m, fc_Hz };
  expect(() => submitRun(config, '42', [], answers, 1)).toThrow('Record a frequency and two distinct minima');
  const view = replayRun(config, '42', importCutoffEvents([{ type: 'submit', ...answers, t: 0.25, seq: 0 }]), 1);
  // The independent graded engine result is the source of the API grade.
  expect('submission' in view && getRunGrade(config, view)?.grade).toBe('gold');
});
