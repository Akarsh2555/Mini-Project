import { getExperiment, type PageResponse, type PublicUser, type ReplayFrame, type RunMetadata, type RunView } from '@lab/contracts';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useParams, useRouteLoaderData, useSearchParams } from 'react-router-dom';
import { ApiRequestError, apiRequest } from '../sync/http';
import { ReplaySnapshot, describeEvent } from './ReplaySnapshot';
import './replay.css';

interface ReplayPageData extends PageResponse<ReplayFrame> {
  initialView: RunView | null;
  snapshotSeq: number;
  run: RunMetadata;
}

const framesPerPage = 20;

function replayPath(runId: string, page: number, snapshotSeq?: number) {
  const search = new URLSearchParams({ page: String(page), limit: String(framesPerPage) });
  if (snapshotSeq !== undefined) search.set('snapshotSeq', String(snapshotSeq));
  return `/instructor/runs/${encodeURIComponent(runId)}/replay?${search}`;
}

function errorMessage(error: Error): string {
  if (error instanceof ApiRequestError && error.status === 403) return 'This run belongs to a cohort you do not teach.';
  if (error instanceof ApiRequestError && error.status === 404) return 'This run could not be found.';
  return error.message;
}

function instructorPath(returnTo: string | null): string {
  if (!returnTo?.startsWith('/instructor?') || /[\\\u0000-\u001f]/u.test(returnTo)) return '/instructor';
  const url = new URL(returnTo, 'https://lab.local');
  return url.origin === 'https://lab.local' && url.pathname === '/instructor'
    ? url.pathname + url.search : '/instructor';
}

function ReplayTimeline({ selection, instructorId }: { selection: ReplayPageData; instructorId: string }) {
  const [position, setPosition] = useState(0);
  const [jump, setJump] = useState<string | null>(null);
  const { run, snapshotSeq, total, initialView } = selection;
  const page = Math.max(1, Math.ceil(position / framesPerPage));
  const laterPage = useQuery({
    queryKey: ['instructor', 'replay', instructorId, run.id, snapshotSeq, page],
    queryFn: async ({ signal }) => {
      const response = await apiRequest<ReplayPageData>(replayPath(run.id, page, snapshotSeq), { signal });
      if (response.snapshotSeq !== snapshotSeq) throw new Error('The replay page did not match this run snapshot.');
      return response;
    },
    enabled: page > 1,
    staleTime: Infinity,
    retry: false,
  });
  const loaded = page === 1 ? selection : laterPage.data;
  const frame = loaded?.items.find((item) => item.seq + 1 === position);
  const view = position === 0 ? initialView : frame?.view;
  const experiment = useMemo(() => getExperiment(run.experimentId), [run.experimentId]);
  const select = (value: number) => {
    setPosition(value);
    setJump(null);
  };
  function jumpTo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = jump !== '' ? Number(jump ?? position) : NaN;
    if (Number.isInteger(value) && value >= 0 && value <= total) select(value);
  }

  return <>
    <div className="replay-run-meta">
      <p><strong>{experiment.title}</strong></p>
      <p>Student ID <code>{run.userId}</code></p>
      <p>Run ID <code>{run.id}</code> · {run.status}</p>
      <p>Seed <code>{run.seed}</code> · {run.profile} profile · Engine {run.engineVersion}</p>
    </div>
    <section className="replay-controls" aria-label="Replay position">
      <p role="status" aria-live="polite">
        {position === 0 ? `Initial state · ${total} recorded ${total === 1 ? 'event' : 'events'}`
          : `Event ${position} of ${total}${frame ? ` · ${describeEvent(experiment, frame)}` : ''}`}
      </p>
      <div className="replay-transport">
        <button type="button" onClick={() => select(0)} disabled={position === 0}>Initial state</button>
        <button type="button" onClick={() => select(position - 1)} disabled={position === 0}>Previous event</button>
        <button type="button" onClick={() => select(position + 1)} disabled={position === total}>Next event</button>
        <button type="button" onClick={() => select(total)} disabled={position === total}>Last event</button>
      </div>
      {total > 0 && <form onSubmit={jumpTo} className="replay-jump">
        <label>Event number <input type="number" min={0} max={total} required step={1} value={jump ?? position}
          onChange={(event) => setJump(event.currentTarget.value)} /></label>
        <button type="submit">Go to event</button>
      </form>}
    </section>
    {total === 0 && <p>This run has no recorded events.</p>}
    <div className="replay-layout">
      {view && <ReplaySnapshot experiment={experiment} view={view} />}
      {total > 0 && <section className="replay-event-list" aria-labelledby="replay-events-heading">
        <h2 id="replay-events-heading">Event log</h2>
        {loaded && <ol start={(page - 1) * framesPerPage + 1}>
          {loaded.items.map((item) => <li key={item.seq}>
            <button type="button" onClick={() => select(item.seq + 1)} aria-current={position === item.seq + 1 ? 'step' : undefined}>
              {describeEvent(experiment, item)}
            </button>
          </li>)}
        </ol>}
        {page > 1 && laterPage.isPending && <p role="status">Loading event page…</p>}
        {page > 1 && laterPage.isError && <div>
          <p role="alert">{errorMessage(laterPage.error)}</p>
          <button type="button" onClick={() => void laterPage.refetch()}>Retry event page</button>
        </div>}
      </section>}
    </div>
  </>;
}

export default function ReplayPage() {
  const { runId = '' } = useParams();
  const instructor = useRouteLoaderData('protected') as PublicUser;
  const [params] = useSearchParams();
  const snapshot = useQuery({
    queryKey: ['instructor', 'replay', instructor.id, runId, 'latest'],
    queryFn: ({ signal }) => apiRequest<ReplayPageData>(replayPath(runId, 1), { signal }),
    enabled: runId.length > 0,
    staleTime: Infinity,
    refetchOnReconnect: false,
    retry: false,
  });

  return <main className="app-page replay-page">
    <Link className="app-back-link" to={instructorPath(params.get('returnTo'))}>Instructor dashboard</Link>
    <header className="app-page-heading">
      <h1 tabIndex={-1}>Run replay</h1>
      <p>Step through the recorded instrument settings and observations.</p>
    </header>
    {snapshot.isPending && <p role="status">Loading replay…</p>}
    {snapshot.isError && <div>
      <p role="alert">{errorMessage(snapshot.error)}</p>
      <button type="button" onClick={() => void snapshot.refetch()}>Retry replay</button>
    </div>}
    {snapshot.data && !snapshot.isError && <>
      <button type="button" disabled={snapshot.isFetching} onClick={() => void snapshot.refetch()}>
        {snapshot.isFetching ? 'Checking the run…' : 'Load latest events'}
      </button>
      <ReplayTimeline key={`${instructor.id}:${runId}:${snapshot.data.snapshotSeq}`} selection={snapshot.data} instructorId={instructor.id} />
    </>}
  </main>;
}
