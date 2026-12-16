// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { safeReturnTo } from './navigation';
import { createLabRoutes } from './router';

vi.mock('../lab/LabPage', () => ({ default: () => <main><h1>Experiment bench</h1></main> }));
vi.mock('../reports/ReportPage', () => ({ default: () => <main><h1>Saved experiment report</h1></main> }));

const experiment = {
  id: 'cutoff-frequency',
  title: 'WR-90 cutoff frequency',
  description: 'Measure guide wavelength and estimate cutoff frequency.',
  theory: 'Adjacent minima are separated by half the guide wavelength.',
  procedure: ['Assemble the slotted-line bench.', 'Tune the source.'],
  observations: ['The wavemeter absorbs at resonance.'],
  profiles: ['realistic', 'ideal'],
  config: { profile: 'realistic' },
  controls: [],
};
const run = {
  id: '7d516a2b-39c5-47df-939c-7bda77178076',
  profile: 'realistic',
  updatedAt: '2026-12-15T12:00:00Z',
};
const cohort = { id: 'ba663185-1649-4a01-8947-fee72ba94f48', name: 'Microwave Engineering' };
const cataloguePath = '/experiments/cutoff-frequency';
const benchPath = `${cataloguePath}/lab/${run.id}`;

function mount(path: string, startSignedIn: boolean) {
  let signedIn = startSignedIn;
  const user = { id: '1', name: 'Lab student', role: 'student', email: 'student@example.test' };
  const fetcher = vi.fn(async (path: string, options?: RequestInit) => {
    const { pathname } = new URL(path, 'https://lab.local');
    const method = options?.method ?? 'GET';
    if (pathname === '/api/v1/auth/me') {
      return signedIn ? Response.json({ user }) :
        Response.json({ error: { code: 'unauthenticated', message: 'Sign in.' } }, { status: 401 });
    }
    if (pathname === '/api/v1/auth/login' || pathname === '/api/v1/auth/register') {
      signedIn = true;
      return Response.json({ user }, { status: pathname.endsWith('/register') ? 201 : 200 });
    }
    if (pathname === '/api/v1/auth/logout') {
      signedIn = false;
      return new Response(null, { status: 204 });
    }
    if (pathname === '/api/v1/experiments') return Response.json({ items: [experiment], total: 1, page: 1, limit: 20 });
    if (pathname === '/api/v1' + cataloguePath) return Response.json(experiment);
    if (pathname === '/api/v1/cohorts') return Response.json({ items: [cohort], page: 1, limit: 100, total: 1 });
    if (pathname === '/api/v1/runs' && method === 'GET') return Response.json({ items: [run], page: 1, limit: 5, total: 1 });
    if (pathname === '/api/v1/runs' && method === 'POST') return Response.json({ run }, { status: 201 });
    return Response.json({ error: { code: 'not_found', message: 'Not found.' } }, { status: 404 });
  });
  vi.stubGlobal('fetch', fetcher);
  const queryClient = new QueryClient();
  const router = createMemoryRouter(createLabRoutes(queryClient), { initialEntries: [path] });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, fetcher, queryClient };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('React shell', () => {
  it('opens the public homepage and sends an unauthenticated visitor to sign in from the catalogue link', async () => {
    const { router } = mount('/', false);
    expect(await screen.findByRole('heading', { name: 'Microwave Engineering Virtual Lab' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Register' }).getAttribute('href')).toBe('/register');
    fireEvent.click(screen.getByRole('link', { name: 'Explore experiments' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(new URLSearchParams(router.state.location.search).get('returnTo')).toBe('/experiments');
  });

  it('authenticates a protected deep link and returns to the original location', async () => {
    const target = benchPath + '?lesson=minima';
    const { router, fetcher } = mount(target, false);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/login');
    expect(new URLSearchParams(router.state.location.search).get('returnTo')).toBe(target);

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'student@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'example password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Experiment bench' })).toBeTruthy();
    expect(router.state.location.pathname + router.state.location.search).toBe(target);
    const login = fetcher.mock.calls.find(([path]) => path === '/api/v1/auth/login');
    expect(login?.[1]?.method).toBe('POST');
    expect(new Headers(login?.[1]?.headers).get('X-Lab-CSRF')).toBe('1');
  });

  it('keeps the original experiment when the user creates an account', async () => {
    const { router, fetcher } = mount(cataloguePath, false);
    fireEvent.click(await screen.findByRole('link', { name: 'Register' }));
    expect(await screen.findByRole('heading', { name: 'Create your account' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: 'Lab student' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'student@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'example password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('heading', { name: experiment.title })).toBeTruthy();
    expect(router.state.location.pathname).toBe(cataloguePath);
    expect(fetcher.mock.calls.some(([path]) => path === '/api/v1/auth/register')).toBe(true);
  });

  it('lists experiments then opens a run with the selected profile and cohort', async () => {
    const { router, fetcher } = mount('/experiments', true);
    fireEvent.click(await screen.findByRole('link', { name: new RegExp(experiment.title) }));
    expect((await screen.findByRole('link', { name: 'Resume latest run' })).getAttribute('href')).toBe(benchPath);
    fireEvent.change(screen.getByLabelText('Simulation profile'), { target: { value: 'ideal' } });
    fireEvent.change(await screen.findByLabelText('Cohort'), { target: { value: cohort.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Start new run' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(benchPath));
    const create = fetcher.mock.calls.find(([path, options]) => path === '/api/v1/runs' && options?.method === 'POST');
    expect(JSON.parse(String(create?.[1]?.body))).toEqual({ experimentId: experiment.id, profile: 'ideal', cohortId: cohort.id });
  });

  it('returns to a saved report after login and protects instructor replay links', async () => {
    const destination = `/reports/${run.id}?from=history`;
    const { router, fetcher } = mount(destination, false);
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(new URLSearchParams(router.state.location.search).get('returnTo')).toBe(destination);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'student@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'example password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Saved experiment report' });
    await router.navigate(`/instructor/runs/${run.id}/replay`);
    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeTruthy();
    expect(fetcher.mock.calls.some(([path]) => path.startsWith('/api/v1/instructor'))).toBe(false);
  });

  it('reports missing experiment routes and rejects unsafe return URLs', async () => {
    mount('/experiments/missing-experiment', true);
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(safeReturnTo('//outside.example')).toBe('/experiments');
    expect(safeReturnTo('/\\outside.example')).toBe('/experiments');
    expect(safeReturnTo('/register')).toBe('/experiments');
    expect(safeReturnTo(benchPath + '?lesson=minima#readouts')).toBe(benchPath + '?lesson=minima#readouts');
  });

  it('signs out and removes session data from the shared query cache', async () => {
    const { router, queryClient } = mount('/experiments', true);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/login');
    expect(queryClient.getQueryData(['auth', 'me'])).toBeUndefined();
  });
});
