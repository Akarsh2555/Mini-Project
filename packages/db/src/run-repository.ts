import { and, asc, count, desc, eq, getTableColumns, gt, lte, sql } from 'drizzle-orm';
import type { ExperimentId, RunEvent, RunSnapshotResponse } from '@lab/contracts';
import type { Db, Transaction } from './database';
import { actionBatches, cohorts, memberships, runEvents, runs, submissions, type NewRun, type NewSubmission, type RunRow, type RunStatus } from './schema';

export interface Page { page: number; limit: number }
type RunFilters = Page & { experimentId?: ExperimentId; status?: RunStatus };
type EventWindow = { throughSeq?: number; afterSeq?: number };
type EventPage = EventWindow & { offset?: number; limit?: number };
type RunChanges = Partial<Pick<RunRow, 'revision' | 'snapshotSeq' | 'snapshot' | 'status' | 'archivedAt' | 'replacementRunId'>>;
type ActionBatch = { runId: string; key: string; requestHash: string; response: RunSnapshotResponse };

function eventWindow(runId: string, { throughSeq, afterSeq }: EventWindow) {
  return and(eq(runEvents.runId, runId),
    throughSeq === undefined ? undefined : lte(runEvents.seq, throughSeq),
    afterSeq === undefined ? undefined : gt(runEvents.seq, afterSeq));
}

export function runRepository(db: Db) {
  return {
    async get(runId: string) {
      const [run] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
      return run;
    },
    async create(values: NewRun, tx?: Transaction) {
      const [run] = await (tx ?? db).insert(runs).values(values).returning();
      if (!run) throw new Error('Could not create a lab run.');
      return run;
    },
    async lock(tx: Transaction, runId: string) {
      const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1).for('update');
      return run;
    },
    async list(userId: string, { experimentId, status, page, limit }: RunFilters) {
      const filtered = and(eq(runs.userId, userId),
        experimentId === undefined ? undefined : eq(runs.experimentId, experimentId),
        status === undefined ? undefined : eq(runs.status, status));
      return db.transaction(async (tx) => {
        const [n] = await tx.select({ total: count() }).from(runs).where(filtered);
        const items = await tx.select({ ...getTableColumns(runs), submissionId: submissions.id })
          .from(runs).leftJoin(submissions, eq(submissions.runId, runs.id))
          .where(filtered).orderBy(desc(runs.createdAt), desc(runs.id)).limit(limit).offset((page - 1) * limit);
        return { items, total: n?.total ?? 0 };
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    },
    async cohortMemberships(userId: string, { page, limit }: Page) {
      return db.transaction(async (tx) => {
        const filter = eq(memberships.userId, userId);
        const [result] = await tx.select({ total: count() }).from(memberships).where(filter);
        const items = await tx.select({ id: cohorts.id, name: cohorts.name })
          .from(memberships).innerJoin(cohorts, eq(memberships.cohortId, cohorts.id)).where(filter)
          .orderBy(asc(cohorts.name), asc(cohorts.id)).limit(limit).offset((page - 1) * limit);
        return { items, total: result?.total ?? 0 };
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    },
    async events(runId: string, options: EventPage = {}, tx?: Transaction) {
      return (tx ?? db).select().from(runEvents).where(eventWindow(runId, options)).orderBy(asc(runEvents.seq))
        .limit(options.limit ?? 2_147_483_647).offset(options.offset ?? 0);
    },
    async countEvents(runId: string, window: EventWindow = {}, tx?: Transaction) {
      const [result] = await (tx ?? db).select({ total: count() }).from(runEvents).where(eventWindow(runId, window));
      return result?.total ?? 0;
    },
    async batch(tx: Transaction, runId: string, key: string) {
      const [batch] = await tx.select().from(actionBatches)
        .where(and(eq(actionBatches.runId, runId), eq(actionBatches.key, key))).limit(1);
      return batch;
    },
    async saveBatch(tx: Transaction, batch: ActionBatch): Promise<void> {
      await tx.insert(actionBatches).values(batch);
    },
    async append(tx: Transaction, runId: string, events: readonly RunEvent[]): Promise<void> {
      if (events.length === 0) return;
      const [last] = await tx.select({ seq: runEvents.seq }).from(runEvents)
        .where(eq(runEvents.runId, runId)).orderBy(desc(runEvents.seq)).limit(1);
      const firstSeq = (last?.seq ?? -1) + 1;
      if (events.some(({ seq }, index) => seq !== firstSeq + index)) throw new Error('Run event sequence must be contiguous.');
      await tx.insert(runEvents).values(events.map(({ seq, eventType, payload }) => ({ runId, seq, eventType, payload })));
    },
    async update(tx: Transaction, runId: string, changes: RunChanges) {
      const [run] = await tx.update(runs).set({ ...changes, updatedAt: sql`now()` }).where(eq(runs.id, runId)).returning();
      if (!run) throw new Error('The lab run disappeared during the transaction.');
      return run;
    },
    async submission(runId: string, tx?: Transaction) {
      const [submission] = await (tx ?? db).select().from(submissions).where(eq(submissions.runId, runId)).limit(1);
      return submission;
    },
    async submissionById(id: string) {
      const [submission] = await db.select().from(submissions).where(eq(submissions.id, id)).limit(1);
      return submission;
    },
    async insertSubmission(tx: Transaction, values: NewSubmission) {
      const [submission] = await tx.insert(submissions).values(values).returning();
      if (!submission) throw new Error('Could not persist the submission.');
      return submission;
    },
    async enrolled(userId: string, cohortId: string, tx?: Transaction) {
      const query = (tx ?? db).select({ id: memberships.id }).from(memberships)
        .where(and(eq(memberships.userId, userId), eq(memberships.cohortId, cohortId))).limit(1);
      const [match] = tx ? await query.for('key share') : await query;
      return match !== undefined;
    },
  };
}
