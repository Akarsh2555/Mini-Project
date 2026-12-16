import type { Db } from '@lab/db';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApiApp } from './app';

const id = '7d516a2b-39c5-47df-939c-7bda77178076';
const csrf = { 'x-lab-csrf': '1' };
const testApp = (options: Partial<Parameters<typeof createApiApp>[0]> = {}) => createApiApp({
  db: {} as Db,
  ready: async () => true,
  sessionSecret: 'test-secret-that-is-used-only-by-injected-http',
  logging: false,
  ...options,
});

it('publishes every experiment, its content, and a route-complete OpenAPI document', async () => {
  const app = testApp();
  try {
    const catalogue = await app.inject({ url: '/api/v1/experiments?page=1&limit=2' });
    expect(catalogue.statusCode).toBe(200);
    expect(catalogue.json()).toMatchObject({ page: 1, limit: 2, total: 5, items: [{ controls: expect.any(Array) }, { controls: expect.any(Array) }] });
    expect((await app.inject({ url: '/api/v1/experiments?limit=101' })).statusCode).toBe(400);

    const cutoff = await app.inject({ url: '/api/v1/experiments/cutoff-frequency' });
    expect(cutoff.json()).toMatchObject({ content: { aim: expect.any(String), theory: expect.any(String),
      procedure: expect.any(String), quizzes: expect.anything() } });
    for (const experiment of ['klystron-tuning', 'waveguide-measurement', 'swr-reflection', 'smith-impedance']) {
      const detail = await app.inject({ url: `/api/v1/experiments/${experiment}` });
      expect(detail.statusCode).toBe(200);
      expect(detail.json()).toMatchObject({ config: expect.any(Object), theory: expect.any(String), procedure: expect.any(Array) });
    }
    expect((await app.inject({ url: '/api/v1/experiments/unknown-lab' })).statusCode).toBe(404);

    const openApi = (await app.inject({ url: '/api/v1/openapi.json' })).json();
    expect(openApi).toMatchObject({ openapi: '3.1.0', paths: {
      '/healthz': { get: expect.any(Object) }, '/readyz': { get: expect.any(Object) },
      '/api/v1/auth/register': { post: { responses: { 201: expect.any(Object) } } },
      '/api/v1/runs/{runId}/actions': { post: { security: [{ session: [] }], requestBody: { required: true },
        parameters: expect.arrayContaining([expect.objectContaining({ name: 'idempotency-key' })]) } },
      '/api/v1/runs/{runId}/events': { get: expect.any(Object) },
      '/api/v1/submissions/{submissionId}/report': { get: { responses: { 200: { content: { 'text/csv': expect.any(Object) } } } } },
      '/api/v1/cohorts': { get: { security: [{ session: [] }] } },
      '/api/v1/instructor/cohorts/{cohortId}/submissions': { get: expect.any(Object) },
      '/api/v1/instructor/runs/{runId}/replay': { get: expect.any(Object) },
      '/api/v1/admin/users/{userId}/role': { patch: expect.any(Object) },
    } });
  } finally {
    await app.close();
  }
});

it('uses one error envelope for authentication, invalid input, CSRF, missing API paths and oversized requests', async () => {
  const app = testApp({ ready: async () => false });
  try {
    const routes = [
      ['GET', '/auth/me'], ['POST', '/auth/logout'], ['GET', '/runs'], ['POST', '/runs'],
      ['GET', `/runs/${id}`], ['GET', `/runs/${id}/events`], ['POST', `/runs/${id}/actions`],
      ['POST', `/runs/${id}/submit`], ['POST', `/runs/${id}/reset`], ['GET', `/runs/${id}/report`],
      ['GET', `/submissions/${id}/report`], ['GET', '/cohorts'], ['GET', '/instructor/cohorts'], ['POST', '/instructor/cohorts'],
      ['GET', `/instructor/cohorts/${id}/submissions`], ['GET', `/instructor/runs/${id}/replay`],
      ['PATCH', `/admin/users/${id}/role`],
    ] as const;
    for (const [method, path] of routes) {
      const response = await app.inject({ method, url: '/api/v1' + path, headers: csrf });
      expect(response.statusCode, path).toBe(401);
      expect(response.json()).toMatchObject({ error: { code: 'unauthenticated', message: expect.any(String) } });
    }

    const refused = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {}, headers: { origin: 'https://external.example', ...csrf } });
    expect(refused.statusCode).toBe(403);
    const tooLarge = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { value: 'x'.repeat(256 * 1024) }, headers: csrf });
    expect(tooLarge.statusCode).toBe(413);
    expect(tooLarge.json()).toMatchObject({ error: { code: 'payload_too_large' } });
    expect((await app.inject({ url: '/healthz' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/readyz' })).statusCode).toBe(503);
    const missing = await app.inject({ url: '/api/v1/no-such-route' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: 'not_found' } });
  } finally {
    await app.close();
  }
});

it('serves deep links and hashed assets with separate cache policies and a script-safe CSP', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lab-v1-static-'));
  const app = testApp({ webRoot: directory });
  try {
    await mkdir(join(directory, 'assets'));
    await writeFile(join(directory, 'index.html'), '<main>Virtual lab</main>');
    await writeFile(join(directory, 'assets', 'bench-12345678.js'), 'export const bench = 1;');
    const restored = await app.inject({ url: `/experiments/cutoff-frequency/lab/${id}` });
    expect(restored.statusCode).toBe(200);
    expect(restored.body).toBe('<main>Virtual lab</main>');
    expect(restored.headers['cache-control']).toBe('no-cache');
    expect(restored.headers['content-security-policy']).toMatch(/script-src 'self'(;|$)/);
    expect(restored.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(restored.headers['x-content-type-options']).toBe('nosniff');
    expect(restored.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const asset = await app.inject({ url: '/assets/bench-12345678.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect((await app.inject({ url: '/assets/missing-12345678.js' })).statusCode).toBe(404);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
