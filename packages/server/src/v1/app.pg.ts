import { canonicalJson, computeLogHash, createRunConfig, replayRun, type RunAction, type RunEvent } from '@lab/contracts';
import { createRepositories, migrate, openDatabase } from '@lab/db';
import { sql } from 'drizzle-orm';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { createApiApp } from './app';
import { hashPassword } from './auth-password';

const endpoint = '/api/v1';
const password = 'fixture-strong-password-42';
const schema = `lab_test_${randomUUID().replaceAll('-', '')}`;
let database: ReturnType<typeof openDatabase> | undefined;
let scoped: ReturnType<typeof openDatabase> | undefined;
let app: ReturnType<typeof createApiApp>;

function db() {
  if (!scoped) throw new Error('PostgreSQL test schema is unavailable.');
  return scoped.db;
}

beforeAll(async () => {
  const rawUrl = process.env['LAB_TEST_DATABASE_URL'];
  if (!rawUrl) throw new Error('Set LAB_TEST_DATABASE_URL to a PostgreSQL database that allows creation of an isolated test schema.');
  const url = new URL(rawUrl);
  database = openDatabase(url.href);
  await database.db.execute(sql.raw(`CREATE SCHEMA "${schema}"`));
  url.searchParams.set('options', `-c search_path=${schema}`);
  scoped = openDatabase(url.href);
  const result = await scoped.db.execute<{ name: string }>(sql`SELECT current_schema() AS name`);
  if (result.rows[0]?.name !== schema) throw new Error('PostgreSQL integration test schema isolation failed.');
  await migrate(scoped.db, 'up');
  app = createApiApp({ db: scoped.db, ready: scoped.ready, logging: false, sessionSecret: 'local-postgres-contract-test-secret' });
});

afterAll(async () => {
  if (app) await app.close();
  await scoped?.close();
  if (database) {
    try { await database.db.execute(sql.raw(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)); } finally { await database.close(); }
  }
});

function call(method: NonNullable<InjectOptions['method']>, path: string, options: { cookie?: string; payload?: InjectOptions['payload']; key?: string } = {}) {
  return app.inject({
    method, url: endpoint + path,
    headers: {
      ...(method !== 'GET' ? { 'x-lab-csrf': '1' } : {}),
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.key ? { 'idempotency-key': options.key } : {}),
    },
    ...(options.payload === undefined ? {} : { payload: options.payload }),
  });
}

function cookieOf(response: LightMyRequestResponse): string {
  const header = response.headers['set-cookie'];
  const cookie = (Array.isArray(header) ? header[0] : header)?.split(';')[0];
  if (typeof cookie !== 'string') throw new Error('Expected a session cookie.');
  return cookie;
}

async function register(email: string) {
  const response = await call('POST', '/auth/register', { payload: { email, password } });
  expect(response.statusCode, response.body).toBe(201);
  return { cookie: cookieOf(response), id: response.json<{ user: { id: string } }>().user.id };
}

async function login(email: string, role: 'admin' | 'instructor') {
  const existing = await createRepositories(db()).auth.createUser({ email, passwordHash: await hashPassword(password), role });
  if (!existing) throw new Error('Unable to create integration fixture.');
  const response = await call('POST', '/auth/login', { payload: { email, password } });
  expect(response.statusCode, response.body).toBe(200);
  return { cookie: cookieOf(response), id: existing.id };
}

it('applies, reverses and reapplies the committed migrations in an isolated PostgreSQL schema', async () => {
  const table = async () => (await db().execute<{ present: boolean }>(sql`SELECT to_regclass('lab_run_events') IS NOT NULL AS present`)).rows[0]?.present;
  const experimentLabels = async () => (await db().execute<{ label: string }>(sql`SELECT unnest(enum_range(NULL::lab_experiment))::text AS label`)).rows.map(({ label }) => label);
  expect(await table()).toBe(true);
  expect(await experimentLabels()).toContain('smith-impedance');
  await migrate(db(), 'up');
  expect(await migrate(db(), 'down')).toEqual(['0002_smith_impedance']);
  expect(await experimentLabels()).not.toContain('smith-impedance');
  expect(await table()).toBe(true);
  await migrate(db(), 'down');
  expect(await table()).toBe(false);
  await migrate(db(), 'down');
  await migrate(db(), 'up');
  expect(await table()).toBe(true);
  expect(await experimentLabels()).toContain('smith-impedance');
  expect((await app.inject({ url: '/readyz' })).statusCode).toBe(200);
});

