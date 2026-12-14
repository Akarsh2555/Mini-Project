import { benchView, parseConfig, runBenchAction, Session, type BenchAction, type BenchView, type ExperimentConfig } from '@lab/engine';

export interface BenchClient {
  view: BenchView;
  dispatch(actions: BenchAction[], update: (error?: string) => void): void;
}

export function localBench(cfg: ExperimentConfig, seed: number): BenchClient {
  let session = new Session(cfg, seed, 'realistic');
  return {
    view: benchView(session, 'demo-student'),
    dispatch(actions, update) {
      try {
        for (const action of actions) session = runBenchAction(session, action);
        this.view = benchView(session, 'demo-student');
        update();
      } catch (error) {
        update(error instanceof Error ? error.message : 'The bench could not apply this action.');
      }
    },
  };
}

interface Response { revision: number; view: BenchView }
async function request(path: string, body?: object): Promise<Response> {
  const response = await fetch(path, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json() as Response & { error?: string };
  if (!response.ok) throw new Error(result.error ?? 'The lab service is unavailable.');
  return result;
}

export async function connectedBench(seed: number): Promise<{ bench: BenchClient; config: ExperimentConfig }> {
  let { view, revision } = await request('/api/session', { seed });
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error('The saved calibration is unavailable.');
  const { config } = await response.json() as { config: unknown };
  let queue: { actions: BenchAction[]; update: (error?: string) => void }[] = [];
  let scheduled = false;
  const client: BenchClient = {
    view,
    dispatch(actions, update) {
      queue.push({ actions, update });
      if (!scheduled) {
        scheduled = true;
        setTimeout(() => { void send(); }, 0);
      }
    },
  };

  async function send(): Promise<void> {
    while (queue.length) {
      // Batch adjacent knob movements. Keep action order so reversal and backlash still replay.
      const batch = queue.splice(0, 64);
      try {
        ({ view, revision } = await request('/api/session/actions', { actions: batch.flatMap((job) => job.actions), revision }));
        client.view = view;
        for (const job of batch) job.update();
      } catch (error) {
        try {
          ({ view, revision } = await request('/api/session'));
          client.view = view;
        } catch { /* Keep the last acknowledged view during a disconnection. */ }
        const message = error instanceof Error ? error.message : 'The lab service is unavailable.';
        const failed = [...batch, ...queue];
        queue = [];
        for (const job of failed) job.update(message);
      }
    }
    scheduled = false;
  }
  return { bench: client, config: parseConfig(config) };
}
