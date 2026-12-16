import { openDatabase } from '@lab/db';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { createApiApp } from './v1/app';

if (existsSync('.env')) process.loadEnvFile?.();
if (!process.env['DATABASE_URL']?.trim()) {
  throw new Error('Set DATABASE_URL in .env to your Supabase PostgreSQL Session pooler or Direct connection string.');
}

const origin = z.string().url().refine((value) => {
  const url = new URL(value);
  return (url.protocol === 'http:' || url.protocol === 'https:') && value === url.origin;
}, 'CORS_ORIGIN must be a single HTTP(S) origin.');
const config = z.object({
  DATABASE_URL: z.string().url(),
  SESSION_SECRET: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(5174),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CORS_ORIGIN: origin.optional(),
  HOST: z.string().min(1).default('127.0.0.1'),
}).parse({ ...process.env, CORS_ORIGIN: process.env['CORS_ORIGIN'] || undefined });
const production = config.NODE_ENV === 'production';
const secret = config.SESSION_SECRET?.trim();
if (production && (!secret || Buffer.byteLength(secret) < 32 || new Set(secret).size < 12)) {
  throw new Error('Production requires a strong SESSION_SECRET. Generate 32 random bytes and encode them as base64url.');
}

const database = openDatabase(config.DATABASE_URL);
const app = createApiApp({
  db: database.db,
  ready: database.ready,
  sessionSecret: secret || randomBytes(32).toString('base64url'),
  production,
  ...(config.CORS_ORIGIN ? { corsOrigin: config.CORS_ORIGIN } : {}),
});
app.addHook('onClose', () => database.close());
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => {
  void app.close().catch(() => { process.exitCode = 1; });
});
try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch {
  app.log.error('The microwave lab API could not start.');
  await app.close();
  process.exitCode = 1;
}
