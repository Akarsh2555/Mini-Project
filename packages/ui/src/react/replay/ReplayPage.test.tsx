// @vitest-environment jsdom
import { createRunConfig, replayRun, type RunEvent } from '@lab/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import ReplayPage from './ReplayPage';

vi.mock('../../cro', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../cro')>(),
  drawScope: vi.fn(),
}));

const runId = '0ae117fa-48b6-44b6-8238-38ca3d09e1c5';
const seed = '42';
const config = createRunConfig('cutoff-frequency');
const run = { id: runId, experimentId: config.experimentId, status: 'active', seed, profile: config.profile,
  userId: 'student-1', engineVersion: config.engineVersion };

function mount(fetcher: typeof fetch, returnTo = '') {
  vi.stubGlobal('fetch', fetcher);
  const router = createMemoryRouter([{
    id: 'protected', loader: () => ({ id: 'instructor-1', role: 'instructor' }), element: <Outlet />,
    children: [{ path: '/instructor/runs/:runId/replay', element: <ReplayPage /> }],
  }], { initialEntries: [`/instructor/runs/${runId}/replay${returnTo}`] });
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows the initial bench and seeks across pages using the original snapshot sequence', async () => {
  const events: RunEvent[] = Array.from({ length: 22 }, (_, seq) => ({
    seq,
    eventType: 'control',
    payload: { id: 'beamV', value: seq, logicalTime_s: (seq + 1) / 4 },
  }));
  const seen: URLSearchParams[] = [];
  const fetcher = async (input: RequestInfo | URL) => {
    const { searchParams } = new URL(String(input), 'https://lab.local');
    const page = Number(searchParams.get('page'));
    const limit = Number(searchParams.get('limit'));
    seen.push(searchParams);
    return Response.json({
      run, page, limit, total: events.length, snapshotSeq: events.length - 1,
      initialView: page === 1 ? replayRun(config, seed, [], 0) : null,
      items: events.slice((page - 1) * limit, page * limit).map((event) => ({
        seq: event.seq, eventType: event.eventType, event,
        view: replayRun(config, seed, events.slice(0, event.seq + 1), 0),
      })),
    });
  };
  mount(fetcher, '?returnTo=%2Finstructor%3FcohortId%3Dcohort-1');
  expect(await screen.findByText('Initial state · 22 recorded events')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Instructor dashboard' }).getAttribute('href')).toBe('/instructor?cohortId=cohort-1');
  expect((screen.getByRole('button', { name: 'Previous event' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('No observations recorded.')).toBeTruthy();

  const selector = screen.getByRole('spinbutton', { name: 'Event number' });
  fireEvent.change(selector, { target: { value: '21' } });
  fireEvent.click(screen.getByRole('button', { name: 'Go to event' }));
  const region = screen.getByRole('region', { name: 'Replay position' });
  expect(await within(region).findByText(/Event 21 of 22 · Beam voltage · 20 V/)).toBeTruthy();
  expect(seen.map((search) => [search.get('page'), search.get('snapshotSeq')])).toEqual([['1', null], ['2', '21']]);
  expect(screen.getByRole('button', { name: 'Beam voltage · 20 V' }).getAttribute('aria-current')).toBe('step');
  fireEvent.click(screen.getByRole('button', { name: 'Next event' }));
  expect(within(region).getByText(/Event 22 of 22/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Next event' }) as HTMLButtonElement).disabled).toBe(true);
});

it('handles a run with no events and refuses an external dashboard return link', async () => {
  mount(async () => Response.json({ run, page: 1, limit: 20, total: 0, snapshotSeq: -1,
    initialView: replayRun(config, seed, [], 0), items: [] }), '?returnTo=https%3A%2F%2Fexample.org');
  expect(await screen.findByText('This run has no recorded events.')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Instructor dashboard' }).getAttribute('href')).toBe('/instructor');
  expect((screen.getByRole('button', { name: 'Next event' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole('spinbutton', { name: 'Event number' })).toBeNull();
});
