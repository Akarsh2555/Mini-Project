import { experimentIdSchema, type ExperimentId, type Grade, type RunView, type SubmitAnswers } from '@lab/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { ScopeSignal } from '../../cro';
import { experimentPath, labPath } from '../app/api';
import { safeReturnTo } from '../app/navigation';
import { NotFound } from '../app/Shell';
import { ApiRequestError, apiRequest } from '../sync/http';
import { runReportUrl, useRun, type LabRunController } from '../sync/useRun';
import { CutoffBench } from './CutoffBench';
import { PracticalBench } from './PracticalBench';
import { practicalScopeSignal } from './practical-view';
import { Scope } from './Scope';
import './lab-page.css';

function sourceMonitor(view: RunView) {
  if ('outputs' in view) return { current_mA: view.outputs.supplyCurrent_A * 1000, mode: view.outputs.klystronMode };
  const readings = view.readings;
  const current = Number(readings['beamCurrent_mA'] ?? Number(readings['beamCurrent_A'] ?? readings['current_A'] ?? 0) * 1000);
  const mode = readings['klystronMode'];
  return { current_mA: Number.isFinite(current) ? current : 0, mode: typeof mode === 'number' ? mode : null };
}

const noSignal: ScopeSignal = { ac_V: 0, dc_V: 0, amOn: false };
const sampleFor = (id: ExperimentId, view: RunView): ScopeSignal => {
  if ('outputs' in view) return {
    ac_V: view.outputs.acAmplitude_V, dc_V: view.outputs.dcLevel_V,
    amOn: view.controls['amOn'] === true,
  };
  return id === 'cutoff-frequency' ? noSignal : practicalScopeSignal(id, view);
};

function SavedGrade({ controller }: { controller: LabRunController }) {
  const { submission, submissionId } = controller;
  const report = useQuery({
    queryKey: ['submitted-grade', controller.run.userId, submissionId],
    queryFn: ({ signal }) => apiRequest<{ verification?: { grade: Grade } }>(
      `/submissions/${encodeURIComponent(submissionId ?? '')}/report`, { signal }),
    enabled: !!submissionId && !submission,
    staleTime: Infinity,
  });
  const grade = submission?.grade ?? report.data?.verification?.grade;
  if (!submissionId && !submission) return null;
  return <div className="react-lab-grade" role="status">
    {grade ? <><strong>Submitted</strong> <span className={`react-lab-grade-${grade}`}>Grade {grade}</span></>
      : report.isError ? 'The run is submitted. The grade could not be loaded.' : 'Loading the saved grade…'}
  </div>;
}

function LoadedBench({ controller }: { controller: LabRunController }) {
  const { configSnapshot, view, run, commit, clearPreview, preview, previewStore, status, message } = controller;
  const navigate = useNavigate();
  const wrapper = useRef<HTMLElement>(null);
  useEffect(() => {
    wrapper.current?.querySelector<HTMLElement>('h1[tabindex="-1"]')?.focus({ preventScroll: true });
  }, [run.id]);

  const readOnly = run.status !== 'active' || (status !== 'ready' && status !== 'saving');
  const pending = status === 'saving' || status === 'submitting' || status === 'resetting';
  const submit = (answers: SubmitAnswers) => { void controller.submit(answers); };
  const onReset = () => {
    void controller.reset().then((replacement) => {
      if (replacement) navigate(labPath(replacement.run.experimentId, replacement.run.id), { replace: true });
    });
  };
  const scope = <Scope store={previewStore} sample={(next) => sampleFor(run.experimentId, next)} monitor={sourceMonitor} />;
  const shared = { commit, preview, clearPreview, submit, pending, readOnly, scope, previewStore, onReset,
    reportUrl: runReportUrl(run.id) };
  const bench = configSnapshot.experimentId === 'cutoff-frequency'
    ? 'outputs' in view ? <CutoffBench config={configSnapshot} view={view} {...shared} /> : null
    : !('outputs' in view) ? <PracticalBench config={configSnapshot} view={view} {...shared} /> : null;

  return <main className="react-lab" ref={wrapper}>
    <div className="react-lab-toolbar">
      <Link to={experimentPath(run.experimentId)}>← Experiment overview</Link>
      <span>Seed <code>{run.seed}</code></span>
      <SavedGrade controller={controller} />
      {controller.submissionId && <Link to={`/reports/${encodeURIComponent(controller.submissionId)}`}>Open report</Link>}
    </div>
    <div className="react-lab-sync" data-sync-status={status} role="status" aria-live="polite">
      {message || (status === 'saving' ? 'Saving bench changes…' : status === 'submitting' ? 'Submitting for grading…'
        : status === 'resetting' ? 'Creating a fresh run…' : '')}
    </div>
    {status === 'error' && <div className="react-lab-notice">
      <button type="button" onClick={() => { void controller.retry(); }}>
        {controller.pendingCount > 0 ? 'Retry save' : 'Retry loading the saved bench'}
      </button>
    </div>}
    {!!controller.blockedActions.length && <div className="react-lab-notice">
      <button type="button" onClick={controller.discardBlocked}>Use saved bench and repeat the change</button>
    </div>}
    {run.status === 'archived' && run.replacementRunId && <p className="react-lab-notice">
      This run is archived. <Link to={labPath(run.experimentId, run.replacementRunId)}>Open the replacement run</Link>
    </p>}
    {bench ?? <p className="react-lab-notice" role="alert">The saved bench could not be opened for this experiment.</p>}
  </main>;
}

function RunRoute({ runId, experimentId }: { runId: string; experimentId: ExperimentId }) {
  const { pathname, search, hash } = useLocation();
  const { query, state } = useRun(runId);
  if (query.error instanceof ApiRequestError && query.error.status === 401) {
    const params = new URLSearchParams({ returnTo: safeReturnTo(pathname + search + hash) });
    return <Navigate replace to={`/login?${params}`} />;
  }
  if (query.error instanceof ApiRequestError && query.error.status === 404) return <NotFound />;
  if (query.isError) return <main className="app-page app-status-page">
    <h1 tabIndex={-1}>Could not open this bench</h1>
    <p role="alert">{query.error?.message ?? 'The run could not be loaded.'}</p>
    <button type="button" onClick={() => { void query.refetch(); }}>Try again</button>
    <Link className="app-button" to={experimentPath(experimentId)}>Experiment overview</Link>
  </main>;
  if (!state) return <main className="app-page app-status-page" aria-busy="true">
    <h1 tabIndex={-1}>Opening your bench</h1><p role="status">Loading saved readings and instrument settings…</p>
  </main>;
  if (state.run.experimentId !== experimentId) return <NotFound />;
  return <LoadedBench key={state.run.id} controller={state} />;
}

export default function LabPage() {
  const { experimentId, runId } = useParams();
  const selected = experimentIdSchema.safeParse(experimentId);
  if (!selected.success || !runId) return <NotFound />;
  return <RunRoute runId={runId} experimentId={selected.data} />;
}
