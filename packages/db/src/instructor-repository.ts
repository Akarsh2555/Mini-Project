import { and, count, desc, eq, sql } from 'drizzle-orm';
import type { ExperimentId } from '@lab/contracts';
import type { Db, Transaction } from './database';
import type { Page } from './run-repository';
import { auditLogs, cohorts, memberships, runs, submissions, users, type AuditEntry, type Grade } from './schema';

type SubmissionFilters = Page & { experimentId?: ExperimentId; grade?: Grade };

export function instructorRepository(db: Db) {
  return {
    async cohort(id: string) {
      const [cohort] = await db.select().from(cohorts).where(eq(cohorts.id, id)).limit(1);
      return cohort;
    },
    async cohortByOwnerAndName(ownerId: string, name: string) {
      const [cohort] = await db.select().from(cohorts)
        .where(and(eq(cohorts.ownerId, ownerId), eq(cohorts.name, name.trim()))).limit(1);
      return cohort;
    },
    async listCohorts(ownerId: string, { page, limit }: Page) {
      return db.transaction(async (tx) => {
        const filtered = eq(cohorts.ownerId, ownerId);
        const [n] = await tx.select({ total: count() }).from(cohorts).where(filtered);
        const items = await tx.select().from(cohorts).where(filtered).orderBy(desc(cohorts.createdAt), desc(cohorts.id)).limit(limit).offset((page - 1) * limit);
        return { items, total: n?.total ?? 0 };
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    },
    async createCohort(ownerId: string, name: string) {
      const [cohort] = await db.insert(cohorts).values({ ownerId, name: name.trim() })
        .onConflictDoNothing({ target: [cohorts.ownerId, cohorts.name] }).returning();
      return cohort;
    },
    async enroll(userId: string, cohortId: string): Promise<void> {
      await db.insert(memberships).values({ userId, cohortId })
        .onConflictDoNothing({ target: [memberships.cohortId, memberships.userId] });
    },
    async cohortSubmissions(cohortId: string, { experimentId, grade, page, limit }: SubmissionFilters) {
      const filtered = and(eq(runs.cohortId, cohortId),
        experimentId === undefined ? undefined : eq(runs.experimentId, experimentId),
        grade === undefined ? undefined : eq(submissions.grade, grade));
      return db.transaction(async (tx) => {
        const group = await tx.select({ grade: submissions.grade, total: count() }).from(submissions)
          .innerJoin(runs, eq(submissions.runId, runs.id)).where(filtered).groupBy(submissions.grade);
        const counts: Record<Grade, number> = { gold: 0, pass: 0, fail: 0 };
        let total = 0;
        for (const entry of group) {
          counts[entry.grade] = entry.total;
          total += entry.total;
        }
        const items = await tx.select({
          id: submissions.id,
          runId: runs.id,
          userId: runs.userId,
          studentName: users.name,
          experimentId: runs.experimentId,
          grade: submissions.grade,
          logHash: submissions.logHash,
          createdAt: submissions.createdAt,
        }).from(submissions).innerJoin(runs, eq(submissions.runId, runs.id))
          .innerJoin(users, eq(runs.userId, users.id)).where(filtered)
          .orderBy(desc(submissions.createdAt), desc(submissions.id)).limit(limit).offset((page - 1) * limit);
        const hints = await tx.execute<{ code: string; count: number }>(sql`
          SELECT entry.hint->>'code' AS code, count(*)::int AS count
          FROM ${submissions}
          INNER JOIN ${runs} ON ${submissions.runId} = ${runs.id}
          CROSS JOIN LATERAL jsonb_array_elements(${submissions.hints}) AS entry(hint)
          WHERE ${filtered} AND nullif(entry.hint->>'code', '') IS NOT NULL
          GROUP BY 1
          ORDER BY 2 DESC, 1
        `);
        return { items, total, counts, hints: hints.rows };
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    },
    async audit(entry: AuditEntry, tx?: Transaction): Promise<void> {
      await (tx ?? db).insert(auditLogs).values(entry);
    },
  };
}
