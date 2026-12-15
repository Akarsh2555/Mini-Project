import { PracticalSession, type PracticalAction, type PracticalModel, type PracticalSnapshot } from '@lab/engine';

export interface PracticalClient {
  snapshot: PracticalSnapshot;
  apply(action: PracticalAction): Promise<PracticalSnapshot>;
}

export function localPractical(model: PracticalModel, seed: number): PracticalClient {
  const session = new PracticalSession(model, seed);
  return {
    snapshot: session.snapshot(0),
    async apply(action) {
      session.apply(action);
      this.snapshot = session.snapshot(this.snapshot.revision + 1);
      return this.snapshot;
    },
  };
}

async function request(path: string, data?: object): Promise<PracticalSnapshot> {
  const response = await fetch(path, data === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const payload = await response.json() as PracticalSnapshot & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? 'The experiment service is unavailable.');
  return payload;
}

export async function hostedPractical(model: PracticalModel, seed: number): Promise<PracticalClient> {
  const path = `/api/practicals/${model.id}`;
  const client: PracticalClient = {
    snapshot: await request(path, { seed }),
    async apply(action) {
      try {
        client.snapshot = await request(`${path}/action`, { revision: client.snapshot.revision, action });
        return client.snapshot;
      } catch (error) {
        try { client.snapshot = await request(path); } catch { /* Keep the latest confirmed snapshot when disconnected. */ }
        throw error;
      }
    },
  };
  return client;
}
