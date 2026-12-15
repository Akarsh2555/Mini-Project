import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { C0, Wavemeter } from '@lab/core';
import { parseConfig, type BenchView } from '@lab/engine';
import raw from '../../../experiments/cutoff-frequency/config.json';
import { createLabServer } from './http';

type Payload = { revision: number; view: BenchView };

it('validates, computes, and persists a bench session across server restarts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'slotted-line-test-'));
  const input = structuredClone(raw);
  input.models.klystron.beamGun.emittingArea_mm2 = 200;
  const cfg = parseConfig(input);
  let server: Server | undefined;
  let base = '';
  let cookie = '';
  const start = async () => {
    const app = createLabServer(cfg, dir, 'unused.html');
    server = app;
    await new Promise<void>((resolve, reject) => {
      app.once('error', reject);
      app.listen(0, '127.0.0.1', () => {
        app.removeListener('error', reject);
        resolve();
      });
    });
    const address = app.address();
    if (!address || typeof address === 'string') throw new Error('Expected an ephemeral TCP port.');
    base = `http://127.0.0.1:${address.port}`;
  };
  const stop = async () => {
    const app = server;
    if (app?.listening) await new Promise<void>((resolve, reject) => app.close((err) => err ? reject(err) : resolve()));
  };
  const post = (path: string, body: object) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body),
  });
  const bench = (revision: number, ...actions: object[]) => post('/api/session/actions', { revision, actions });
  const state = async (res: Response, status = 200): Promise<Payload> => {
    expect(res.status).toBe(status);
    return await res.json() as Payload;
  };
  const control = (id: string, value: number | boolean) => ({ type: 'control', id, value });

  try {
    await start();
    // The catalogue exercises each have their own stored cookie and action history.
    const practicals = await Promise.all(['klystron-tuning', 'waveguide-measurement', 'swr-reflection'].map(async (id) => {
      const path = `/api/practicals/${id}`;
      const response = await post(path, { seed: 7 });
      expect(response.status).toBe(201);
      return { path, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '', initial: await response.json() };
    }));
    const klystron = practicals[0];
    const waveguide = practicals[1];
    if (!klystron || !waveguide) throw new Error('Expected the catalogue sessions.');
    const practicalAction = (revision: number, action: object) => fetch(`${base}${klystron.path}/action`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: klystron.cookie }, body: JSON.stringify({ revision, action }),
    });
    expect((await practicalAction(0, { type: 'control', id: 'beam', value: 999 })).status).toBe(422);
    expect((await practicalAction(0, { type: 'control', id: 'beam', value: 300 })).status).toBe(200);
    expect((await practicalAction(0, { type: 'control', id: 'beam', value: 301 })).status).toBe(409);
    expect(await fetch(`${base}${waveguide.path}`, { headers: { Cookie: waveguide.cookie } }).then((res) => res.json())).toEqual(waveguide.initial);
    expect((await fetch(`${base}${waveguide.path}`, { headers: { Cookie: klystron.cookie } })).status).toBe(404);

    const rejected = await fetch(`${base}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://elsewhere.invalid' },
      body: '{}',
    });
    expect(rejected.status).toBe(403);
    expect((await fetch(`${base}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json-fake' },
      body: '{}',
    })).status).toBe(415);
    expect((await post('/api/session', { padding: 'x'.repeat(65536) })).status).toBe(413);

    const newSession = await post('/api/session', { seed: 1301054341 });
    const setCookie = newSession.headers.get('set-cookie');
    expect(setCookie).toContain('HttpOnly; SameSite=Strict');
    cookie = setCookie?.split(';')[0] ?? '';
    const initial = await state(newSession, 201);
    expect(initial.view.stage).toBe('UNASSEMBLED');
    expect(initial.view.outputs.supplyCurrent_A).toBe(0);
    expect((await bench(0, control('beamV', 900))).status).toBe(422);
    expect((await bench(0, { type: 'recordMinimum' })).status).toBe(422);

    const ids = ['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short'];
    const assembled = await state(await bench(0, { type: 'place', components: ids.map((id) => ({ id })) }, {
      type: 'link', links: ids.slice(1).map((to, index) => ({ from: ids[index], to, bolted: true })),
    }, control('beamV', 300), control('repellerV', -205), control('amOn', true)));
    expect(assembled.view.stage).toBe('SOURCE_OSCILLATING');
    expect(assembled.view.outputs.supplyCurrent_A).toBeGreaterThan(1.9);
    expect(assembled.view.outputs.supplyCurrent_A).toBeCloseTo(2.4255, 3);
    expect(assembled.view.outputs.klystronMode).toBe(1);
    expect((await bench(0, control('beamV', 0))).status).toBe(409);
    expect((await bench(1, control('shortPos_mm', 2), control('klystronMode', 5))).status).toBe(422);
    const modeTwo = await state(await bench(1, control('klystronMode', 2), control('repellerV', -21.5), control('wavemeterDrum_mm', 10)));
    expect(modeTwo.view.outputs.klystronMode).toBe(2);
    expect(modeTwo.view.outputs.xLoad_mm).toBe(assembled.view.outputs.xLoad_mm);
    expect(modeTwo.view.drumFrequency_Hz).toBeGreaterThan(assembled.view.drumFrequency_Hz);
    const moved = await state(await bench(2, control('shortPos_mm', 12)));
    expect(moved.view.outputs.xLoad_mm).toBe(assembled.view.outputs.xLoad_mm + 12);
    expect(moved.view.outputs.detectorV_V).not.toBe(modeTwo.view.outputs.detectorV_V);

    // Competing tabs can send the same revision. Exactly one batch gets to change the bench.
    const replies = await Promise.all([
      bench(moved.revision, control('beamV', 260)),
      bench(moved.revision, control('beamV', 250)),
    ]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409]);
    const winner = replies.find((reply) => reply.ok);
    if (!winner) throw new Error('Expected one committed batch.');
    const committed = await state(winner);
    expect(committed.view.outputs.supplyCurrent_A).toBeGreaterThan(0);
    const beam = Number(committed.view.controls['beamV']);
    expect(committed.view.outputs.supplyCurrent_A / assembled.view.outputs.supplyCurrent_A).toBeCloseTo((beam / 300) ** 1.5, 12);

    await stop();
    // Emulate an older saved run and check that its controls, observations and revision still replay.
    const saved = join(dir, `${cookie.split('=')[1]}.json`);
    const legacy = JSON.parse(await readFile(saved, 'utf8')) as { config: { models: { klystron: Record<string, unknown> } } };
    delete legacy.config.models.klystron['beamGun'];
    legacy.config.models.klystron['supplyCurrentAtAnchor_A'] = 1.9;
    await writeFile(saved, JSON.stringify(legacy));
    await start();
    const savedPractical = await fetch(`${base}${klystron.path}`, { headers: { Cookie: klystron.cookie } }).then((res) => res.json());
    expect(savedPractical).toMatchObject({ revision: 1, values: { beam: 300 } });
    const restored = await state(await fetch(`${base}/api/session`, { headers: { Cookie: cookie } }));
    expect(restored).toEqual(committed);
    const calibration = await fetch(`${base}/api/config`, { headers: { Cookie: cookie } }).then((res) => res.json());
    expect(calibration).not.toHaveProperty('supplyCurrentLimit_A');
    expect(calibration).toHaveProperty('config.models.klystron.beamGun.emittingArea_mm2', 200);
    const reset = await state(await bench(restored.revision, { type: 'reset' }));
    expect(reset.view.stage).toBe('UNASSEMBLED');
    expect(reset.view.outputs.supplyCurrent_A).toBe(0);

    const powered = await state(await bench(reset.revision, { type: 'profile', profile: 'ideal' },
      { type: 'place', components: ids.map((id) => ({ id })) },
      { type: 'link', links: ids.slice(1).map((to, index) => ({ from: ids[index], to, bolted: true })) },
      control('beamV', 300), control('repellerV', -205)));
    const { freq_Hz, lambdaG_m, xLoad_mm } = powered.view.outputs;
    if (lambdaG_m === null) throw new Error('Expected a propagating mode.');
    const meter = new Wavemeter(cfg.models.wavemeter);
    const drum_mm = Number(meter.drumForFreq_mm(freq_Hz, 0).toFixed(2));
    const minima = [6, 5].map((n) => Number((xLoad_mm - n * lambdaG_m * 500).toFixed(2)));
    const observations = await state(await bench(powered.revision,
      control('wavemeterDrum_mm', drum_mm), { type: 'recordFrequency', f_user_Hz: 1 },
      control('wavemeterDrum_mm', 0), ...minima.flatMap((x) => [control('carriage_mm', x), { type: 'recordMinimum' }])));
    expect(observations.view.stage).toBe('MINIMA_LOCATED');
    const measured_Hz = meter.nominalFreq_Hz(drum_mm);
    expect(observations.view.freq[0]?.f_user_Hz).toBe(measured_Hz);
    expect(observations.view.readings.map((reading) => reading.x_mm)).toEqual(minima);

    const measuredLambda_m = ((minima[1] ?? 0) - (minima[0] ?? 0)) * 0.002;
    const verified = await state(await bench(observations.revision, {
      type: 'submit', f_Hz: measured_Hz, lambdaG_m: measuredLambda_m,
      fc_Hz: Math.sqrt(measured_Hz ** 2 - (C0 / measuredLambda_m) ** 2),
    }));
    expect(verified.view.stage).toBe('CALCULATED_AND_VERIFIED');
    expect(verified.view.submission?.result).toMatchObject({ passed: true, hints: [] });
    expect(verified.view.report.calculations?.fc_Hz).toBeCloseTo(6.557e9, -7);
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
});