it('authorizes cohort access and replays, commits atomic batches, and returns immutable reports', async () => {
  const student = await register('student@example.test');
  const outsider = await register('outsider@example.test');
  const instructor = await login('instructor@example.test', 'instructor');
  const otherInstructor = await login('other-instructor@example.test', 'instructor');
  const admin = await login('admin@example.test', 'admin');
  expect((await call('GET', '/auth/me', { cookie: student.cookie })).json())
    .toMatchObject({ user: { id: student.id, role: 'student' } });
  expect((await call('GET', '/instructor/cohorts', { cookie: student.cookie })).statusCode).toBe(403);
  expect((await call('PATCH', `/admin/users/${outsider.id}/role`, { cookie: student.cookie, payload: { role: 'instructor' } })).statusCode).toBe(403);
  const promoted = await call('PATCH', `/admin/users/${outsider.id}/role`, { cookie: admin.cookie, payload: { role: 'instructor' } });
  expect(promoted.statusCode, promoted.body).toBe(200);
  expect((await call('GET', '/auth/me', { cookie: outsider.cookie })).json())
    .toMatchObject({ user: { role: 'instructor' } });

  const cohort = await call('POST', '/instructor/cohorts', { cookie: instructor.cookie, payload: { name: 'Microwave Engineering' } });
  expect(cohort.statusCode, cohort.body).toBe(201);
  const { id: cohortId } = cohort.json<{ id: string }>();
  const createdAttempt = { experimentId: 'waveguide-measurement', seed: '42', cohortId };
  expect((await call('POST', '/runs', { cookie: student.cookie, payload: createdAttempt })).statusCode).toBe(403);
  await createRepositories(db()).instructor.enroll(student.id, cohortId);
  expect((await call('GET', '/cohorts', { cookie: student.cookie })).json())
    .toMatchObject({ total: 1, items: [{ id: cohortId, name: 'Microwave Engineering' }] });
  expect((await call('GET', '/cohorts', { cookie: outsider.cookie })).json()).toMatchObject({ total: 0, items: [] });

  const created = await call('POST', '/runs', { cookie: student.cookie, payload: createdAttempt });
  expect(created.statusCode, created.body).toBe(201);
  const { run: { id }, revision, snapshotSeq } = created.json<{ run: { id: string }; revision: number; snapshotSeq: number }>();
  expect(revision).toBe(0);
  expect(snapshotSeq).toBe(-1);
  const path = `/runs/${id}`;
  expect((await call('GET', path, { cookie: outsider.cookie })).statusCode).toBe(403);
  expect((await call('GET', path + '/events', { cookie: outsider.cookie })).statusCode).toBe(403);
  expect((await call('GET', path + '/report', { cookie: outsider.cookie })).statusCode).toBe(403);

  const control = (id: string, value: number): RunAction => ({ type: 'control', id, value });
  const record = (key: string): RunAction => ({ type: 'record', key });
  const batch = (baseRevision: number, key: string, actions: readonly RunAction[]) =>
    call('POST', path + '/actions', { cookie: student.cookie, key, payload: { baseRevision, actions } });
  const sourceActions = [control('bench:assemble', 1), control('supplyOn', 1), control('beamV', 300),
    control('repellerV', -205), control('amOn', 1), record('source')];
  const winner = await batch(0, 'initial', sourceActions);
  expect(winner.statusCode, winner.body).toBe(200);
  expect(winner.json()).toMatchObject({ revision: 1, snapshotSeq: 5 });

  const conflict = await batch(0, 'stale', [control('carriage_mm', 99)]);
  expect(conflict.statusCode).toBe(409);
  expect(conflict.json()).toMatchObject({ error: { code: 'stale_revision', details: { revision: 1, view: expect.any(Object) } } });
  const invalid = await batch(1, 'rollback', [control('carriage_mm', 102.48), record('second-minimum')]);
  expect(invalid.statusCode).toBe(422);
  expect((await call('GET', path + '/events', { cookie: student.cookie })).json()).toMatchObject({ total: 6, snapshotSeq: 5 });
  const unchanged = (await call('GET', path, { cookie: student.cookie })).json<{ view: unknown; revision: number }>();
  expect(unchanged).toMatchObject({ revision: 1, view: winner.json<{ view: unknown }>().view });
  expect(await createRepositories(db()).runs.events(id)).toHaveLength(6);
  const { runs } = createRepositories(db());
  expect(await db().transaction((tx) => runs.batch(tx, id, 'rollback'))).toBeUndefined();

  const next = await batch(1, 'measure', [
    control('carriage_mm', 102.48), control('wavemeterDrum_mm', 11.64), record('frequency'),
    control('wavemeterDrum_mm', 0), control('carriage_mm', 113.32), record('first-minimum'),
    control('carriage_mm', 91.65), record('second-minimum'),
  ]);
  expect(next.statusCode, next.body).toBe(200);
  const retry = await batch(0, 'initial', sourceActions);
  expect(retry.body).toBe(winner.body);
  expect((await batch(0, 'initial', [control('beamV', 1)])).statusCode).toBe(409);

  const payload = { baseRevision: 2, answers: { lambdaG_m: 0.04334, lambda0_m: 0.03145375, frequencyCalculated_Hz: 9531215460 } };
  const submit = await call('POST', path + '/submit', { cookie: student.cookie, payload });
  expect(submit.statusCode, submit.body).toBe(200);
  const result = submit.json<{ id: string; grade: string; logHash: string }>();
  expect(result).toMatchObject({ grade: 'pass', logHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect((await call('POST', path + '/submit', { cookie: student.cookie, payload })).body).toBe(submit.body);
  const cached = (await call('GET', path, { cookie: student.cookie })).json<{ view: unknown; revision: number; snapshotSeq: number }>();
  const feed = (await call('GET', `${path}/events?snapshotSeq=${cached.snapshotSeq}`, { cookie: student.cookie })).json<{ items: RunEvent[] }>();
  expect(feed.items.map(({ seq }) => seq)).toEqual(feed.items.map((_, index) => index));
  const config = createRunConfig('waveguide-measurement');
  expect(canonicalJson(replayRun(config, '42', feed.items, cached.revision, student.id))).toBe(canonicalJson(cached.view));
  expect(await computeLogHash({ experimentId: config.experimentId, seed: '42', profile: config.profile, engineVersion: config.engineVersion,
    events: feed.items })).toBe(result.logHash);

  for (const format of ['json', 'csv']) {
    const report = await call('GET', `${path}/report?format=${format}`, { cookie: student.cookie });
    expect(report.statusCode, report.body).toBe(200);
    const alias = await call('GET', `/submissions/${result.id}/report?format=${format}`, { cookie: student.cookie });
    expect(alias.body).toBe(report.body);
    expect((await call('GET', `/submissions/${result.id}/report?format=${format}`, { cookie: outsider.cookie })).statusCode).toBe(403);
  }

  const replay = `/instructor/runs/${id}/replay`;
  expect((await call('GET', replay, { cookie: outsider.cookie })).statusCode).toBe(403);
  expect((await call('GET', replay, { cookie: otherInstructor.cookie })).statusCode).toBe(403);
  const replayResponse = await call('GET', replay, { cookie: instructor.cookie });
  expect(replayResponse.statusCode, replayResponse.body).toBe(200);
  expect(replayResponse.json()).toMatchObject({ snapshotSeq: cached.snapshotSeq, total: feed.items.length,
    items: expect.arrayContaining([{ seq: 0, eventType: 'control', event: feed.items[0], view: expect.any(Object) }]) });
  const summary = await call('GET', `/instructor/cohorts/${cohortId}/submissions`, { cookie: instructor.cookie });
  expect(summary.json()).toMatchObject({ total: 1, passRate: 1, items: [{ userId: student.id, studentName: 'student' }] });
  const audits = await db().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM lab_audit_logs WHERE run_id = ${id} AND action = 'run.replay'`);
  expect(audits.rows[0]?.n).toBe(1);

  const reset = await call('POST', path + '/reset', { cookie: student.cookie, payload: { seed: '-9223372036854775808' } });
  expect(reset.statusCode, reset.body).toBe(201);
  expect(reset.json()).toMatchObject({ run: { seed: '-9223372036854775808', status: 'active' }, snapshotSeq: -1 });
  expect((await call('GET', path, { cookie: student.cookie })).json()).toMatchObject({ run: { status: 'archived' } });
  expect((await call('GET', '/runs?status=archived', { cookie: student.cookie })).json())
    .toMatchObject({ total: 1, items: [{ id, submissionId: result.id }] });
  expect((await call('POST', '/auth/logout', { cookie: student.cookie })).statusCode).toBe(204);
  expect((await call('GET', '/auth/me', { cookie: student.cookie })).statusCode).toBe(401);
});

it('serializes competing writers at the same revision and gives a stored retry its original response', async () => {
  const { cookie } = await register('concurrent-student@example.test');
  const created = await call('POST', '/runs', { cookie, payload: { experimentId: 'cutoff-frequency' } });
  expect(created.statusCode, created.body).toBe(201);
  const { run: { id, seed } } = created.json<{ run: { id: string; seed: string } }>();
  expect(typeof seed).toBe('string');
  const path = `/runs/${id}/actions`;
  const payload = (value: number) => ({ baseRevision: 0, actions: [{ type: 'control', id: 'beamV', value }] });
  const [first, second] = await Promise.all([
    call('POST', path, { cookie, key: 'concurrent-1', payload: payload(250) }),
    call('POST', path, { cookie, key: 'concurrent-2', payload: payload(300) }),
  ]);
  expect([first.statusCode, second.statusCode].sort()).toEqual([200, 409]);
  const firstWon = first.statusCode === 200;
  const retry = await call('POST', path, { cookie, key: `concurrent-${firstWon ? 1 : 2}`, payload: payload(firstWon ? 250 : 300) });
  expect(retry.body).toBe(firstWon ? first.body : second.body);
  expect((await call('GET', `/runs/${id}/events`, { cookie })).json()).toMatchObject({ total: 1, snapshotSeq: 0 });
});
