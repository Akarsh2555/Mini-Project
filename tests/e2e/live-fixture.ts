import { randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import type { ExperimentId, RunAction, RunDetails, RunSnapshotResponse, RunSubmission } from '@lab/contracts';
import { Session } from '@lab/engine';
import { expect } from '@playwright/test';

export function testEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`The browser test setup did not set ${name}.`);
  return value;
}

const csrf = { 'X-Lab-CSRF': '1' };
export const labPath = (experimentId: ExperimentId, runId: string) => `/experiments/${experimentId}/lab/${runId}`;

export async function signIn(request: APIRequestContext, role: 'student' | 'instructor') {
  const response = await request.post('/api/v1/auth/login', {
    headers: csrf,
    data: { email: testEnv(role === 'student' ? 'LAB_E2E_STUDENT_EMAIL' : 'LAB_E2E_TEACHER_EMAIL'), password: testEnv('LAB_E2E_PASSWORD') },
  });
  expect(response.ok(), `Sign in as ${role}`).toBe(true);
}

export async function startRun(request: APIRequestContext, experimentId: ExperimentId, cohortId?: string) {
  const response = await request.post('/api/v1/runs', {
    headers: csrf,
    data: { experimentId, seed: '42', ...(experimentId === 'cutoff-frequency' ? { profile: 'ideal' } : {}),
      ...(cohortId ? { cohortId } : {}) },
  });
  expect(response.ok(), `Create ${experimentId} run`).toBe(true);
  return await response.json() as RunSnapshotResponse;
}

export async function saveActions(request: APIRequestContext, run: RunSnapshotResponse, actions: readonly RunAction[]) {
  const response = await request.post(`/api/v1/runs/${run.run.id}/actions`, {
    headers: { ...csrf, 'Idempotency-Key': randomUUID() },
    data: { baseRevision: run.revision, actions },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return await response.json() as RunSnapshotResponse;
}

export async function cutoffFixture(request: APIRequestContext) {
  const cohortId = testEnv('LAB_E2E_COHORT_ID');
  const started = await startRun(request, 'cutoff-frequency', cohortId);
  const response = await request.get(`/api/v1/runs/${started.run.id}`);
  expect(response.ok()).toBe(true);
  const { configSnapshot, run } = await response.json() as RunDetails;
  if (configSnapshot.experimentId !== 'cutoff-frequency') throw new Error('The cutoff fixture loaded the wrong experiment.');
  const session = new Session(configSnapshot.config, Number(run.seed), 'ideal');
  session.do({ type: 'control', id: 'beamV', value: 300 }, 0.25);
  session.do({ type: 'control', id: 'repellerV', value: -205 }, 0.5);
  const truth = session.truth(0.5);
  const drum = session.models.wavemeter.drumForFreq_mm(truth.f_Hz, 0);
  const minima = truth.minimaRuler_mm.filter((x) => x > 5 && x < 140).slice(0, 2);
  expect(minima).toHaveLength(2);
  const route = ['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short'];
  const actions: RunAction[] = [
    { type: 'place', components: route.map((id) => ({ id })) },
    { type: 'link', links: route.slice(1).map((to, index) => ({ from: route[index] ?? '', to, bolted: true })) },
    { type: 'control', id: 'beamV', value: 300 },
    { type: 'control', id: 'repellerV', value: -205 },
    { type: 'control', id: 'amOn', value: true },
    { type: 'control', id: 'wavemeterDrum_mm', value: Number(drum.toFixed(2)) },
    { type: 'recordFrequency' },
    { type: 'control', id: 'wavemeterDrum_mm', value: 0 },
    ...minima.flatMap((position): RunAction[] => [
      { type: 'control', id: 'carriage_mm', value: Number(position.toFixed(2)) },
      { type: 'recordMinimum' },
    ]),
  ];
  const saved = await saveActions(request, started, actions);
  const result = await request.post(`/api/v1/runs/${saved.run.id}/submit`, {
    headers: csrf,
    data: { baseRevision: saved.revision, answers: { f_Hz: truth.f_Hz, lambdaG_m: truth.lambdaG_m, fc_Hz: truth.fc_Hz } },
  });
  expect(result.ok(), await result.text()).toBe(true);
  const submitted = await result.json() as RunSubmission;
  expect(submitted.grade).toBe('gold');
  return { run: saved.run, submission: submitted };
}
