import { randomUUID } from 'node:crypto';
import { createRepositories, openDatabase } from '@lab/db';
import type { FullConfig } from '@playwright/test';
import { hashPassword } from '../../packages/server/src/v1/auth-password';

export default async function seedBrowserAccounts(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL;
  if (!baseURL) throw new Error('Set the browser test base URL.');
  const ready = await fetch(new URL('/readyz', baseURL));
  if (!ready.ok) throw new Error('Start the app and wait for PostgreSQL readiness before running the browser checks.');
  const url = process.env['LAB_TEST_DATABASE_URL'];
  if (!url) throw new Error('Set LAB_TEST_DATABASE_URL to the database used by the browser test app.');

  const suffix = randomUUID();
  const password = randomUUID();
  const connection = openDatabase(url);
  try {
    const repository = createRepositories(connection.db);
    const passwordHash = await hashPassword(password);
    const [student, instructor] = await Promise.all([
      repository.auth.createUser({ email: `student-${suffix}@example.test`, name: 'Browser Test Student', passwordHash, role: 'student' }),
      repository.auth.createUser({ email: `instructor-${suffix}@example.test`, name: 'Browser Test Instructor', passwordHash, role: 'instructor' }),
    ]);
    if (!student || !instructor) throw new Error('Could not create browser test accounts.');
    const cohort = await repository.instructor.createCohort(instructor.id, 'Microwave Engineering Test Cohort');
    if (!cohort) throw new Error('Could not create the browser test cohort.');
    await repository.instructor.enroll(student.id, cohort.id);
    process.env['LAB_E2E_STUDENT_EMAIL'] = student.email;
    process.env['LAB_E2E_TEACHER_EMAIL'] = instructor.email;
    process.env['LAB_E2E_PASSWORD'] = password;
    process.env['LAB_E2E_COHORT_ID'] = cohort.id;
  } finally {
    await connection.close();
  }
}
