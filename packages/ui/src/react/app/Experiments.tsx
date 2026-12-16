import type { ExperimentDetails, ExperimentSummary, PageResponse, PublicUser, RunConfigSnapshot } from '@lab/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link, useLoaderData, useNavigate, useRouteLoaderData } from 'react-router-dom';
import { activeRunsQuery, cohortMembershipsQuery, createRun, experimentPath, labPath } from './api';
import { messageFor } from './Shell';

export function ExperimentCatalogue() {
  const { items } = useLoaderData() as PageResponse<ExperimentSummary>;
  return <main className="app-page app-catalogue">
    <header className="app-page-heading">
      <h1 tabIndex={-1}>Experiments</h1>
      <p>Choose an experiment to open its bench and procedure.</p>
    </header>
    <ExperimentCards items={items} />
    {!items.length && <p role="status">No experiments are available.</p>}
  </main>;
}

export function ExperimentCards({ items, titleTag: Title = 'h2' }: {
  items: readonly ExperimentSummary[];
  titleTag?: 'h2' | 'h3';
}) {
  return <ul className="app-experiment-list">
    {items.map(({ id, title, description, manualPages }) => <li key={id}>
      <Link className="app-experiment-card" to={experimentPath(id)} data-experiment={id}>
        <Title>{title}</Title>
        <p>{description}</p>
        {manualPages && <small>NV9004 manual, pages {manualPages}</small>}
        <span className="app-experiment-link">Open experiment <span aria-hidden="true">→</span></span>
      </Link>
    </li>)}
  </ul>;
}

export function ExperimentOverview() {
  const experiment = useLoaderData() as ExperimentDetails;
  return <OverviewContent key={experiment.id} experiment={experiment} />;
}

const profiles: Record<RunConfigSnapshot['profile'], string> = { realistic: 'Realistic', ideal: 'Ideal' };

function OverviewContent({ experiment }: { experiment: ExperimentDetails }) {
  const user = useRouteLoaderData('protected') as PublicUser;
  const [profile, setProfile] = useState(experiment.config.profile);
  const [cohortId, setCohortId] = useState('');
  const profileId = useId();
  const cohortFieldId = useId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const query = activeRunsQuery(experiment.id, user.id);
  const activeRuns = useQuery(query);
  const memberships = useQuery({ ...cohortMembershipsQuery(user.id), enabled: user.role === 'student' });
  const begin = useMutation({
    mutationFn: () => createRun(experiment.id, profile, cohortId),
    onSuccess: ({ run }) => {
      void queryClient.invalidateQueries({ queryKey: query.queryKey });
      navigate(labPath(experiment.id, run.id));
    },
  });

  return <main className="app-page app-overview">
    <Link to="/experiments" className="app-back-link"><span aria-hidden="true">←</span> All experiments</Link>
    <header className="app-page-heading">
      <h1 tabIndex={-1}>{experiment.title}</h1>
      <p>{experiment.description}</p>
    </header>
    <div className="app-overview-grid">
      <section aria-labelledby="overview-theory">
        <h2 id="overview-theory">Theory</h2>
        <p>{experiment.theory}</p>
        <h2>Procedure</h2>
        <ol>{experiment.procedure.map((step) => <li key={step}>{step}</li>)}</ol>
        <h2>Expected observations</h2>
        <ul>{experiment.observations.map((observation) => <li key={observation}>{observation}</li>)}</ul>
      </section>
      <aside aria-labelledby="overview-session" className="app-run-card">
        <h2 id="overview-session">Lab session</h2>
        <form className="app-form" onSubmit={(event) => { event.preventDefault(); begin.mutate(); }}>
          {experiment.profiles.length > 1 && <label htmlFor={profileId}>Simulation profile
            <select id={profileId} value={profile} onChange={(event) =>
              setProfile(event.target.value === 'ideal' ? 'ideal' : 'realistic')}>
              {experiment.profiles.map((option) => <option key={option} value={option}>{profiles[option]}</option>)}
            </select>
          </label>}
          {!!memberships.data?.length && <label htmlFor={cohortFieldId}>Cohort
            <select id={cohortFieldId} value={cohortId} onChange={(event) => setCohortId(event.target.value)}>
              <option value="">Independent run</option>
              {memberships.data.map((cohort) => <option key={cohort.id} value={cohort.id}>{cohort.name}</option>)}
            </select>
          </label>}
          {memberships.isError && <p role="status">Cohort memberships could not be loaded.{' '}
            <button type="button" onClick={() => { void memberships.refetch(); }}>Retry</button></p>}
          {begin.isError && <p role="alert" className="app-form-error">{messageFor(begin.error)}</p>}
          <button type="submit" className="app-button app-button-primary" disabled={begin.isPending}>
            {begin.isPending ? 'Opening bench…' : 'Start new run'}
          </button>
        </form>
        {activeRuns.isPending && <p role="status">Checking for saved runs…</p>}
        {activeRuns.isError && <p role="status">Saved runs could not be loaded.{' '}
          <button type="button" onClick={() => { void activeRuns.refetch(); }}>Retry</button></p>}
        {activeRuns.data && activeRuns.data.items.length > 0 &&
          <ul className="app-run-list" aria-label="Saved runs">
            {activeRuns.data.items.map((run, index) => <li key={run.id}>
              <Link className="app-button" to={labPath(experiment.id, run.id)}>{index === 0 ? 'Resume latest run' : 'Resume run'}</Link>
              <small>{profiles[run.profile]} · <time dateTime={run.updatedAt}>{new Date(run.updatedAt).toLocaleString()}</time></small>
            </li>)}
          </ul>}
      </aside>
    </div>
  </main>;
}
