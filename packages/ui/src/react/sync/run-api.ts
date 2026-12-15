import type { RunAction, RunDetails, RunEvent, RunEventPage, RunSnapshotResponse, RunSubmission, SubmitAnswers } from '@lab/contracts';
import { apiRequest } from './http';

export interface HydratedRun {
  details: RunDetails;
  events: readonly RunEvent[];
}

export interface RunBatchRequest {
  baseRevision: number;
  actions: readonly RunAction[];
}

export interface RunApi {
  load(runId: string, signal?: AbortSignal): Promise<HydratedRun>;
  actions(runId: string, batch: RunBatchRequest, key: string): Promise<RunSnapshotResponse>;
  submit(runId: string, baseRevision: number, answers: SubmitAnswers): Promise<RunSubmission>;
  reset(runId: string): Promise<RunSnapshotResponse>;
}

const path = (runId: string) => '/runs/' + encodeURIComponent(runId);

async function load(runId: string, signal?: AbortSignal): Promise<HydratedRun> {
  const options = signal ? { signal } : {};
  const details = await apiRequest<RunDetails>(path(runId), options);
  const events: RunEvent[] = [];
  const eventCount = details.snapshotSeq + 1;
  for (let page = 1; events.length < eventCount; page += 1) {
    const suffix = `/events?page=${page}&limit=100&snapshotSeq=${details.snapshotSeq}`;
    const result = await apiRequest<RunEventPage>(path(runId) + suffix, options);
    if (result.snapshotSeq !== details.snapshotSeq || result.total !== eventCount || !result.items.length ||
      result.items.some(({ seq }, index) => seq !== events.length + index)) {
      throw new Error('The saved run history is incomplete. Reload this run before making changes.');
    }
    events.push(...result.items);
  }
  if (events.length !== eventCount) throw new Error('The saved run history does not match the snapshot.');
  return { details, events };
}

export const runApi: RunApi = {
  load,
  actions: (runId, body, idempotencyKey) => apiRequest(path(runId) + '/actions', { method: 'POST', body, idempotencyKey }),
  submit: (runId, baseRevision, answers) => apiRequest(path(runId) + '/submit', { method: 'POST', body: { baseRevision, answers } }),
  reset: (runId) => apiRequest(path(runId) + '/reset', { method: 'POST', body: {} }),
};

export function runReportUrl(runId: string, format: 'json' | 'csv' = 'csv'): string {
  return '/api/v1' + path(runId) + '/report?format=' + format;
}
