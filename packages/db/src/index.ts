import { authRepository } from './auth-repository';
import type { Db } from './database';
import { instructorRepository } from './instructor-repository';
import { runRepository } from './run-repository';

export * from './schema';
export { openDatabase, type Database, type Db, type Transaction } from './database';
export { normalizedEmail, PermissionChangedError, type AuthRepository } from './auth-repository';
export { loadMigrations, migrate, rollback } from './migrations';

export function createRepositories(db: Db) {
  return {
    auth: authRepository(db),
    runs: runRepository(db),
    instructor: instructorRepository(db),
  };
}

export type Repositories = ReturnType<typeof createRepositories>;
