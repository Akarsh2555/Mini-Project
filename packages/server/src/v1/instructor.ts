import { experimentIdSchema, gradeSchema, replayFrames, replayRun } from '@lab/contracts';
import { createRepositories, type Db } from '@lab/db';
import { z } from 'zod';
import { ApiError } from './errors';
import type { Api } from './routing';
import { pageShape, publicEvents, publicRun, snapshotSeqSchema, withEngine } from './run-transport';

const cohortParams = z.object({ cohortId: z.uuid() }).strict();

export function registerInstructorRoutes(api: Api, db: Db): void {
  const { instructor, runs } = createRepositories(db);

  async function ownCohort(cohortId: string, actorId: string) {
    const cohort = await instructor.cohort(cohortId);
    if (!cohort) throw new ApiError(404, 'cohort_not_found', 'Cohort not found.');
    if (cohort.ownerId !== actorId) throw new ApiError(403, 'cohort_forbidden', 'This cohort belongs to another instructor.');
    return cohort;
  }

  api.route({
    method: 'GET', path: '/instructor/cohorts', summary: 'List cohorts you own', auth: 'instructor',
    query: z.object(pageShape).strict(),
    handler: async ({ query, user }) => {
      const { items, total } = await instructor.listCohorts(user.id, query);
      return { items, page: query.page, limit: query.limit, total };
    },
  });

  api.route({
    method: 'POST', path: '/instructor/cohorts', summary: 'Create a cohort you own', auth: 'instructor', success: 201,
    body: z.object({ name: z.string().trim().min(1).max(120) }).strict(),
    handler: async ({ body, user }, reply) => {
      const cohort = await instructor.createCohort(user.id, body.name);
      if (!cohort) throw new ApiError(409, 'cohort_name_conflict', 'You already have a cohort with this name.');
      return reply.code(201).send(cohort);
    },
  });

  api.route({
    method: 'GET', path: '/instructor/cohorts/:cohortId/submissions', summary: 'Read cohort submissions and aggregate results',
    auth: 'instructor', params: cohortParams,
    query: z.object({
      ...pageShape, experimentId: experimentIdSchema.optional(), grade: gradeSchema.optional(),
    }).strict(),
    handler: async ({ params, query, user }) => {
      const cohort = await ownCohort(params.cohortId, user.id);
      const { page, limit, experimentId, grade } = query;
      const { items, total, counts, hints } = await instructor.cohortSubmissions(
        cohort.id, { page, limit, ...(experimentId ? { experimentId } : {}), ...(grade ? { grade } : {}) },
      );
      const passRate = total ? (counts.gold + counts.pass) / total : 0;
      return { items, page, limit, total, counts, passRate, hintFrequencies: hints };
    },
  });

  api.route({
    method: 'GET', path: '/instructor/runs/:runId/replay', summary: 'Replay a run in a cohort you own',
    auth: 'instructor', params: z.object({ runId: z.uuid() }).strict(),
    query: z.object({ ...pageShape, snapshotSeq: snapshotSeqSchema.optional() }).strict(),
    handler: async ({ params, query, user }) => {
      const row = await runs.get(params.runId);
      if (!row) throw new ApiError(404, 'run_not_found', 'Run not found.');
      if (!row.cohortId) throw new ApiError(403, 'run_forbidden', 'This run is outside your cohorts.');
      await ownCohort(row.cohortId, user.id);

      const { page, limit } = query;
      const snapshotSeq = query.snapshotSeq ?? row.snapshotSeq;
      if (snapshotSeq > row.snapshotSeq) throw new ApiError(400, 'invalid_snapshot_seq', 'The snapshot sequence is beyond the end of the run.');
      const offset = (page - 1) * limit;
      const throughSeq = Math.min(snapshotSeq, offset + limit - 1);
      const events = offset <= snapshotSeq ? publicEvents(await runs.events(row.id, { throughSeq })) : [];
      const seed = row.seed.toString();
      const items = events.length ? withEngine(() => replayFrames(row.configSnapshot, seed, events, { offset, limit }, row.userId)) : [];
      const initialView = page === 1 ? withEngine(() => replayRun(row.configSnapshot, seed, [], 0, row.userId)) : null;

      await instructor.audit({ actorId: user.id, action: 'run.replay', runId: row.id, details: { page, limit, snapshotSeq } });
      return { items, page, limit, total: snapshotSeq + 1, snapshotSeq, run: publicRun(row), initialView };
    },
  });
}
