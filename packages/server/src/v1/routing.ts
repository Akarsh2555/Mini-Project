import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthPrincipal } from './auth';
import { ApiError } from './errors';

type Authorization = 'authenticated' | 'instructor' | 'admin';
type Input = z.ZodType | undefined;
type Parsed<S extends Input> = S extends z.ZodType ? z.output<S> : undefined;
type Caller<A extends Authorization | undefined> = A extends Authorization ? AuthPrincipal : AuthPrincipal | null;
type Method = 'GET' | 'POST' | 'PATCH';
type OpenApiOperation = Record<string, unknown>;

interface Context<A extends Authorization | undefined, B extends Input, Q extends Input, P extends Input, H extends Input> {
  body: Parsed<B>;
  query: Parsed<Q>;
  params: Parsed<P>;
  headers: Parsed<H>;
  user: Caller<A>;
  request: FastifyRequest;
}

interface Definition<A extends Authorization | undefined, B extends Input, Q extends Input, P extends Input, H extends Input> {
  method: Method;
  path: string;
  summary: string;
  auth?: A;
  body?: B;
  query?: Q;
  params?: P;
  headers?: H;
  success?: 200 | 201 | 204;
  responseFormats?: readonly string[];
  responses?: Readonly<Record<number, { description: string; content?: object }>>;
  handler: (context: Context<A, B, Q, P, H>, reply: FastifyReply) => unknown;
}

interface Authentication {
  loadPrincipal(request: FastifyRequest, reply: FastifyReply): Promise<AuthPrincipal | null>;
  checkCsrf(request: FastifyRequest): void;
  checkAuthIpRate(ip: string, reply: FastifyReply): void;
  checkActionsRate(userId: string, reply: FastifyReply): void;
}

const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }) });
const emptyObject = z.strictObject({});
const schemaFor = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });

function parse<S extends Input>(schema: S, value: unknown, part: string): Parsed<S> {
  if (!schema) return undefined as Parsed<S>;
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiError(400, 'invalid_request', `Invalid request ${part}.`,
      result.error.issues.map((issue) => ({ path: issue.path, message: issue.message })));
  }
  return result.data as Parsed<S>;
}

function parameters(schema: z.ZodType | undefined, location: 'header' | 'query' | 'path') {
  if (!schema) return [];
  const json = schemaFor(schema);
  return Object.entries(json.properties ?? {}).map(([name, property]) => ({
    name, in: location, required: location === 'path' || json.required?.includes(name) === true, schema: property,
  }));
}

function writeOperation(paths: Record<string, Record<string, OpenApiOperation>>, url: string,
  config: Pick<Definition<Authorization | undefined, Input, Input, Input, Input>, 'auth' | 'method' | 'summary' | 'body' |
    'query' | 'params' | 'headers' | 'success' | 'responseFormats' | 'responses'>): void {
  const path = url.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
  const method = config.method.toLowerCase();
  const errors: Record<number, { description: string; content: object }> = {};
  const errorDescriptions: Record<number, string> = {
    400: 'Malformed input', 401: 'Authentication required', 403: 'Forbidden', 404: 'Resource missing',
    409: 'Revision or resource conflict', 413: 'Payload too large', 415: 'Unsupported content type',
    422: 'Action rejected', 429: 'Rate limited', 503: 'Service unavailable',
  };
  for (const [status, description] of Object.entries(errorDescriptions)) {
    errors[Number(status)] = { description, content: { 'application/json': { schema: schemaFor(errorSchema) } } };
  }
  const success = config.success ?? 200;
  const content = Object.fromEntries((config.responseFormats ?? ['application/json'])
    .map((format) => [format, { schema: format === 'application/json' ? { type: 'object' } : { type: 'string' } }]));
  const routeParameters = [
    ...parameters(config.params, 'path'),
    ...parameters(config.query, 'query'),
    ...parameters(config.headers, 'header'),
  ];
  if (config.method !== 'GET') routeParameters.push({
    name: 'X-Lab-CSRF', in: 'header', required: true, schema: { type: 'string', const: '1' },
  });
  (paths[path] ??= {})[method] = {
    summary: config.summary,
    ...(config.auth ? { security: [{ session: [] }] } : {}),
    parameters: routeParameters,
    ...(config.body ? { requestBody: { required: !config.body.safeParse(undefined).success, content: { 'application/json': { schema: schemaFor(config.body) } } } } : {}),
    responses: {
      [success]: { description: 'Success', ...(success === 204 ? {} : { content }) },
      ...errors, ...config.responses,
    },
  };
}

export function createRouting(app: FastifyInstance, auth: Authentication, allowedOrigin?: string) {
  const paths: Record<string, Record<string, OpenApiOperation>> = {};

  function route<
    A extends Authorization | undefined = undefined, B extends Input = undefined, Q extends Input = undefined,
    P extends Input = undefined, H extends Input = undefined,
  >(config: Definition<A, B, Q, P, H>, prefix = '/api/v1'): void {
    const url = prefix + config.path;
    writeOperation(paths, url, config);
    app.route({
      method: config.method,
      url,
      handler: async (request, reply) => {
        if (config.method !== 'GET') {
          auth.checkCsrf(request);
          const origin = request.headers.origin;
          const serverOrigin = `${request.protocol}://${request.host}`;
          if (origin !== undefined && origin !== allowedOrigin && origin !== serverOrigin) {
            throw new ApiError(403, 'forbidden_origin', 'This request origin is forbidden.');
          }
          if (config.path === '/auth/register' || config.path === '/auth/login') auth.checkAuthIpRate(request.ip, reply);
        }
        const user = config.auth ? await auth.loadPrincipal(request, reply) : null;
        if (config.auth && !user) throw new ApiError(401, 'unauthenticated', 'Sign in to use this route.');
        if (config.auth && config.auth !== 'authenticated' && user?.role !== config.auth) {
          throw new ApiError(403, 'forbidden', 'Your role cannot use this route.');
        }
        if (user && config.method === 'POST' && config.path === '/runs/:runId/actions') auth.checkActionsRate(user.id, reply);

        if (!config.body) parse(request.body === undefined ? undefined : emptyObject, request.body, 'body');
        if (!config.query) parse(emptyObject, request.query, 'query');
        if (!config.params) parse(emptyObject, request.params, 'path');
        const body = parse(config.body as B, request.body, 'body');
        const query = parse(config.query as Q, request.query, 'query');
        const params = parse(config.params as P, request.params, 'path');
        const headers = parse(config.headers as H, request.headers, 'headers');
        return config.handler({ request, body, query, params, headers, user: user as Caller<A> }, reply);
      },
    });
  }
  const openApi = () => ({
    openapi: '3.1.0',
    info: { title: 'Microwave Virtual Lab API', version: '1.0.0' },
    paths,
    components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'lab_session' } } },
  });
  return { route, openApi };
}

export type Api = ReturnType<typeof createRouting>;
