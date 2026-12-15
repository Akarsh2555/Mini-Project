import { applyRunActions, createRunConfig, replayRun, type ExperimentId, type RunAction, type RunSnapshotResponse } from '@lab/contracts';
import { vi } from 'vitest';
import { ApiRequestError } from './http';
import { RunController } from './run-controller';
import type { HydratedRun, RunApi, RunBatchRequest } from './run-api';

const control = (id: string, value: number | boolean): RunAction => ({ type: 'control', id, value });

function server(experimentId: ExperimentId = 'cutoff-frequency', seed = '42') {
  const id = 'my-run';
  const configSnapshot = createRunConfig(experimentId);
  const run = {
    id, experimentId, userId: 'student', cohortId: null, seed, profile: configSnapshot.profile,
    engineVersion: configSnapshot.engineVersion, revision: 0, snapshotSeq: -1, status: 'active',
    createdAt: '', updatedAt: '', archivedAt: null, replacementRunId: null,
  } as const;
  let saved: HydratedRun = {
    details: { run, configSnapshot, submissionId: null, revision: 0, snapshotSeq: -1,
      view: replayRun(configSnapshot, seed, [], 0) },
    events: [],
  };
  function apply(actions: readonly RunAction[]): RunSnapshotResponse {
    const revision = saved.details.revision + 1;
    const result = applyRunActions(configSnapshot, seed, saved.events, actions, revision);
    const events = [...saved.events, ...result.events];
    const snapshotSeq = events.length - 1;
    const updated: RunSnapshotResponse = { run: { ...run, revision, snapshotSeq }, revision, snapshotSeq, view: result.view };
    saved = { details: { ...saved.details, ...updated }, events };
    return updated;
  }
  const receipts = new Map<string, RunSnapshotResponse>();
  const api = {
    load: vi.fn(async () => saved),
    actions: vi.fn(async (_runId, batch: RunBatchRequest, key: string) => {
      const original = receipts.get(key);
      if (original) return original;
      if (batch.baseRevision !== saved.details.revision) throw new ApiRequestError(409, 'stale_revision', 'The run changed.');
      const response = apply(batch.actions);
      receipts.set(key, response);
      return response;
    }),
    submit: vi.fn(async () => { throw new Error('Unexpected submit'); }),
    reset: vi.fn(async () => { throw new Error('Unexpected reset'); }),
  } satisfies RunApi;
  let count = 0;
  const controller = () => new RunController(saved, api, () => `request-${++count}`);
  return { api, controller, apply, load: () => saved };
}

it('previews knobs without a React notification or request, then batches adjacent commits', async () => {
  const { api, controller } = server();
  const lab = controller();
  const settled = vi.fn();
  const live = vi.fn();
  const unlisten = lab.subscribe(settled);
  const unwatch = lab.previewStore.subscribe(live);
  lab.preview([control('beamV', 265)]);
  expect(lab.previewStore.get()).toMatchObject({ controls: { beamV: 265 } });
  expect(settled).not.toHaveBeenCalled();
  expect(live).toHaveBeenCalledTimes(1);
  expect(api.actions).not.toHaveBeenCalled();
  lab.clearPreview();
  expect(lab.previewStore.get()).toBe(lab.getSnapshot().view);
  expect(lab.commit([control('beamV', 275)])).toBe(true);
  expect(lab.commit([control('amOn', true)])).toBe(true);
  expect(lab.getSnapshot().view).toMatchObject({ controls: { beamV: 275, amOn: true } });
  await vi.waitFor(() => expect(lab.getSnapshot().status).toBe('ready'));
  expect(api.actions).toHaveBeenCalledOnce();
  expect(api.actions).toHaveBeenCalledWith('my-run', {
    baseRevision: 0, actions: [control('beamV', 275), control('amOn', true)],
  }, 'request-1');
  unlisten();
  unwatch();
});

it('recovers a lost acknowledgement with the original immutable body and idempotency key', async () => {
  const { api, controller, load } = server();
  const lab = controller();
  const deliver = api.actions.getMockImplementation();
  if (!deliver) throw new Error('Expected a server implementation');
  api.actions.mockImplementationOnce(async (...args) => {
    await deliver(...args);
    throw new TypeError('Connection lost before acknowledgement');
  });
  lab.commit([control('beamV', 280)]);
  await vi.waitFor(() => expect(lab.getSnapshot().status).toBe('error'));
  expect(lab.getSnapshot().pendingCount).toBe(1);
  await lab.retry();
  expect(lab.getSnapshot().status).toBe('ready');
  expect(api.actions.mock.calls[1]).toEqual(api.actions.mock.calls[0]);
  expect(load().events).toHaveLength(1);
});

it('rebases safe controls against the latest confirmed event prefix with a new key', async () => {
  const { api, controller, apply } = server();
  const lab = controller();
  apply([control('amOn', true)]);
  lab.commit([control('beamV', 285)]);
  await vi.waitFor(() => expect(lab.getSnapshot().status).toBe('ready'));
  expect(api.load).toHaveBeenCalledOnce();
  expect(api.actions.mock.calls.map(([, body, key]) => [body.baseRevision, key])).toEqual([
    [0, 'request-1'], [1, 'request-2'],
  ]);
  expect(lab.getSnapshot().view).toMatchObject({ controls: { amOn: true, beamV: 285 } });
});

it('keeps conflicting topology changes for review without overwriting the other tab', async () => {
  const { api, controller, apply } = server();
  const lab = controller();
  const local: RunAction = { type: 'place', components: [{ id: 'klystron' }] };
  apply([{ type: 'place', components: [{ id: 'isolator' }] }]);
  lab.commit([local]);
  await vi.waitFor(() => expect(lab.getSnapshot().status).toBe('conflict'));
  expect(lab.getSnapshot().blockedActions).toEqual([local]);
  expect(lab.getSnapshot().view).toMatchObject({ components: [{ id: 'isolator' }] });
  expect(api.actions).toHaveBeenCalledOnce();
  lab.discardBlocked();
  expect(lab.getSnapshot().blockedActions).toEqual([]);
  expect(lab.getSnapshot().status).toBe('ready');
});

it('asks for a fresh observation if another tab changes its measurement conditions', async () => {
  const { api, controller, apply } = server('waveguide-measurement');
  apply([control('bench:assemble', 1), control('supplyOn', 1), control('beamV', 300), control('repellerV', -205), control('amOn', 1)]);
  const lab = controller();
  apply([control('carriage_mm', 102.48)]);
  const capture: RunAction = { type: 'record', key: 'source' };
  expect(lab.commit([capture])).toBe(true);
  await vi.waitFor(() => expect(lab.getSnapshot().status).toBe('conflict'));
  expect(lab.getSnapshot().blockedActions).toEqual([capture]);
  expect(lab.getSnapshot().view).toMatchObject({ records: [] });
  expect(api.actions).toHaveBeenCalledOnce();
});
