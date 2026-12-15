import { createHmac, randomBytes } from 'node:crypto';
import type { PublicUser } from '@lab/contracts';
import { createRepositories, PermissionChangedError, type AuthRepository, type Db, type Role } from '@lab/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hashPassword, passwordMatches } from './auth-password';
import { createRateLimiter } from './auth-rate-limit';
import { ApiError } from './errors';
import type { Api } from './routing';

export const sessionCookieName = 'lab_session';
const sessionDurationSeconds = 7 * 24 * 60 * 60;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export type AuthPrincipal = PublicUser;

const identity = ({ id, email, name, role }: AuthPrincipal): AuthPrincipal => ({ id, email, name, role });
const sessionExpiresAt = (now: Date): Date => new Date(now.getTime() + sessionDurationSeconds * 1000);

interface AuthOptions {
  secret: string;
  secureCookies: boolean;
}

type AuthStore = Pick<AuthRepository, 'createUser' | 'userByEmail' | 'createSession' |
  'resolveSession' | 'revokeSession' | 'changeRole'>;

export function createAuth(db: Db, options: AuthOptions) {
  return createAuthService(createRepositories(db).auth, options);
}

export function createAuthService(repository: AuthStore, options: AuthOptions) {
  const cookie = { path: '/api/v1', httpOnly: true, secure: options.secureCookies, sameSite: 'lax' as const };
  const limit = createRateLimiter();
  const digest = (token: string) => createHmac('sha256', options.secret).update(token).digest('hex');
  function attachedToken(request: FastifyRequest): string | undefined {
    const token = request.cookies[sessionCookieName];
    return token && tokenPattern.test(token) ? token : undefined;
  }
  function putCookie(reply: FastifyReply, token: string): void {
    reply.setCookie(sessionCookieName, token, { ...cookie, maxAge: sessionDurationSeconds });
  }
  async function startSession(userId: string, request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const token = randomBytes(32).toString('base64url');
    const previous = attachedToken(request);
    const now = new Date();
    if (previous) await repository.revokeSession(digest(previous), now);
    await repository.createSession({ userId, tokenDigest: digest(token), expiresAt: sessionExpiresAt(now) });
    putCookie(reply, token);
  }
  return {
    checkCsrf(request: FastifyRequest): void {
      // The app limits credentialed CORS to explicitly trusted origins, so a cross-origin form
      // cannot attach this non-simple header. Apply this to login and registration as well.
      if (request.headers['x-lab-csrf'] !== '1') {
        throw new ApiError(403, 'csrf_required', 'This request requires X-Lab-CSRF: 1.');
      }
    },
    checkAuthIpRate(ip: string, reply: FastifyReply): void {
      limit(`auth:ip:${ip}`, 10, reply);
    },
    checkActionsRate(userId: string, reply: FastifyReply): void {
      limit(`actions:${userId}`, 120, reply);
    },
    async loadPrincipal(request: FastifyRequest, reply: FastifyReply): Promise<AuthPrincipal | null> {
      const token = attachedToken(request);
      if (!token) return null;
      const now = new Date();
      const session = await repository.resolveSession(digest(token), now, sessionExpiresAt(now));
      if (!session) {
        reply.clearCookie(sessionCookieName, cookie);
        return null;
      }
      putCookie(reply, token);
      return identity(session.user);
    },
    async register(input: { email: string; password: string; name?: string | undefined }, request: FastifyRequest, reply: FastifyReply) {
      limit(`auth:email:${input.email}`, 10, reply);
      const user = await repository.createUser({
        email: input.email,
        passwordHash: await hashPassword(input.password),
        ...(input.name === undefined ? {} : { name: input.name }),
        role: 'student',
      });
      if (!user) throw new ApiError(409, 'email_already_registered', 'An account already uses that email.');
      await startSession(user.id, request, reply);
      return identity(user);
    },
    async login(input: { email: string; password: string }, request: FastifyRequest, reply: FastifyReply) {
      limit(`auth:email:${input.email}`, 10, reply);
      const user = await repository.userByEmail(input.email);
      const valid = await passwordMatches(input.password, user?.passwordHash);
      if (!valid || !user) throw new ApiError(401, 'invalid_credentials', 'Email or password is incorrect.');
      await startSession(user.id, request, reply);
      return identity(user);
    },
    async logout(request: FastifyRequest, reply: FastifyReply): Promise<void> {
      const token = attachedToken(request);
      if (token) await repository.revokeSession(digest(token), new Date());
      reply.clearCookie(sessionCookieName, cookie);
    },
    async changeRole(actorId: string, userId: string, role: Role): Promise<AuthPrincipal> {
      try {
        const user = await repository.changeRole(actorId, userId, role);
        if (!user) throw new ApiError(404, 'user_not_found', 'User was not found.');
        return identity(user);
      } catch (error) {
        if (error instanceof PermissionChangedError) throw new ApiError(403, 'forbidden', 'Your role cannot use this route.');
        throw error;
      }
    },
  };
}

const email = z.string().trim().toLowerCase().max(254).email();
const credentials = z.strictObject({ email, password: z.string().min(1).max(256) });
const registration = credentials.extend({ password: z.string().min(12).max(256), name: z.string().trim().min(1).max(100).optional() });
const role = z.enum(['student', 'instructor', 'admin']);
const roleUpdate = z.strictObject({ role });
const userPath = z.object({ userId: z.uuid() });
const publicUser = z.object({ id: z.uuid(), email: z.email(), name: z.string(), role });
const userResponse = {
  description: 'Public account record',
  content: { 'application/json': { schema: z.toJSONSchema(z.object({ user: publicUser })) } },
};

export function registerAuthRoutes(api: Api, auth: ReturnType<typeof createAuth>): void {
  api.route({
    method: 'POST', path: '/auth/register', summary: 'Create a student account and start a session',
    body: registration, success: 201, responses: { 201: userResponse },
    async handler({ body, request }, reply) {
      const user = await auth.register(body, request, reply);
      return reply.code(201).send({ user });
    },
  });
  api.route({
    method: 'POST', path: '/auth/login', summary: 'Start a session with an email and password',
    body: credentials, responses: { 200: userResponse },
    async handler({ body, request }, reply) {
      return { user: await auth.login(body, request, reply) };
    },
  });
  api.route({
    method: 'POST', path: '/auth/logout', summary: 'End the current session',
    auth: 'authenticated', success: 204,
    async handler({ request }, reply) {
      await auth.logout(request, reply);
      return reply.code(204).send();
    },
  });
  api.route({
    method: 'GET', path: '/auth/me', summary: 'Get the current account',
    auth: 'authenticated', responses: { 200: userResponse },
    handler({ user }) {
      return { user };
    },
  });
  api.route({
    method: 'PATCH', path: '/admin/users/:userId/role', summary: 'Change a user role and record the administrator action',
    auth: 'admin', body: roleUpdate, params: userPath, responses: { 200: userResponse },
    async handler({ body, params, user }) {
      return { user: await auth.changeRole(user.id, params.userId, body.role) };
    },
  });
}
