import { experimentIdSchema, type ExperimentId, type PageResponse, type PublicUser, type RunListEntry } from '@lab/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useRouteLoaderData, useSearchParams } from 'react-router-dom';
import { catalogueQuery, labPath } from '../app/api';
import { ApiRequestError, apiRequest } from '../sync/http';
import './history.css';

const statusLabels = { active: 'Active', submitted: 'Submitted', archived: 'Archived' } as const;
type RunStatus = keyof typeof statusLabels;
const profileLabels = { ideal: 'Ideal', realistic: 'Realistic' } as const;
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const pageSize = 12;
const readStatus = (value: string | null): RunStatus | undefined =>
  value === 'active' || value === 'submitted' || value === 'archived' ? value : undefined;

function historyFilters(search: URLSearchParams) {
  const selected = experimentIdSchema.safeParse(search.get('experimentId'));
  const page = Number(search.get('page'));
  return {
    experimentId: selected.success ? selected.data : undefined,
    status: readStatus(search.get('status')),
    page: Number.isInteger(page) && page >= 1 && page <= 1_000_000 ? page : 1,
  };
}

function historySearch(page: number, experimentId?: ExperimentId, status?: RunStatus): URLSearchParams {
  const search = new URLSearchParams();
  if (experimentId) search.set('experimentId', experimentId);
  if (status) search.set('status', status);
  if (page > 1) search.set('page', String(page));
  return search;
}

function RunItem({ run, title }: { run: RunListEntry; title: string }) {
  const { id, experimentId, status, profile, createdAt, updatedAt, submissionId } = run;
  return <li className="app-history-run">
    <article aria-labelledby={`title-${id}`}>
      <div className="app-history-run-title">
        <h2 id={`title-${id}`}>{title}</h2>
        <span className="app-history-state" data-status={status}>{statusLabels[status]}</span>
      </div>
      <dl className="app-history-run-meta">
        <div><dt>Started</dt><dd><time dateTime={createdAt}>{dateTime.format(new Date(createdAt))}</time></dd></div>
        <div><dt>Updated</dt><dd><time dateTime={updatedAt}>{dateTime.format(new Date(updatedAt))}</time></dd></div>
        <div><dt>Profile</dt><dd>{profileLabels[profile]}</dd></div>
      </dl>
      <div className="app-history-actions">
        <Link className="app-button" to={labPath(experimentId, id)}>{status === 'active' ? 'Resume bench' : 'View bench'}</Link>
        {submissionId && <Link className="app-button app-button-primary" to={`/reports/${encodeURIComponent(submissionId)}`}>View report</Link>}
      </div>
    </article>
  </li>;
}

export default function RunHistoryPage() {
  const user = useRouteLoaderData('protected') as PublicUser;
  const [search, setSearch] = useSearchParams();
  const { experimentId, status, page } = historyFilters(search);
  const catalogue = useQuery(catalogueQuery);
  const query = useQuery({
    queryKey: ['run-history', user.id, { experimentId, status, page }],
    queryFn: ({ signal }) => {
      const parameters = historySearch(page, experimentId, status);
      parameters.set('limit', String(pageSize));
      return apiRequest<PageResponse<RunListEntry>>(`/runs?${parameters}`, { signal });
    },
    staleTime: 0,
    retry: false,
  });
  if (query.error instanceof ApiRequestError && query.error.status === 401) {
    const returnTo = `/runs${search.size ? `?${search}` : ''}`;
    return <Navigate replace to={`/login?${new URLSearchParams({ returnTo })}`} />;
  }

  const titles = new Map(catalogue.data?.items.map(({ id, title }) => [id, title]));
  const labelFor = (id: ExperimentId) => titles.get(id) ?? id.replaceAll('-', ' ');
  const hasFilters = experimentId !== undefined || status !== undefined;
  const lastPage = Math.ceil((query.data?.total ?? 0) / (query.data?.limit ?? pageSize));

  return <main className="app-page app-history">
    <header className="app-page-heading"><h1 tabIndex={-1}>Run history</h1></header>
    <section className="app-history-filters app-form" aria-label="Filter runs">
      <label>Experiment
        <select value={experimentId ?? ''} onChange={(event) => {
          const selected = experimentIdSchema.safeParse(event.currentTarget.value);
          setSearch(historySearch(1, selected.success ? selected.data : undefined, status));
        }}>
          <option value="">All experiments</option>
          {experimentIdSchema.options.map((id) => <option key={id} value={id}>{labelFor(id)}</option>)}
        </select>
      </label>
      <label>Status
        <select value={status ?? ''} onChange={(event) => {
          setSearch(historySearch(1, experimentId, readStatus(event.currentTarget.value)));
        }}>
          <option value="">All statuses</option>
          {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </section>
    {query.isPending && <p role="status">Loading runs…</p>}
    {query.isError && <p role="alert">
      {query.error instanceof Error ? query.error.message : 'Run history could not be loaded.'}{' '}
      <button type="button" className="app-button" onClick={() => { void query.refetch(); }}>Retry</button>
    </p>}
    {query.data && !query.data.total && <p>
      {hasFilters ? 'No runs match these filters.' : 'You have no saved runs yet.'}{' '}
      {hasFilters ? <Link to="/runs">Clear filters</Link> : <Link to="/experiments">Choose an experiment</Link>}
    </p>}
    {query.data && query.data.total > 0 && query.data.items.length === 0 &&
      <p>No runs on this page. <Link to={{ search: historySearch(1, experimentId, status).toString() }}>First page</Link></p>}
    {!!query.data?.items.length &&
      <ul className="app-history-list" aria-label="Saved runs">
        {query.data.items.map((run) => <RunItem key={run.id} run={run} title={labelFor(run.experimentId)} />)}
      </ul>}
    {!!query.data?.items.length && lastPage > 1 &&
      <nav className="app-history-pagination" aria-label="Run history pages">
        {page > 1 &&
          <Link className="app-button" to={{ search: historySearch(page - 1, experimentId, status).toString() }}>Previous page</Link>}
        <span role="status">Page {page} of {lastPage}</span>
        {page < lastPage &&
          <Link className="app-button" to={{ search: historySearch(page + 1, experimentId, status).toString() }}>Next page</Link>}
      </nav>}
  </main>;
}
