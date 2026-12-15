import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export function openDatabase(connectionString: string) {
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5_000 });
  const db = drizzle(pool, { schema });
  return {
    db,
    close: () => pool.end(),
    async ready(): Promise<void> {
      await db.execute(sql`SELECT 1`);
    },
  };
}

export type Db = ReturnType<typeof openDatabase>['db'];
export type Database = Db;
export type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];
