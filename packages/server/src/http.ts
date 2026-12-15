import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { benchView, runBenchAction, Session, type ExperimentConfig, type NoiseProfile, type SessionEvent } from '@lab/engine';
import { object, RequestError, validateAction } from './validation';
import { practicalRoutes } from './practicals';

interface StoredSession {
  revision: number;
  seed: number;
  profile: NoiseProfile;
  config: ExperimentConfig;
  log: readonly SessionEvent[];
}

const COOKIE = 'slotted_bench';
const MAX_BODY_BYTES = 65536;

function sessionId(req: IncomingMessage): string | undefined {
  return req.headers.cookie?.match(/(?:^|;\s*)slotted_bench=([a-f0-9-]{36})(?:;|$)/)?.[1];
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function requestBody(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') throw new RequestError(415, 'Send JSON.');
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) throw new RequestError(413, 'The request is too large.');
  const chunks: Buffer[] = [];
  let size = 0;
  // Let the error response close the connection rather than destroying the socket mid-response.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += data.length;
    if (size > MAX_BODY_BYTES) throw new RequestError(413, 'The request is too large.');
    chunks.push(data);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
  catch { throw new RequestError(400, 'Invalid JSON.'); }
}

function requestOrigin(req: IncomingMessage): URL | undefined {
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new RequestError(403, 'Open the lab on its own site.');
  if (req.method !== 'POST' || req.headers.origin === undefined) return undefined;
  let origin: URL;
  try { origin = new URL(req.headers.origin); }
  catch { throw new RequestError(403, 'Open the lab on its own site.'); }
  if (!['http:', 'https:'].includes(origin.protocol) || origin.host !== req.headers.host) {
    throw new RequestError(403, 'Open the lab on its own site.');
  }
  return origin;
}

export function createLabServer(cfg: ExperimentConfig, dataDir: string, htmlPath: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const practical = practicalRoutes(dataDir, requestBody, json);
  const restore = (id: string): StoredSession | undefined => {
    const file = join(dataDir, `${id}.json`);
    if (!existsSync(file)) return undefined;
    const record = JSON.parse(readFileSync(file, 'utf8')) as StoredSession;
    const klystron = record.config.models.klystron;
    if (!klystron.beamGun) {
      // Older runs saved an anchor current instead of gun geometry. Keep their RF calibration and log.
      Reflect.deleteProperty(klystron, 'supplyCurrentAtAnchor_A');
      klystron.beamGun = cfg.models.klystron.beamGun;
      klystron.provenance = cfg.models.klystron.provenance;
    }
    return record;
  };
  const save = (id: string, record: StoredSession): void => {
    const file = join(dataDir, `${id}.json`);
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
    renameSync(tmp, file);
  };
  const replay = (record: StoredSession): Session => Session.replay(record.config, record.seed, record.profile, record.log);
  const present = (record: StoredSession, session: Session) => {
    const view = benchView(session, 'student');
    const current = view.outputs.supplyCurrent_A;
    if (!Number.isFinite(current) || current < 0) throw new RequestError(422, 'The beam-current calculation is invalid. Check the gun geometry.');
    return { revision: record.revision, view };
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = req.url?.split('?')[0];
    if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
      const html = readFileSync(htmlPath);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end(html);
      return;
    }
    const origin = requestOrigin(req);
    if (path?.startsWith('/api/practicals/')) {
      await practical(req, res, path, origin?.protocol === 'https:');
      return;
    }
    const id = sessionId(req);
    if (req.method === 'GET' && path === '/api/config') {
      json(res, 200, { config: (id && restore(id)?.config) || cfg });
      return;
    }
    if (path === '/api/session' && req.method === 'POST') {
      const { seed } = object(await requestBody(req));
      if (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RequestError(422, 'Invalid session seed.');
      const old = id ? restore(id) : undefined;
      if (old?.seed === seed) { json(res, 200, present(old, replay(old))); return; }
      const next = randomUUID();
      const record: StoredSession = { revision: 0, seed, profile: 'realistic', config: cfg, log: [] };
      const view = present(record, replay(record));
      save(next, record);
      const secure = origin?.protocol === 'https:' ? '; Secure' : '';
      res.setHeader('Set-Cookie', `${COOKIE}=${next}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=2592000${secure}`);
      json(res, 201, view);
      return;
    }
    if (!id || (path !== '/api/session' && path !== '/api/session/actions')) throw new RequestError(404, 'Lab resource not found.');
    if (req.method === 'GET' && path === '/api/session') {
      const record = restore(id);
      if (!record) throw new RequestError(404, 'Lab session not found.');
      json(res, 200, present(record, replay(record)));
      return;
    }
    if (req.method !== 'POST' || path !== '/api/session/actions') throw new RequestError(405, 'Method not allowed.');
    const { actions, revision } = object(await requestBody(req));
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
      throw new RequestError(422, 'Invalid bench revision.');
    }
    // Loading and saving synchronously after the body arrives keeps the revision check and write atomic within this process.
    const record = restore(id);
    if (!record) throw new RequestError(404, 'Lab session not found.');
    if (revision !== record.revision) throw new RequestError(409, 'The bench changed in another tab. Reload its latest state.');
    if (!Array.isArray(actions) || !actions.length || actions.length > 512) throw new RequestError(422, 'Invalid action batch.');
    let session = replay(record);
    for (const action of actions) session = runBenchAction(session, validateAction(action, session));
    if (session.log.length > 20000) throw new RequestError(422, 'This session is full. Export your report and reset the bench.');
    const next = { ...record, revision: record.revision + 1, profile: session.profile, log: session.log };
    const view = present(next, session);
    save(id, next);
    json(res, 200, view);
  }

  return createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      if (error instanceof RequestError) {
        if (error.status === 413 || error.status === 415) res.setHeader('Connection', 'close');
        json(res, error.status, { error: error.message });
      }
      else if (error instanceof RangeError) json(res, 422, { error: error.message });
      else {
        console.error(error);
        json(res, 500, { error: 'The lab could not save this action.' });
      }
    });
  });
}
