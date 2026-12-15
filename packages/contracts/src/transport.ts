import type { EngineVersion, RunConfigSnapshot } from './experiment';
import type { GradeResult, RunEvent, RunView } from './run';
import type { ExperimentId } from './schemas';

export interface ApiErrorEnvelope {
  error: { code: string; message: string; details?: unknown };
}

export interface PageResponse<T> {
  items: readonly T[];
  page: number;
  limit: number;
  total: number;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: 'student' | 'instructor' | 'admin';
}

export interface RunMetadata {
  id: string;
  experimentId: ExperimentId;
  userId: string;
  cohortId: string | null;
  seed: string;
  profile: RunConfigSnapshot['profile'];
  engineVersion: EngineVersion;
  status: 'active' | 'submitted' | 'archived';
  revision: number;
  snapshotSeq: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  replacementRunId: string | null;
}

export interface RunListEntry extends RunMetadata {
  submissionId: string | null;
}

export interface EnrolledCohort {
  id: string;
  name: string;
}

export interface RunSnapshotResponse {
  run: RunMetadata;
  revision: number;
  snapshotSeq: number;
  view: RunView;
}

export interface RunDetails extends RunSnapshotResponse {
  configSnapshot: RunConfigSnapshot;
  submissionId: string | null;
}

export interface RunEventPage extends PageResponse<RunEvent> {
  snapshotSeq: number;
}

export interface RunSubmission extends GradeResult {
  id: string;
  runId: string;
  logHash: string;
  createdAt: string;
}
