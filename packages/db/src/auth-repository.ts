import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from './database';
import { auditLogs, authSessions, users, type Role } from './schema';

export class PermissionChangedError extends Error {
  constructor() {
    super('An administrator role is required.');
    this.name = 'PermissionChangedError';
  }
}

export const normalizedEmail = (email: string): string => email.trim().toLowerCase();

export function authRepository(db: Db) {
  return {
    async createUser(input: { email: string; name?: string; passwordHash: string; role?: Role }) {
      const email = normalizedEmail(input.email);
      const name = input.name?.trim() || email.split('@')[0]?.slice(0, 120) || 'Student';
      const [user] = await db.insert(users).values({ ...input, email, name })
        .onConflictDoNothing({ target: users.email }).returning();
      return user;
    },
    async userByEmail(email: string) {
      const [user] = await db.select().from(users).where(eq(users.email, normalizedEmail(email))).limit(1);
      return user;
    },
    async userById(id: string) {
      const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      return user;
    },
    async createSession(input: { userId: string; tokenDigest: string; expiresAt: Date }) {
      const [session] = await db.insert(authSessions).values(input).returning();
      if (!session) throw new Error('Could not persist the sign-in session.');
      return session;
    },
    async resolveSession(tokenDigest: string, now: Date, extendTo?: Date) {
      const active = and(eq(authSessions.tokenDigest, tokenDigest), gt(authSessions.expiresAt, now), isNull(authSessions.revokedAt));
      return db.transaction(async (tx) => {
        const [session] = extendTo
          ? await tx.update(authSessions).set({ expiresAt: sql`greatest(${authSessions.expiresAt}, ${extendTo.toISOString()}::timestamptz)` }).where(active).returning()
          : await tx.select().from(authSessions).where(active).limit(1);
        if (!session) return undefined;
        const [user] = await tx.select().from(users).where(eq(users.id, session.userId)).limit(1);
        return user ? { session, user } : undefined;
      });
    },
    async revokeSession(tokenDigest: string, now: Date): Promise<void> {
      await db.update(authSessions).set({ revokedAt: now })
        .where(and(eq(authSessions.tokenDigest, tokenDigest), isNull(authSessions.revokedAt)));
    },
    async changeRole(actorId: string, userId: string, role: Role) {
      return db.transaction(async (tx) => {
        // Lock both users in a consistent order so concurrent role changes cannot bypass the admin check.
        const rows = await tx.select().from(users).where(inArray(users.id, [actorId, userId])).orderBy(asc(users.id)).for('update');
        if (rows.find((row) => row.id === actorId)?.role !== 'admin') throw new PermissionChangedError();
        const target = rows.find((row) => row.id === userId);
        if (!target) return undefined;
        const [updated] = await tx.update(users).set({ role, updatedAt: sql`now()` }).where(eq(users.id, userId)).returning();
        await tx.insert(auditLogs).values({ actorId, targetUserId: userId, action: 'user.role.changed', details: { previous: target.role, role } });
        return updated;
      });
    },
  };
}

export type AuthRepository = ReturnType<typeof authRepository>;
