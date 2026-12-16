import { spawnSync } from 'node:child_process';

const { env } = process;
const [command = 'serve', ...args] = process.argv.slice(2);
if (!env.DATABASE_URL) {
  const password = env.POSTGRES_PASSWORD;
  if (!password || (env.NODE_ENV === 'production' && password === 'lab')) {
    throw new Error('Set POSTGRES_PASSWORD or DATABASE_URL. Production requires a non-default database password.');
  }
  const url = new URL('postgresql://localhost');
  url.hostname = env.POSTGRES_HOST ?? 'db';
  url.port = env.POSTGRES_PORT ?? '5432';
  url.username = encodeURIComponent(env.POSTGRES_USER ?? 'lab');
  url.password = encodeURIComponent(password);
  url.pathname = '/' + encodeURIComponent(env.POSTGRES_DB ?? 'microwave_lab');
  env.DATABASE_URL = url.href;
}

const database = spawnSync(process.execPath, [
  '--import', 'tsx', 'packages/db/src/cli.ts', command === 'serve' ? 'migrate' : command, ...args,
], { stdio: 'inherit' });
if (database.error) throw database.error;
if (database.status !== 0) process.exit(database.status ?? 1);
if (command === 'serve') await import('../dist/api/api-main.js');
