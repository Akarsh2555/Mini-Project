import type { FastifyReply } from 'fastify';
import {
  actionBatchSchema, applyRunActions, buildRunReport, canonicalJson, computeLogHash, createRunConfig,
  experimentIdSchema, profileSchema, replayRun, seedSchema, sha256Hex, submitAnswersSchema, submitRun,
  type ExperimentId, type RunConfigSnapshot, type RunDetails, type RunEventPage, type RunListEntry,
} from '@lab/contracts';
import { createRepositories, type Db, type RunRow, type Transaction } from '@lab/db';
import { z } from 'zod';
import { ApiError } from './errors';
import type { Api } from './routing';
import {
  newSeed, ownRun, pageShape, publicEvents, publicRun, publicSubmission, requireActiveRun,
  requireRevision, revisionSchema, snapshotResponse, snapshotSeqSchema, withEngine,
} from './run-transport';

const runParams = z.object({ runId: z.uuid() }).strict();
const reportQuery = z.object({ format: z.enum(['json', 'csv']).default('json') }).strict();
const runCreate = z.object({
  experimentId: experimentIdSchema,
  seed: seedSchema.optional(),
  profile: profileSchema.optional(),
  cohortId: z.uuid().optional(),
}).strict();

export function registerRunRoutes(api: Api, db: Db): void {
  const { runs } = createRepositories(db);

  function createRun(
    tx: Transaction,
    userId: string,
    experimentId: ExperimentId,
    seed: string,
    profile?: RunConfigSnapshot['profile'],
    cohortId?: string,
  ) {
    const configSnapshot = withEngine(() => createRunConfig(experimentId, profile));
    return runs.create({
      userId, experimentId, seed: BigInt(seed), profile: configSnapshot.profile, ...(cohortId ? { cohortId } : {}),
      configSnapshot, snapshot: withEngine(() => replayRun(configSnapshot, seed, [], 0, userId)),
      revision: 0, snapshotSeq: -1, status: 'active',
    }, tx);
  }

  async function sendReport(row: RunRow, format: 'json' | 'csv', reply: FastifyReply) {
    const events = publicEvents(await runs.events(row.id, { throughSeq: row.snapshotSeq }));
    const report = await buildRunReport(row.configSnapshot, row.seed.toString(), events, row.userId, row.id);
    reply.header('Cache-Control', 'no-store');
    if (format === 'csv') {
      reply.header('Content-Disposition', `attachment; filename="${row.experimentId}-${row.id}.csv"`);
      return reply.type('text/csv; charset=utf-8').send(report.csv);
    }
    return reply.type('application/json; charset=utf-8').send(report.json);
  }

  api.route({
    method: 'GET', path: '/runs', summary: 'List your runs', auth: 'authenticated',
    query: z.object({ ...pageShape, experimentId: experimentIdSchema.optional(),
      status: z.enum(['active', 'submitted', 'archived']).optional() }).strict(),
    handler: async ({ query, user }) => {
      const { page, limit, status, experimentId } = query;
      const { items, total } = await runs.list(user.id, {
        page, limit, ...(status ? { status } : {}), ...(experimentId ? { experimentId } : {}),
      });
      return { items: items.map((row): RunListEntry => ({ ...publicRun(row), submissionId: row.submissionId })), page, limit, total };
    },
  });

  api.route({
    method: 'GET', path: '/cohorts', summary: 'List your cohort memberships', auth: 'authenticated',
    query: z.object(pageShape).strict(),
    handler: async ({ query, user }) => ({ ...await runs.cohortMemberships(user.id, query), ...query }),
  });

  api.route({
    method: 'POST', path: '/runs', summary: 'Create a run', auth: 'authenticated', success: 201,
    body: runCreate,
    handler: async ({ body, user }, reply) => {
      const row = await db.transaction(async (tx) => {
        if (body.cohortId && !await runs.enrolled(user.id, body.cohortId, tx)) {
          throw new ApiError(403, 'cohort_forbidden', 'You are not enrolled in this cohort.');
        }
        return createRun(tx, user.id, body.experimentId, body.seed ?? newSeed(), body.profile, body.cohortId);
      });
      return reply.code(201).send(snapshotResponse(row));
    },
  });

  api.route({
    method: 'GET', path: '/runs/:runId', summary: 'Read the cached run snapshot', auth: 'authenticated',
    params: runParams,
    handler: async ({ params, user }) => {
      const row = ownRun(await runs.get(params.runId), user.id);
      const submission = row.status === 'active' ? undefined : await runs.submission(row.id);
      return { ...snapshotResponse(row), configSnapshot: row.configSnapshot, submissionId: submission?.id ?? null } satisfies RunDetails;
    },
  });

  api.route({
    method: 'GET', path: '/runs/:runId/events', summary: 'Read the ordered event prefix for a run snapshot',
    auth: 'authenticated', params: runParams,
    query: z.object({ ...pageShape, snapshotSeq: snapshotSeqSchema.optional() }).strict(),
    handler: async ({ params, query, user }) => {
      const row = ownRun(await runs.get(params.runId), user.id);
      const { page, limit } = query;
      const snapshotSeq = query.snapshotSeq ?? row.snapshotSeq;
      if (snapshotSeq > row.snapshotSeq) throw new ApiError(400, 'invalid_snapshot_seq', 'The snapshot sequence is beyond the end of the run.');
      const items = publicEvents(await runs.events(row.id, { throughSeq: snapshotSeq, offset: (page - 1) * limit, limit }));
      return { items, page, limit, total: snapshotSeq + 1, snapshotSeq } satisfies RunEventPage;
    },
  });

  api.route({
    method: 'POST', path: '/runs/:runId/actions', summary: 'Commit a batch of lab actions',
    auth: 'authenticated', params: runParams,
    headers: z.object({ 'idempotency-key': z.string().trim().min(1).max(128) }),
    body: actionBatchSchema,
    handler: async ({ params, headers, body, user }, reply) => {
      const key = headers['idempotency-key'];
      const requestHash = await sha256Hex(canonicalJson(body));
      const response = await db.transaction(async (tx) => {
        const row = ownRun(await runs.lock(tx, params.runId), user.id);
        const prior = await runs.batch(tx, row.id, key);
        if (prior) {
          if (prior.requestHash !== requestHash) {
            throw new ApiError(409, 'idempotency_conflict', 'Use a fresh idempotency key for a different action batch.', snapshotResponse(row));
          }
          return prior.response;
        }

        requireRevision(row, body.baseRevision);
        requireActiveRun(row);
        const events = publicEvents(await runs.events(row.id, { throughSeq: row.snapshotSeq }, tx));
        const revision = row.revision + 1;
        const applied = withEngine(() => applyRunActions(
          row.configSnapshot, row.seed.toString(), events, body.actions, revision, row.userId,
        ));
        await runs.append(tx, row.id, applied.events);
        const saved = await runs.update(tx, row.id, {
          revision, snapshotSeq: applied.events.at(-1)?.seq ?? row.snapshotSeq, snapshot: applied.view,
        });
        const result = snapshotResponse(saved);
        await runs.saveBatch(tx, { runId: row.id, key, requestHash, response: result });
        return result;
      });
      // PostgreSQL JSONB chooses its own key order. Both first delivery and retries use the same bytes.
      return reply.type('application/json; charset=utf-8').send(canonicalJson(response));
    },
  });

  api.route({
    method: 'POST', path: '/runs/:runId/submit', summary: 'Submit your run for server grading',
    auth: 'authenticated', params: runParams,
    body: z.object({ baseRevision: revisionSchema, answers: submitAnswersSchema.optional() }).strict(),
    handler: ({ params, body, user }) => db.transaction(async (tx) => {
      const row = ownRun(await runs.lock(tx, params.runId), user.id);
      const existing = await runs.submission(row.id, tx);
      if (existing) return publicSubmission(existing);
      requireRevision(row, body.baseRevision);
      requireActiveRun(row);

      const events = publicEvents(await runs.events(row.id, { throughSeq: row.snapshotSeq }, tx));
      const revision = row.revision + 1;
      const submitted = withEngine(() => submitRun(
        row.configSnapshot, row.seed.toString(), events, body.answers, revision, row.userId,
      ));
      const logHash = await computeLogHash({
        experimentId: row.experimentId, seed: row.seed.toString(), profile: row.profile,
        engineVersion: row.configSnapshot.engineVersion, events: [...events, ...submitted.events],
      });
      await runs.append(tx, row.id, submitted.events);
      await runs.update(tx, row.id, {
        revision, snapshotSeq: submitted.events.at(-1)?.seq ?? row.snapshotSeq,
        snapshot: submitted.view, status: 'submitted',
      });
      const submission = await runs.insertSubmission(tx, {
        runId: row.id, grade: submitted.grade, logHash, checks: submitted.checks, hints: submitted.hints,
      });
      return publicSubmission(submission);
    }),
  });

  api.route({
    method: 'POST', path: '/runs/:runId/reset', summary: 'Archive the run and start a new one',
    auth: 'authenticated', params: runParams, success: 201,
    body: z.object({ seed: seedSchema.optional() }).strict().default({}),
    handler: async ({ params, body, user }, reply) => {
      const replacement = await db.transaction(async (tx) => {
        const row = ownRun(await runs.lock(tx, params.runId), user.id);
        if (row.replacementRunId) return ownRun(await runs.lock(tx, row.replacementRunId), user.id);
        if (row.status === 'archived') throw new ApiError(422, 'run_inactive', 'This run has already been archived.');
        if (row.cohortId && !await runs.enrolled(user.id, row.cohortId, tx)) {
          throw new ApiError(403, 'cohort_forbidden', 'You are no longer enrolled in this cohort.');
        }
        const next = await createRun(tx, user.id, row.experimentId, body.seed ?? newSeed(), row.profile, row.cohortId ?? undefined);
        await runs.update(tx, row.id, { status: 'archived', archivedAt: new Date(), replacementRunId: next.id });
        return next;
      });
      return reply.code(201).send(snapshotResponse(replacement));
    },
  });

  api.route({
    method: 'GET', path: '/runs/:runId/report', summary: 'Read or download the run report',
    auth: 'authenticated', params: runParams, query: reportQuery,
    responseFormats: ['application/json', 'text/csv'],
    handler: async ({ params, query, user }, reply) => sendReport(
      ownRun(await runs.get(params.runId), user.id), query.format, reply,
    ),
  });

  api.route({
    method: 'GET', path: '/submissions/:submissionId/report', summary: 'Read a report by submission ID',
    auth: 'authenticated', params: z.object({ submissionId: z.uuid() }).strict(), query: reportQuery,
    responseFormats: ['application/json', 'text/csv'],
    handler: async ({ params, query, user }, reply) => {
      const submission = await runs.submissionById(params.submissionId);
      if (!submission) throw new ApiError(404, 'submission_not_found', 'Submission not found.');
      return sendReport(ownRun(await runs.get(submission.runId), user.id), query.format, reply);
    },
  });
}
