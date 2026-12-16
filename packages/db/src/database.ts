import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema';

const SUPABASE_HOST_PATTERN = /(?:^|\.)supabase\.(?:co|com)$/i;
export function poolConfig(connectionString: string): PoolConfig {
  const url = new URL(connectionString);
  if (SUPABASE_HOST_PATTERN.test(url.hostname)) {
    if (url.port === '6543') throw new Error('Use the Supabase Session pooler or Direct connection on port 5432.');
    // Keep sslrootcert so pg can verify the database or pooler certificate using the supplied CA.
    url.searchParams.set('sslmode', 'verify-full');
  }
  return { connectionString: url.href, connectionTimeoutMillis: 15_000 };
}

export function openDatabase(connectionString: string) {
  const pool = new Pool(poolConfig(connectionString));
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
