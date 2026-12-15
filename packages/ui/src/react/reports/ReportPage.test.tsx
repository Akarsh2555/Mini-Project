// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import ReportPage from './ReportPage';
import type { CutoffReport, PracticalReport } from './report-model';

const submissionId = '07e25363-af53-4cba-a206-30a105d747c2';
const runId = '63ebcaef-3d6b-48b9-8777-1256b0d26763';
const header = { runId, seed: '42', profile: 'realistic', engineVersion: 'v1', logHash: 'abcd', events: 12 };

function mount(body: CutoffReport | PracticalReport | { error: { code: string; message: string } }, status = 200) {
  const fetcher = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient();
  render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[`/reports/${submissionId}`]}>
      <Routes><Route path="/reports/:submissionId" element={<ReportPage />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>);
  return fetcher;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('links the saved bench and CSV and shows engine-derived cutoff plots, checks, and uncertainty', async () => {
  const fetcher = mount({
    header: { ...header, experimentId: 'cutoff-frequency' },
    observations: {
      readings: [{ x_mm: 4, reading_V: 0.002, t: 2 }],
      frequency: [{ t: 1, drum_mm: 2, f_user_Hz: 8.31e9, dip_dB: 4 }],
      minima: [],
    },
    calculations: { f_Hz: 8.31e9, fc_Hz: 6.56e9, lambda0_m: 0.036, lambdaG_m: 0.06, lambdaC_m: 0.0457 },
    curve: [{ x: 2, v: 0 }, { x: 4, v: 0.2 }],
    uncertainty: { uF_rel: 0.002, uLambdaG_rel: 0.01, uFc_rel: 0.0125 },
    verification: { grade: 'gold', hints: [], checks: [
      { id: 'frequency', user: 8.31e9, truth: 8.32e9, relErr: -0.0012, goldBand: 0.006, passBand: 0.02, status: 'gold' },
    ] },
  });
  expect(await screen.findByRole('heading', { name: 'WR-90 cutoff frequency report' })).toBeTruthy();
  expect(fetcher).toHaveBeenCalledWith(`/api/v1/submissions/${submissionId}/report`, expect.anything());
  expect(screen.getByRole('link', { name: 'Download CSV' }).getAttribute('href')).toBe(`/api/v1/submissions/${submissionId}/report?format=csv`);
  expect(screen.getByRole('link', { name: 'View bench' }).getAttribute('href')).toBe(`/experiments/cutoff-frequency/lab/${runId}`);
  expect(screen.getByRole('img', { name: 'Modeled standing wave' })).toBeTruthy();
  expect(screen.getByRole('img', { name: 'Recorded detector readings' })).toBeTruthy();
  expect(within(screen.getByRole('table', { name: 'Relative standard uncertainty' })).getByText('1.25 %')).toBeTruthy();
  expect(within(screen.getByRole('table', { name: 'Submitted answers' })).getByText('8.31 GHz')).toBeTruthy();
});

it('shows a practical trace captured during the measurement', async () => {
  mount({
    header: { ...header, experimentId: 'klystron-tuning' },
    observations: [{ key: 'cw-peak', values: {}, readings: { sourcePower_mW: 5 } }],
    calculations: { peakPower_mW: 5 },
    readings: { sweep_V: [-219, -209], sweep_mW: [999, 999] },
    captureTraces: { 'cw-peak': { sweep_V: [-220, -210], sweep_mW: [4, 5] } },
    verification: { grade: 'pass', hints: [], checks: [] },
  });
  expect(await screen.findByRole('heading', { name: /Reflex klystron.*report/ })).toBeTruthy();
  expect(screen.getByRole('img', { name: 'Find the CW power peak' })).toBeTruthy();
  expect(screen.queryByRole('img', { name: /Final bench/ })).toBeNull();
  expect(screen.getByRole('table', { name: 'CW peak' })).toBeTruthy();
});
