// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import RunHistoryPage from './RunHistoryPage';

const cutoff = { id: 'cutoff-frequency', title: 'WR-90 cutoff frequency' };
const activeRun = {
  id: '489ea483-e59f-49f1-859e-8a1a6ca2f2c0',
  experimentId: cutoff.id,
  status: 'active',
  profile: 'realistic',
  createdAt: '2026-12-01T10:10:00Z',
  updatedAt: '2026-12-01T12:10:00Z',
  submissionId: null,
};
const archivedRun = {
  ...activeRun, id: 'c4fe2136-0a64-45df-9af2-3bb015dac135', status: 'archived',
  submissionId: 'cd02c90c-40b1-4ea6-b65a-e58193f8f4f0',
};

function renderHistory(initial: string, nowExpired = false) {
  const fetcher = vi.fn(async (path: string) => {
    const { pathname, searchParams } = new URL(path, 'https://lab.test');
    if (pathname === '/api/v1/experiments') return Response.json({ items: [cutoff], page: 1, limit: 20, total: 1 });
    if (nowExpired) return Response.json({ error: { code: 'unauthenticated', message: 'Sign in' } }, { status: 401 });
    if (pathname !== '/api/v1/runs') throw new Error(`Unexpected request ${path}`);
    const page = Number(searchParams.get('page') ?? '1');
    if (searchParams.get('status') === 'archived') {
      return Response.json({ items: [archivedRun], page, limit: 12, total: 1 });
    }
    return Response.json({ items: [page === 1 ? activeRun : archivedRun], page, limit: 12, total: 13 });
  });
  vi.stubGlobal('fetch', fetcher);
  const queryClient = new QueryClient();
  const router = createMemoryRouter([
    { id: 'protected', path: '/runs', loader: () => ({ id: 'student' }), element: <RunHistoryPage /> },
    { path: '/login', element: <h1>Sign in</h1> },
  ], { initialEntries: [initial] });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, fetcher };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('paginates a filtered history and links resume, archived bench, and saved report', async () => {
  const { router, fetcher } = renderHistory('/runs?experimentId=cutoff-frequency');
  const resume = await screen.findByRole('link', { name: 'Resume bench' });
  expect(resume.getAttribute('href')).toBe(`/experiments/${cutoff.id}/lab/${activeRun.id}`);
  fireEvent.click(screen.getByRole('link', { name: 'Next page' }));
  const report = await screen.findByRole('link', { name: 'View report' });
  expect(report.getAttribute('href')).toBe(`/reports/${archivedRun.submissionId}`);
  expect(screen.getByRole('link', { name: 'View bench' }).getAttribute('href')).toBe(`/experiments/${cutoff.id}/lab/${archivedRun.id}`);
  expect(fetcher).toHaveBeenCalledWith('/api/v1/runs?experimentId=cutoff-frequency&page=2&limit=12', expect.anything());

  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'archived' } });
  await waitFor(() => expect(router.state.location.search).toBe('?experimentId=cutoff-frequency&status=archived'));
  expect(await screen.findByRole('link', { name: 'View report' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Previous page' })).toBeNull();
});

it('preserves the history filters in the sign-in redirect if the session expires', async () => {
  const { router } = renderHistory('/runs?status=submitted', true);
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
  expect(new URLSearchParams(router.state.location.search).get('returnTo')).toBe('/runs?status=submitted');
});
