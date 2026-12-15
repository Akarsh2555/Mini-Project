// @vitest-environment jsdom
import type { PublicUser } from '@lab/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import InstructorPage from './InstructorPage';

const cohort = { id: 'cohort-a', name: 'Morning Lab' };
const newCohort = { id: 'cohort-new', name: 'Evening Lab' };
const experiment = { id: 'cutoff-frequency', title: 'WR-90 cutoff frequency' };
const instructor: PublicUser = { id: 'instructor', name: 'Lab Instructor', email: 'instructor@example.test', role: 'instructor' };

function mount(path = '/instructor', role: PublicUser['role'] = 'instructor') {
  const cohorts = [cohort];
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    const { pathname, searchParams } = new URL(path, 'https://lab.local');
    const page = Number(searchParams.get('page') ?? '1');
    if (pathname === '/api/v1/experiments') return Response.json({ items: [experiment], page: 1, limit: 20, total: 1 });
    if (pathname === '/api/v1/instructor/cohorts') {
      if (options?.method === 'POST') {
        cohorts.unshift(newCohort);
        return Response.json(newCohort, { status: 201 });
      }
      return Response.json({ items: cohorts, page, limit: 10, total: cohorts.length });
    }
    if (pathname.includes('/cohorts/cohort-new/submissions')) {
      return Response.json({ items: [], page, limit: 10, total: 0,
        counts: { gold: 0, pass: 0, fail: 0 }, passRate: 0, hintFrequencies: [] });
    }
    if (pathname === '/api/v1/instructor/cohorts/cohort-a/submissions') {
      const filtered = searchParams.get('grade') === 'fail';
      const studentName = page === 2 ? 'Sam' : 'Asha';
      return Response.json({
        items: [{ id: 'submission', runId: 'recorded-run', userId: 'student', studentName,
          experimentId: experiment.id, grade: filtered ? 'fail' : 'gold', createdAt: '2026-12-16T04:00:00Z' }],
        page, limit: 10, total: filtered ? 5 : 25, passRate: filtered ? 0 : 0.8,
        counts: filtered ? { gold: 0, pass: 0, fail: 5 } : { gold: 7, pass: 13, fail: 5 },
        hintFrequencies: [{ code: 'minima-spacing', count: 2 }],
      });
    }
    return Response.json({ error: { message: 'Unexpected request' } }, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([
    { id: 'protected', loader: () => ({ ...instructor, role }), children: [{ path: '/instructor', element: <InstructorPage /> }] },
  ], { initialEntries: [path] });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  return { fetcher, router };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('displays cohort totals with filters, paginates submissions, and preserves the dashboard location on replay', async () => {
  const { fetcher, router } = mount('/instructor?cohortId=cohort-a&experimentId=cutoff-frequency');
  const replay = await screen.findByRole('link', { name: 'Replay run, WR-90 cutoff frequency, Asha' });
  expect(await screen.findByRole('heading', { name: 'Morning Lab submissions' })).toBeTruthy();
  expect(screen.getByText('80%')).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'Hint frequencies' })).getByText('minima spacing')).toBeTruthy();
  const replayUrl = new URL(replay.getAttribute('href') ?? '', 'https://lab.local');
  expect(replayUrl.pathname).toBe('/instructor/runs/recorded-run/replay');
  expect(replayUrl.searchParams.get('returnTo')).toBe('/instructor?cohortId=cohort-a&experimentId=cutoff-frequency');

  fireEvent.click(within(screen.getByRole('navigation', { name: 'Submission pages' })).getByRole('button', { name: 'Next' }));
  expect(await screen.findByRole('link', { name: 'Replay run, WR-90 cutoff frequency, Sam' })).toBeTruthy();
  expect(new URLSearchParams(router.state.location.search).get('page')).toBe('2');
  fireEvent.change(screen.getByLabelText('Grade'), { target: { value: 'fail' } });
  await waitFor(() => expect(fetcher.mock.calls.some(([path]) =>
    path.includes('page=1') && path.includes('experimentId=cutoff-frequency') && path.includes('grade=fail'))).toBe(true));
  expect(await screen.findByText('0%')).toBeTruthy();
  expect(new URLSearchParams(router.state.location.search).has('page')).toBe(false);
});

it('creates a cohort, selects it, and shows the empty submissions state', async () => {
  const { fetcher } = mount();
  await screen.findByRole('button', { name: cohort.name });
  fireEvent.change(screen.getByLabelText('Cohort name'), { target: { value: ' Evening Lab ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create cohort' }));
  expect(await screen.findByRole('heading', { name: 'Evening Lab submissions' })).toBeTruthy();
  expect(await screen.findByText('No submissions match these filters.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Evening Lab' }).getAttribute('aria-pressed')).toBe('true');
  const creation = fetcher.mock.calls.find(([, options]) => options?.method === 'POST');
  expect(creation?.[0]).toBe('/api/v1/instructor/cohorts');
  expect(JSON.parse(String(creation?.[1]?.body))).toEqual({ name: 'Evening Lab' });
});

it('keeps the instructor fetches disabled for a student session', async () => {
  const { fetcher } = mount('/instructor', 'student');
  expect(await screen.findByRole('heading', { name: 'Instructor access required' })).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});
