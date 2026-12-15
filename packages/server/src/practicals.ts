import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { PracticalSession, practicalModels, type PracticalAction } from '@lab/engine';
import { object, RequestError } from './validation';

interface SavedPractical {
  seed: number;
  revision: number;
  log: readonly PracticalAction[];
}

const route = /^\/api\/practicals\/([a-z-]+)(\/action)?$/;

function actionFrom(raw: unknown): PracticalAction {
  const action = object(raw);
  if (action['type'] === 'control' && typeof action['id'] === 'string' && typeof action['value'] === 'number') {
    return { type: 'control', id: action['id'], value: action['value'] };
  }
  if (action['type'] === 'record' && typeof action['key'] === 'string') return { type: 'record', key: action['key'] };
  if (action['type'] === 'reset') return { type: 'reset' };
  throw new RequestError(422, 'Unknown experiment action.');
}

export function practicalRoutes(
  dataDir: string,
  body: (req: IncomingMessage) => Promise<unknown>,
  send: (res: ServerResponse, status: number, payload: unknown) => void,
) {
  const directory = join(dataDir, 'practicals');
  mkdirSync(directory, { recursive: true, mode: 0o700 });

  return async (req: IncomingMessage, res: ServerResponse, path: string, secure: boolean): Promise<void> => {
    const match = route.exec(path);
    const id = match?.[1];
    const model = id === undefined ? undefined : practicalModels.get(id);
    if (!id || !model) throw new RequestError(404, 'Experiment not found.');
    if (req.method !== 'GET' && req.method !== 'POST') throw new RequestError(405, 'Method not allowed.');
    if (req.method === 'GET' && match?.[2]) throw new RequestError(405, 'Method not allowed.');
    const input = req.method === 'POST' ? object(await body(req)) : undefined;
    const cookie = `practical_${id.replaceAll('-', '_')}`;
    const token = req.headers.cookie?.match(new RegExp(`(?:^|;\\s*)${cookie}=([a-f0-9-]{36})(?:;|$)`))?.[1];
    const fileFor = (key: string) => join(directory, `${id}-${key}.json`);
    const load = (key: string | undefined): SavedPractical | undefined => {
      if (!key) return undefined;
      const file = fileFor(key);
      return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as SavedPractical : undefined;
    };
    const save = (key: string, record: SavedPractical): void => {
      const file = fileFor(key);
      writeFileSync(`${file}.tmp`, JSON.stringify(record), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    };
    const saved = load(token);
    if (input && !match?.[2]) {
      const seed = input['seed'];
      if (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
        throw new RequestError(422, 'Invalid experiment seed.');
      }
      if (saved?.seed === seed) {
        send(res, 200, new PracticalSession(model, seed, saved.log).snapshot(saved.revision));
        return;
      }
      const newToken = randomUUID();
      const view = new PracticalSession(model, seed).snapshot(0);
      save(newToken, { seed, revision: 0, log: [] });
      res.setHeader('Set-Cookie', `${cookie}=${newToken}; Path=/api/practicals/${id}; HttpOnly; SameSite=Strict; Max-Age=2592000${secure ? '; Secure' : ''}`);
      send(res, 201, view);
      return;
    }

    if (!token || !saved) throw new RequestError(404, 'Experiment session not found.');
    const session = new PracticalSession(model, saved.seed, saved.log);
    if (!input) { send(res, 200, session.snapshot(saved.revision)); return; }
    if (input['revision'] !== saved.revision) throw new RequestError(409, 'This experiment changed in another tab.');
    const action = actionFrom(input['action']);
    if (saved.log.length >= 10000 && action.type !== 'reset') throw new RequestError(422, 'This run is full. Export the observations and reset it.');
    session.apply(action);
    const revision = saved.revision + 1;
    const view = session.snapshot(revision);
    save(token, { ...saved, revision, log: session.log });
    send(res, 200, view);
  };
}
