import { randomBytes } from 'node:crypto';
import { RunEngineError, type RunEvent, type RunMetadata, type RunSnapshotResponse, type RunSubmission } from '@lab/contracts';
import type { RunEventRow, RunRow, SubmissionRow } from '@lab/db';
import { z } from 'zod';
import { ApiError } from './errors';

export const pageShape = {
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

export const revisionSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const snapshotSeqSchema = z.coerce.number().int().min(-1).max(Number.MAX_SAFE_INTEGER);

export const newSeed = (): string => randomBytes(8).readBigInt64BE().toString();

export function publicRun(row: RunRow): RunMetadata {
  return {
    id: row.id,
    experimentId: row.experimentId,
    userId: row.userId,
    cohortId: row.cohortId,
    seed: row.seed.toString(),
    profile: row.profile,
    engineVersion: row.configSnapshot.engineVersion,
    revision: row.revision,
    snapshotSeq: row.snapshotSeq,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    replacementRunId: row.replacementRunId,
  };
}

export function snapshotResponse(row: RunRow): RunSnapshotResponse {
  return { run: publicRun(row), revision: row.revision, snapshotSeq: row.snapshotSeq, view: row.snapshot };
}

export function publicSubmission(row: SubmissionRow): RunSubmission {
  return {
    id: row.id,
    runId: row.runId,
    grade: row.grade,
    logHash: row.logHash,
    checks: row.checks,
    hints: row.hints,
    createdAt: row.createdAt.toISOString(),
  };
}

export function publicEvents(rows: readonly RunEventRow[]): RunEvent[] {
  return rows.map(({ seq, eventType, payload }) => ({ seq, eventType, payload }));
}

export function ownRun(row: RunRow | undefined, userId: string): RunRow {
  if (!row) throw new ApiError(404, 'run_not_found', 'Run not found.');
  if (row.userId !== userId) throw new ApiError(403, 'run_forbidden', 'This run belongs to another user.');
  return row;
}

export function requireRevision(row: RunRow, baseRevision: number): void {
  if (row.revision !== baseRevision) {
    throw new ApiError(409, 'stale_revision', 'This run changed since your last update.', snapshotResponse(row));
  }
}

export function requireActiveRun(row: RunRow): void {
  if (row.status !== 'active') throw new ApiError(422, 'run_inactive', 'Only active runs can be changed.');
}

export function withEngine<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof RunEngineError) throw new ApiError(422, 'action_rejected', error.message);
    throw error;
  }
}
