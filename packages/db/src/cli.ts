import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createRepositories, openDatabase, type Db, type Role } from './index';
import { importLegacyRuns, planLegacyDirectory } from './legacy-import';
import { migrate } from './migrations';

const commands = ['migrate', 'rollback', 'seed', 'import-bench-data'] as const;
const options = {
  email: { type: 'string' },
  name: { type: 'string' },
  role: { type: 'string' },
  directory: { type: 'string' },
  'owner-map': { type: 'string' },
  'dry-run': { type: 'boolean' },
  instructor: { type: 'string' },
  student: { type: 'string' },
  cohort: { type: 'string' },
} as const;

function roleValue(raw?: string): Role {
  if (raw === undefined || raw === 'student') return 'student';
  if (raw === 'instructor' || raw === 'admin') return raw;
  throw new Error('Choose a student, instructor or admin role.');
}

function validatedEmail(raw: string | undefined): string {
  if (!raw || raw.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) throw new Error('Enter a valid account email.');
  return raw;
}

async function seed(db: Db, args: {
  email?: string;
  name?: string;
  role?: string;
  instructor?: string;
  student?: string;
  cohort?: string;
}): Promise<void> {
  const repo = createRepositories(db);
  if (args.instructor || args.student || args.cohort) {
    if (args.email || args.name || args.role) throw new Error('Run account creation and enrollment separately.');
    const cohortName = args.cohort?.trim();
    if (!cohortName || cohortName.length > 120) throw new Error('Enter a cohort name of up to 120 characters.');
    const [instructor, student] = await Promise.all([
      repo.auth.userByEmail(validatedEmail(args.instructor)),
      repo.auth.userByEmail(validatedEmail(args.student)),
    ]);
    if (instructor?.role !== 'instructor' || student?.role !== 'student') throw new Error('Enrollment requires existing instructor and student accounts.');
    const cohort = await repo.instructor.createCohort(instructor.id, cohortName) ??
      await repo.instructor.cohortByOwnerAndName(instructor.id, cohortName);
    if (!cohort) throw new Error('Could not load the requested cohort.');
    await repo.instructor.enroll(student.id, cohort.id);
    console.log('Cohort enrollment is ready.');
    return;
  }
  const email = validatedEmail(args.email);
  const role = roleValue(args.role);
  const name = args.name?.trim();
  if (name && name.length > 120) throw new Error('Enter a name of up to 120 characters.');
  const passwordHash = process.env['LAB_SEED_PASSWORD_HASH'];
  if (!passwordHash || !/^scrypt\$[1-9]\d*\$[1-9]\d*\$[1-9]\d*\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/.test(passwordHash)) {
    throw new Error('Provide a compatible scrypt hash in LAB_SEED_PASSWORD_HASH.');
  }
  const created = await repo.auth.createUser({ email, ...(name ? { name } : {}), role, passwordHash });
  if (!created) {
    const existing = await repo.auth.userByEmail(email);
    if (existing?.role !== role) throw new Error('The account already has a different role. Use the audited admin API to change it.');
  }
  console.log(created ? 'Seed account created.' : 'Seed account already exists.');
}

async function runCli(): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile?.();
  const [command, ...args] = process.argv.slice(2);
  if (!commands.some((entry) => entry === command)) throw new Error(`Choose a database command: ${commands.join(', ')}.`);
  const { values } = parseArgs({ args, options, strict: true });
  let plans: Awaited<ReturnType<typeof planLegacyDirectory>> = [];
  if (command === 'import-bench-data') {
    const ownerMap = values['owner-map'];
    if (!ownerMap) throw new Error('Pass --owner-map with a JSON file containing destination user IDs.');
    const mapping: unknown = JSON.parse(await readFile(ownerMap, 'utf8'));
    plans = await planLegacyDirectory(values.directory ?? '.bench-data', mapping);
    if (values['dry-run']) {
      const result = await importLegacyRuns(undefined, plans);
      console.log(`Replayed ${result.planned} legacy file(s). Destination owners are checked during import.`);
      return;
    }
  }
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('Set DATABASE_URL before running database commands.');
  const connection = openDatabase(url);
  try {
    if (command === 'migrate' || command === 'rollback') {
      const applied = await migrate(connection.db, command === 'migrate' ? 'up' : 'down');
      console.log(applied.length ? `Migration ${command} completed for ${applied.join(', ')}.` : 'Migration state is current.');
    } else if (command === 'seed') {
      await seed(connection.db, values);
    } else {
      const result = await importLegacyRuns(connection.db, plans);
      console.log(`Imported ${result.imported} legacy run(s); ${result.existing} already existed.`);
    }
  } finally {
    await connection.close();
  }
}

void runCli().catch((error: unknown) => {
  // Drizzle query errors contain bound parameters, including the seed account's password hash.
  console.error(error instanceof Error && !('query' in error) ? error.message : 'Database command failed. Check connectivity and migration state.');
  process.exitCode = 1;
});
