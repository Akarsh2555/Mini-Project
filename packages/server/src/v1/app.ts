import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { experimentIdSchema, getExperiment, listExperiments } from '@lab/contracts';
import type { Db } from '@lab/db';
import Fastify, { LogController } from 'fastify';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import { createAuth, registerAuthRoutes } from './auth';
import { ApiError } from './errors';
import { registerInstructorRoutes } from './instructor';
import { createRouting } from './routing';
import { registerRunRoutes } from './runs';
import { installSpaFallback } from './static';

interface AppOptions {
  db: Db;
  ready: () => Promise<boolean | void>;
  sessionSecret: string;
  production?: boolean;
  corsOrigin?: string;
  webRoot?: string;
  cutoffContentRoot?: string;
  logging?: boolean;
}

const pagination = z.strictObject({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const fallbackErrors: Record<number, { code: string; message: string }> = {
  400: { code: 'invalid_request', message: 'Invalid request.' },
  413: { code: 'payload_too_large', message: 'Request body exceeds 256 KB.' },
  415: { code: 'unsupported_media_type', message: 'Send a JSON request body.' },
};

async function cutoffContent(directory: string) {
  const [aim, theory, procedure, quizzes] = await Promise.all([
    readFile(resolve(directory, 'aim.md'), 'utf8'),
    readFile(resolve(directory, 'theory.md'), 'utf8'),
    readFile(resolve(directory, 'procedure.md'), 'utf8'),
    readFile(resolve(directory, 'quizzes.json'), 'utf8'),
  ]);
  return { aim, theory, procedure, quizzes: z.unknown().parse(JSON.parse(quizzes)) };
}

export function createApiApp(options: AppOptions) {
  const app = Fastify({
    bodyLimit: 256 * 1024,
    logger: options.logging ?? true,
    logController: new LogController({ disableRequestLogging: true }),
    exposeHeadRoutes: false,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
  });
  app.register(cookie);
  app.register(helmet, {
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    strictTransportSecurity: options.production ?? false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'], objectSrc: ["'none'"], baseUri: ["'self'"],
        frameAncestors: ["'none'"], upgradeInsecureRequests: options.production ? [] : null,
      },
    },
  });
  if (options.corsOrigin) app.register(cors, {
    origin: options.corsOrigin, credentials: true, methods: ['GET', 'POST', 'PATCH'],
    allowedHeaders: ['Content-Type', 'X-Lab-CSRF', 'Idempotency-Key'], exposedHeaders: ['Retry-After', 'X-Request-ID'],
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Request-ID', request.id);
    if (request.url === '/api' || request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });
  app.addHook('onResponse', async (request, reply) => {
    request.log.info({ method: request.method, route: request.routeOptions.url, status: reply.statusCode,
      duration_ms: reply.elapsedTime }, 'request completed');
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) return reply.code(error.status).send(error.envelope());
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    const fallback = fallbackErrors[status];
    if (fallback) return reply.code(status).send({ error: fallback });
    const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
    request.log.error({ name: error instanceof Error ? error.name : 'UnknownError', code }, 'request failed');
    return reply.code(500).send(new ApiError(500, 'server_error', 'The service could not complete the request.').envelope());
  });

  const auth = createAuth(options.db, { secret: options.sessionSecret, secureCookies: options.production ?? false });
  const api = createRouting(app, auth, options.corsOrigin);
  api.route({ method: 'GET', path: '/healthz', summary: 'Check API liveness', handler: () => ({ status: 'ok' }) }, '');
  api.route({ method: 'GET', path: '/readyz', summary: 'Check database readiness', handler: async () => {
    try {
      if (await options.ready() === false) throw new Error('Not ready.');
    } catch {
      throw new ApiError(503, 'database_unavailable', 'The database is unavailable.');
    }
    return { status: 'ready' };
  } }, '');

  api.route({
    method: 'GET', path: '/experiments', summary: 'List experiment metadata and control specifications', query: pagination,
    handler: ({ query: { page, limit } }) => {
      const experiments = listExperiments();
      const offset = (page - 1) * limit;
      const items = experiments.slice(offset, offset + limit);
      return { items, page, limit, total: experiments.length };
    },
  });
  api.route({
    method: 'GET', path: '/experiments/:experimentId', summary: 'Read configuration, theory, procedure, and controls',
    params: z.strictObject({ experimentId: z.string().regex(/^[a-z-]+$/) }),
    handler: async ({ params }) => {
      const selected = experimentIdSchema.safeParse(params.experimentId);
      if (!selected.success) throw new ApiError(404, 'not_found', 'Experiment not found.');
      const experimentId = selected.data;
      const experiment = getExperiment(experimentId);
      if (experimentId !== 'cutoff-frequency') return experiment;
      const content = await cutoffContent(options.cutoffContentRoot ?? resolve('experiments/cutoff-frequency/content'));
      return { ...experiment, content };
    },
  });
  registerAuthRoutes(api, auth);
  registerRunRoutes(api, options.db);
  registerInstructorRoutes(api, options.db);
  api.route({ method: 'GET', path: '/openapi.json', summary: 'Read the OpenAPI document', handler: () => api.openApi() });
  installSpaFallback(app, options.webRoot ?? resolve('dist/app'));
  return app;
}
