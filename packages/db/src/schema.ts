import { sql } from 'drizzle-orm';
import {
  bigint, check, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { GradeResult, RunConfigSnapshot, RunEvent, RunSnapshotResponse, RunView } from '@lab/contracts';

export const roleEnum = pgEnum('lab_role', ['student', 'instructor', 'admin']);
export const gradeEnum = pgEnum('lab_grade', ['gold', 'pass', 'fail']);
export const experimentEnum = pgEnum('lab_experiment', ['cutoff-frequency', 'klystron-tuning', 'waveguide-measurement', 'swr-reflection', 'smith-impedance']);
export const runStatusEnum = pgEnum('lab_run_status', ['active', 'submitted', 'archived']);
export const profileEnum = pgEnum('lab_noise_profile', ['ideal', 'realistic']);

const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const users = pgTable('lab_users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 254 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  role: roleEnum('role').default('student').notNull(),
  createdAt: time('created_at').defaultNow().notNull(),
  updatedAt: time('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('lab_users_email_uq').on(table.email),
  check('lab_users_email_normalized', sql`${table.email} = lower(btrim(${table.email})) AND length(${table.email}) > 0`),
]);

export const authSessions = pgTable('lab_auth_sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenDigest: varchar('token_digest', { length: 128 }).notNull(),
  createdAt: time('created_at').defaultNow().notNull(),
  expiresAt: time('expires_at').notNull(),
  revokedAt: time('revoked_at'),
}, (table) => [
  uniqueIndex('lab_auth_sessions_token_uq').on(table.tokenDigest),
  index('lab_auth_sessions_user_idx').on(table.userId),
  index('lab_auth_sessions_expiration_idx').on(table.expiresAt),
]);

