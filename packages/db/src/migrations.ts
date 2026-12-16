import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import type { Db } from './database';
import journal from '../migrations/journal.json' with { type: 'json' };

export type MigrationDirection = 'up' | 'down';

export async function loadMigrations(directory = new URL('../migrations/', import.meta.url)) {
  if (journal.format !== 1 || new Set(journal.migrations).size !== journal.migrations.length ||
    journal.migrations.some((id, index) => !/^\d{4}_[a-z0-9_]+$/.test(id) || (index > 0 && id <= (journal.migrations[index - 1] ?? '')))) {
    throw new Error('Database migration journal is invalid.');
  }
  return Promise.all(journal.migrations.map(async (id) => {
    const [up, down] = await Promise.all([
      readFile(new URL(`${id}.up.sql`, directory), 'utf8'),
      readFile(new URL(`${id}.down.sql`, directory), 'utf8'),
    ]);
    // Repository checkout line endings must not affect the recorded migration identity.
    const checksum = createHash('sha256').update(up.replaceAll('\r\n', '\n')).update('\0').update(down.replaceAll('\r\n', '\n')).digest('hex');
    return { id, up, down, checksum };
  }));
}

export async function migrate(db: Db, direction: MigrationDirection = 'up'): Promise<readonly string[]> {
  const migrations = await loadMigrations();
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('microwave-lab/migrations'))`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS lab_migration_history (
      id varchar(120) PRIMARY KEY,
      checksum varchar(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await tx.execute<{ id: string; checksum: string }>(
      sql`SELECT id, checksum FROM lab_migration_history ORDER BY id`,
    );
    if (rows.some(({ id, checksum }, index) => migrations[index]?.id !== id || migrations[index]?.checksum !== checksum)) {
      throw new Error('Applied migrations differ from the tracked migration files.');
    }
    if (direction === 'down') {
      const latest = migrations[rows.length - 1];
      if (!latest) return [];
      await tx.execute(sql.raw(latest.down));
      await tx.execute(sql`DELETE FROM lab_migration_history WHERE id = ${latest.id}`);
      return [latest.id];
    }
    const pending = migrations.slice(rows.length);
    for (const migration of pending) {
      await tx.execute(sql.raw(migration.up));
      await tx.execute(sql`INSERT INTO lab_migration_history (id, checksum) VALUES (${migration.id}, ${migration.checksum})`);
    }
    return pending.map(({ id }) => id);
  });
}

export const rollback = (db: Db) => migrate(db, 'down');
