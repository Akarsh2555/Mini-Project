import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { ApiError } from './errors';

const mimeTypes = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'], ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'], ['.woff2', 'font/woff2'], ['.txt', 'text/plain; charset=utf-8'],
]);

function pathnameOf(url: string): string {
  try {
    const path = decodeURIComponent(url.split('?')[0] ?? '/');
    if (/[\\\u0000-\u001f]/.test(path) || path.split('/').some((part) => part === '..')) {
      throw new Error('Invalid path.');
    }
    return path;
  } catch {
    throw new ApiError(400, 'invalid_path', 'Invalid path.');
  }
}

async function safeFile(webRoot: string, path: string): Promise<string | undefined> {
  try {
    const root = await realpath(webRoot);
    const fullPath = await realpath(resolve(root, `.${path}`));
    const part = relative(root, fullPath);
    if (!part || part.startsWith('..') || isAbsolute(part)) return undefined;
    return (await stat(fullPath)).isFile() ? fullPath : undefined;
  } catch (error) {
    if (error instanceof Error && 'code' in error && ['ENOENT', 'ENOTDIR'].includes(String(error.code))) return undefined;
    throw error;
  }
}

export function installSpaFallback(app: FastifyInstance, webRoot: string): void {
  app.setNotFoundHandler(async (request, reply) => {
    const path = pathnameOf(request.url);
    if (request.method !== 'GET' || path === '/api' || path.startsWith('/api/') || path === '/healthz' || path === '/readyz') {
      throw new ApiError(404, 'not_found', 'Route not found.');
    }
    const asset = extname(path) ? await safeFile(webRoot, path) : undefined;
    if (!asset && path.startsWith('/assets/')) throw new ApiError(404, 'not_found', 'Asset not found.');
    const file = asset ?? await safeFile(webRoot, '/index.html');
    if (!file) throw new ApiError(404, 'not_found', 'The hosted web build is unavailable.');
    const immutable = asset !== undefined && path.startsWith('/assets/') && /-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/.test(path);
    return reply
      .header('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache')
      .type(mimeTypes.get(extname(file)) ?? 'application/octet-stream')
      .send(createReadStream(file));
  });
}
