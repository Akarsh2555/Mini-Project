import cookie from '@fastify/cookie';
import type { AuthRepository, AuthSessionRow, UserRow } from '@lab/db';
import Fastify from 'fastify';
import { createAuthService, registerAuthRoutes } from './auth';
import { ApiError } from './errors';
import { createRouting } from './routing';

function memoryAuth() {
  const users = new Map<string, UserRow>();
  const sessions = new Map<string, AuthSessionRow>();
  const audits: { actor: string; userId: string; role: string }[] = [];
  function nextId(size: number): string {
    return `10000000-0000-4000-8000-${String(size + 1).padStart(12, '0')}`;
  }
  const repository: AuthRepository = {
    async createUser({ email, name, passwordHash, role }) {
      if (users.has(email)) return undefined;
      const id = nextId(users.size);
      const user = { id, email, name: name ?? email, passwordHash, role: role ?? 'student', createdAt: new Date(0), updatedAt: new Date(0) };
      users.set(email, user);
      return user;
    },
    async userByEmail(email) {
      return users.get(email);
    },
    async userById(id) {
      return [...users.values()].find((user) => user.id === id);
    },
    async createSession(input) {
      const session = { ...input, id: nextId(sessions.size), createdAt: new Date(0), revokedAt: null };
      sessions.set(input.tokenDigest, session);
      return session;
    },
    async resolveSession(digest, now, extendTo) {
      const session = sessions.get(digest);
      if (!session || session.revokedAt || session.expiresAt <= now) return undefined;
      const user = await repository.userById(session.userId);
      if (!user) return undefined;
      if (extendTo && extendTo > session.expiresAt) session.expiresAt = extendTo;
      return { session, user };
    },
    async revokeSession(digest, now) {
      const session = sessions.get(digest);
      if (session) session.revokedAt = now;
    },
    async changeRole(actor, userId, role) {
      const user = await repository.userById(userId);
      if (!user) return undefined;
      user.role = role;
      audits.push({ actor, userId, role });
      return user;
    },
  };
  return { repository, users, sessions, audits };
}

it('enforces CSRF and roles, renews the secure session, and revokes it at logout', async () => {
  const store = memoryAuth();
  const app = Fastify({ logger: false });
  await app.register(cookie);
  const auth = createAuthService(store.repository, { secret: 'auth-test-only-session-secret', secureCookies: true });
  registerAuthRoutes(createRouting(app, auth, 'https://lab.example'), auth);
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) return reply.code(error.status).send(error.envelope());
    return reply.send(error);
  });
  const credentials = { email: 'Student@Example.Test', password: 'a bench practice credential', name: 'Learner' };
  const csrf = { 'x-lab-csrf': '1', origin: 'https://lab.example' };
  try {
    const csrfMissing = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: credentials });
    expect(csrfMissing.statusCode).toBe(403);
    const roleInjection = await app.inject({ method: 'POST', url: '/api/v1/auth/register', headers: csrf, payload: { ...credentials, role: 'admin' } });
    expect(roleInjection.statusCode).toBe(400);
    expect(store.users.size).toBe(0);

    const signup = await app.inject({ method: 'POST', url: '/api/v1/auth/register', headers: csrf, payload: credentials });
    expect(signup.statusCode).toBe(201);
    const user = signup.json<{ user: { id: string; email: string; name: string; role: string } }>().user;
    expect(user).toEqual({ id: expect.any(String), email: 'student@example.test', name: 'Learner', role: 'student' });
    const header = String(signup.headers['set-cookie']);
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/; Secure/i);
    expect(header).toMatch(/SameSite=Lax/i);
    expect(header).toMatch(/Max-Age=604800/i);
    expect(store.users.get(user.email)?.passwordHash).not.toBe(credentials.password);
    const sessionHeader = header.split(';')[0] ?? '';
    expect([...store.sessions.keys()]).not.toContain(sessionHeader.split('=')[1]);

    const roleRoute = `/api/v1/admin/users/${user.id}/role`;
    const denied = await app.inject({ method: 'PATCH', url: roleRoute, headers: { ...csrf, cookie: sessionHeader }, payload: { role: 'instructor' } });
    expect(denied.statusCode).toBe(403);
    expect(store.audits).toEqual([]);
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: sessionHeader } });
    expect(me.json()).toEqual({ user });
    expect(String(me.headers['set-cookie'])).toContain('Max-Age=604800');

    const logout = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { ...csrf, cookie: sessionHeader } });
    expect(logout.statusCode).toBe(204);
    expect(String(logout.headers['set-cookie'])).toMatch(/Expires=Thu, 01 Jan 1970/i);
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: sessionHeader } })).statusCode).toBe(401);

    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: csrf, payload: { email: credentials.email, password: credentials.password } });
    expect(login.statusCode).toBe(200);
    expect(login.json()).toEqual({ user });
    const newSession = String(login.headers['set-cookie']).split(';')[0] ?? '';
    expect(newSession).not.toBe(sessionHeader);

    const seededAdmin = store.users.get(user.email);
    if (!seededAdmin) throw new Error('Test account is missing.');
    seededAdmin.role = 'admin';
    const changed = await app.inject({
      method: 'PATCH', url: roleRoute, headers: { ...csrf, cookie: newSession }, payload: { role: 'instructor' },
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toEqual({ user: { ...user, role: 'instructor' } });
    expect(store.audits).toEqual([{ actor: user.id, userId: user.id, role: 'instructor' }]);

    for (let i = 0; i < 11; i++) {
      const invalid = await app.inject({
        method: 'POST', url: '/api/v1/auth/login', headers: csrf, remoteAddress: '192.0.2.8',
        payload: { email: true },
      });
      expect(invalid.statusCode).toBe(i < 10 ? 400 : 429);
      if (i === 10) expect(Number(invalid.headers['retry-after'])).toBeGreaterThan(0);
    }
  } finally {
    await app.close();
  }
}, 10_000);
