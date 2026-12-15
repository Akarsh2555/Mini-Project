import { afterEach, vi } from 'vitest';
import { runApi } from './run-api';

afterEach(() => vi.unstubAllGlobals());

it('loads all saved event pages against one snapshot revision', async () => {
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/runs/my-run')) return Response.json({ revision: 8, snapshotSeq: 104 });
    const params = new URL(url, 'http://localhost').searchParams;
    const page = Number(params.get('page'));
    const start = (page - 1) * 100;
    return Response.json({
      page, limit: 100, total: 105, snapshotSeq: 104,
      items: Array.from({ length: Math.min(100, 105 - start) }, (_, index) => ({
        seq: start + index, eventType: 'control', payload: { id: 'beamV', value: index },
      })),
    });
  });
  vi.stubGlobal('fetch', fetch);
  const hydrated = await runApi.load('my-run');
  expect(hydrated.events).toHaveLength(105);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/runs/my-run',
    '/api/v1/runs/my-run/events?page=1&limit=100&snapshotSeq=104',
    '/api/v1/runs/my-run/events?page=2&limit=100&snapshotSeq=104',
  ]);
});

it('rejects a gap rather than hydrating an inconsistent local engine', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ revision: 2, snapshotSeq: 1 }))
    .mockResolvedValueOnce(Response.json({ total: 2, snapshotSeq: 1, items: [{ seq: 1 }] })));
  await expect(runApi.load('my-run')).rejects.toThrow('saved run history is incomplete');
});