export const cohorts = pgTable('lab_cohorts', {
  id: uuid('id').defaultRandom().primaryKey(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  name: varchar('name', { length: 120 }).notNull(),
  createdAt: time('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('lab_cohorts_owner_name_uq').on(table.ownerId, table.name),
  check('lab_cohorts_name_not_blank', sql`length(btrim(${table.name})) > 0`),
]);

export const memberships = pgTable('lab_cohort_memberships', {
  id: uuid('id').defaultRandom().primaryKey(),
  cohortId: uuid('cohort_id').notNull().references(() => cohorts.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: time('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('lab_memberships_cohort_user_uq').on(table.cohortId, table.userId),
  index('lab_memberships_user_idx').on(table.userId),
]);

export const runs = pgTable('lab_runs', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id),
  cohortId: uuid('cohort_id').references(() => cohorts.id),
  experimentId: experimentEnum('experiment_id').notNull(),
  seed: bigint('seed', { mode: 'bigint' }).notNull(),
  profile: profileEnum('profile').notNull(),
  configSnapshot: jsonb('config_snapshot').$type<RunConfigSnapshot>().notNull(),
  snapshot: jsonb('snapshot').$type<RunView>().notNull(),
  snapshotSeq: integer('snapshot_seq').default(-1).notNull(),
  revision: integer('revision').default(0).notNull(),
  status: runStatusEnum('status').default('active').notNull(),
  createdAt: time('created_at').defaultNow().notNull(),
  updatedAt: time('updated_at').defaultNow().notNull(),
  archivedAt: time('archived_at'),
  replacementRunId: uuid('replacement_run_id').references((): AnyPgColumn => runs.id),
}, (table) => [
  index('lab_runs_user_created_idx').on(table.userId, table.createdAt, table.id),
  index('lab_runs_cohort_idx').on(table.cohortId),
  check('lab_runs_valid_position', sql`${table.snapshotSeq} >= -1 AND ${table.revision} >= 0`),
  check('lab_runs_config_identity', sql`(${table.configSnapshot}->>'experimentId' = ${table.experimentId}::text
    AND ${table.configSnapshot}->>'profile' = ${table.profile}::text
    AND length(${table.configSnapshot}->>'engineVersion') > 0) IS TRUE`),
  check('lab_runs_archive_consistency', sql`(${table.status} = 'archived') = (${table.archivedAt} IS NOT NULL) AND (${table.replacementRunId} IS NULL OR ${table.status} = 'archived')`),
]);

export const runEvents = pgTable('lab_run_events', {
  id: uuid('id').defaultRandom().primaryKey(),
  runId: uuid('run_id').notNull().references(() => runs.id, { onDelete: 'cascade' }),
  seq: integer('seq').notNull(),
  eventType: varchar('event_type', { length: 64 }).notNull(),
  payload: jsonb('payload').$type<RunEvent['payload']>().notNull(),
  createdAt: time('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('lab_run_events_run_seq_uq').on(table.runId, table.seq),
  check('lab_run_events_valid_seq', sql`${table.seq} >= 0`),
]);

export const actionBatches = pgTable('lab_action_batches', {
  id: uuid('id').defaultRandom().primaryKey(),
  runId: uuid('run_id').notNull().references(() => runs.id, { onDelete: 'cascade' }),
  key: varchar('idempotency_key', { length: 128 }).notNull(),
  requestHash: varchar('request_hash', { length: 64 }).notNull(),
  response: jsonb('response').$type<RunSnapshotResponse>().notNull(),
  createdAt: time('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('lab_action_batches_run_key_uq').on(table.runId, table.key),
  check('lab_action_batches_valid_hash', sql`${table.requestHash} ~ '^[a-f0-9]{64}$'`),
]);

export const submissions = pgTable('lab_submissions', {
  id: uuid('id').defaultRandom().primaryKey(),
  runId: uuid('run_id').notNull().references(() => runs.id),
  grade: gradeEnum('grade').notNull(),
  checks: jsonb('checks').$type<GradeResult['checks']>().notNull(),
  hints: jsonb('hints').$type<GradeResult['hints']>().notNull(),
  logHash: varchar('log_hash', { length: 64 }).notNull(),
  createdAt: time('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('lab_submissions_run_uq').on(table.runId),
  index('lab_submissions_created_idx').on(table.createdAt, table.id),
  check('lab_submissions_valid_hash', sql`${table.logHash} ~ '^[a-f0-9]{64}$'`),
  check('lab_submissions_valid_arrays', sql`jsonb_typeof(${table.checks}) = 'array' AND jsonb_typeof(${table.hints}) = 'array'`),
]);

export const auditLogs = pgTable('lab_audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  actorId: uuid('actor_id').notNull().references(() => users.id),
  action: varchar('action', { length: 64 }).notNull(),
  runId: uuid('run_id').references(() => runs.id),
  targetUserId: uuid('target_user_id').references(() => users.id),
  details: jsonb('details').$type<Record<string, unknown>>(),
  createdAt: time('created_at').defaultNow().notNull(),
}, (table) => [index('lab_audit_logs_actor_idx').on(table.actorId, table.createdAt)]);

export const legacyImports = pgTable('lab_legacy_imports', {
  id: uuid('id').defaultRandom().primaryKey(),
  fingerprint: varchar('fingerprint', { length: 64 }).notNull(),
  runId: uuid('run_id').notNull().references(() => runs.id),
  createdAt: time('created_at').defaultNow().notNull(),
}, (table) => [uniqueIndex('lab_legacy_imports_fingerprint_uq').on(table.fingerprint)]);

export type Role = typeof roleEnum.enumValues[number];
export type Grade = typeof gradeEnum.enumValues[number];
export type RunStatus = typeof runStatusEnum.enumValues[number];
export type UserRow = typeof users.$inferSelect;
export type AuthSessionRow = typeof authSessions.$inferSelect;
export type CohortRow = typeof cohorts.$inferSelect;
export type RunRow = typeof runs.$inferSelect;
export type NewRun = typeof runs.$inferInsert;
export type RunEventRow = typeof runEvents.$inferSelect;
export type SubmissionRow = typeof submissions.$inferSelect;
export type NewSubmission = typeof submissions.$inferInsert;
export type AuditEntry = typeof auditLogs.$inferInsert;
