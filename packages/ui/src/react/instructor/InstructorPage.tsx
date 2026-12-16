import { experimentIdSchema, gradeSchema, type ExperimentId, type Grade, type PageResponse, type PublicUser } from '@lab/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Link, useRouteLoaderData, useSearchParams } from 'react-router-dom';
import { catalogueQuery } from '../app/api';
import { messageFor } from '../app/Shell';
import { apiRequest } from '../sync/http';
import './instructor.css';

interface Cohort {
  id: string;
  name: string;
}

interface Submission {
  id: string;
  runId: string;
  userId: string;
  studentName?: string | null;
  experimentId: ExperimentId;
  grade: Grade;
  createdAt: string;
}

interface SubmissionsPage extends PageResponse<Submission> {
  counts: Record<Grade, number>;
  passRate: number;
  hintFrequencies: readonly { code: string; count: number }[];
}

const gradeLabels: Record<Grade, string> = { gold: 'Gold', pass: 'Pass', fail: 'Fail' };
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const percentage = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const pageSize = 10;

function pageNumber(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= 1_000_000 ? page : 1;
}

function Pagination({ label, data, onChange }: {
  label: string;
  data: PageResponse<unknown>;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  if (pages === 1 && data.page === 1) return null;
  return <nav className="instructor-pagination" aria-label={label}>
    <button type="button" className="app-button" disabled={data.page <= 1} onClick={() => onChange(data.page - 1)}>Previous</button>
    <p role="status">Page {data.page} of {pages}</p>
    <button type="button" className="app-button" disabled={data.page >= pages} onClick={() => onChange(data.page + 1)}>Next</button>
  </nav>;
}

function QueryError({ message, retry }: { message: string; retry: () => void }) {
  return <div className="instructor-query-error">
    <p role="alert" className="app-form-error">{message}</p>
    <button type="button" className="app-button" onClick={retry}>Try again</button>
  </div>;
}

function CohortSummary({ results }: { results: SubmissionsPage }) {
  return <>
    <dl className="instructor-summary">
      <div><dt>Submissions</dt><dd>{results.total}</dd></div>
      <div><dt>Pass rate</dt><dd>{results.total ? percentage.format(results.passRate) : '—'}</dd></div>
      {gradeSchema.options.map(grade => <div key={grade}><dt>{gradeLabels[grade]}</dt><dd>{results.counts[grade]}</dd></div>)}
    </dl>
    <section className="instructor-hints" aria-label="Hint frequencies">
      <h3>Hint frequencies</h3>
      {results.hintFrequencies.length ? <dl>
        {results.hintFrequencies.map(({ code, count }) => <div key={code}>
          <dt>{code.replaceAll('-', ' ')}</dt><dd>{count}</dd>
        </div>)}
      </dl> : <p>No hints for these submissions.</p>}
    </section>
  </>;
}

export default function InstructorPage() {
  const user = useRouteLoaderData('protected') as PublicUser | undefined;
  const [search, setSearch] = useSearchParams();
  const [name, setName] = useState('');
  const cohortHeading = useRef<HTMLHeadingElement>(null);
  const submissionHeading = useRef<HTMLHeadingElement>(null);
  const formId = useId();
  const queryClient = useQueryClient();
  const cohortPage = pageNumber(search.get('cohortsPage'));
  const submissionPage = pageNumber(search.get('page'));
  const parsedExperiment = experimentIdSchema.safeParse(search.get('experimentId'));
  const parsedGrade = gradeSchema.safeParse(search.get('grade'));
  const experimentId = parsedExperiment.success ? parsedExperiment.data : '';
  const grade = parsedGrade.success ? parsedGrade.data : '';
  const role = user?.role;

  function update(patch: Record<string, string | number | undefined>) {
    const next = new URLSearchParams(search);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    setSearch(next);
  }

  const cohortKey = ['instructor-cohorts', user?.id] as const;
  const cohorts = useQuery({
    enabled: role === 'instructor',
    queryKey: [...cohortKey, cohortPage],
    queryFn: ({ signal }) => apiRequest<PageResponse<Cohort>>(`/instructor/cohorts?page=${cohortPage}&limit=${pageSize}`, { signal }),
    retry: false,
  });
  const selectedId = search.get('cohortId') || cohorts.data?.items[0]?.id;
  const selected = cohorts.data?.items.find(cohort => cohort.id === selectedId);
  const submissions = useQuery({
    enabled: role === 'instructor' && !!selectedId,
    queryKey: ['instructor-submissions', user?.id, selectedId, experimentId, grade, submissionPage],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ page: String(submissionPage), limit: String(pageSize) });
      if (experimentId) params.set('experimentId', experimentId);
      if (grade) params.set('grade', grade);
      return apiRequest<SubmissionsPage>(`/instructor/cohorts/${encodeURIComponent(selectedId ?? '')}/submissions?${params}`, { signal });
    },
    retry: false,
  });
  const experiments = useQuery({ ...catalogueQuery, enabled: role === 'instructor' });
  const titles = new Map(experiments.data?.items.map(experiment => [experiment.id, experiment.title]));
  const create = useMutation({
    mutationFn: (newName: string) => apiRequest<Cohort>('/instructor/cohorts', { method: 'POST', body: { name: newName } }),
    onSuccess: async cohort => {
      setName('');
      update({ cohortId: cohort.id, cohortsPage: undefined, page: undefined, experimentId: undefined, grade: undefined });
      await queryClient.invalidateQueries({ queryKey: cohortKey });
    },
  });

  function createCohort(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim() && !create.isPending) create.mutate(name.trim());
  }

  function replayPath(runId: string) {
    const replay = `/instructor/runs/${encodeURIComponent(runId)}/replay`;
    const returnSearch = new URLSearchParams(search);
    if (selectedId) returnSearch.set('cohortId', selectedId);
    const redirect = new URLSearchParams({ returnTo: `/instructor${returnSearch.size ? '?' + returnSearch : ''}` });
    return `${replay}?${redirect}`;
  }

  if (role !== 'instructor') return <main className="app-page app-status-page">
    <h1 tabIndex={-1}>Instructor access required</h1>
    <Link className="app-button" to="/experiments">All experiments</Link>
  </main>;

  const results = submissions.data;
  return <main className="app-page instructor-page">
    <header className="app-page-heading">
      <h1 tabIndex={-1}>Instructor dashboard</h1>
      <p>Review cohort submissions and replay the actions taken on each bench.</p>
    </header>
    <div className="instructor-grid">
      <aside className="app-run-card" aria-labelledby="instructor-cohorts">
        <h2 id="instructor-cohorts" ref={cohortHeading} tabIndex={-1}>Cohorts</h2>
        {cohorts.isPending && <p role="status">Loading cohorts…</p>}
        {cohorts.isError && <QueryError message={messageFor(cohorts.error)} retry={() => { void cohorts.refetch(); }} />}
        {cohorts.data && <>
          {cohorts.data.items.length ? <ul className="instructor-cohort-list">{cohorts.data.items.map(cohort => (
            <li key={cohort.id}>
              <button type="button" className="app-button" aria-pressed={cohort.id === selectedId}
                onClick={() => update({ cohortId: cohort.id, page: undefined })}>{cohort.name}</button>
            </li>
          ))}</ul> : <p>{cohortPage === 1 ? 'You have no cohorts yet.' : 'There are no cohorts on this page.'}</p>}
          <Pagination label="Cohort pages" data={cohorts.data} onChange={page => {
            cohortHeading.current?.focus();
            update({ cohortsPage: page === 1 ? undefined : page, cohortId: undefined, page: undefined });
          }} />
        </>}
        <form className="app-form instructor-create" onSubmit={createCohort}>
          <label htmlFor={`${formId}-name`}>Cohort name
            <input id={`${formId}-name`} value={name} required maxLength={120}
              onChange={event => { setName(event.target.value); if (create.isError) create.reset(); }} />
          </label>
          <button type="submit" className="app-button app-button-primary" disabled={create.isPending || !name.trim()}>
            {create.isPending ? 'Creating cohort…' : 'Create cohort'}
          </button>
          {create.isError && <p role="alert" className="app-form-error">{messageFor(create.error)}</p>}
          {create.isSuccess && <p role="status">{create.data.name} created.</p>}
        </form>
      </aside>
      <section className="app-run-card instructor-results" aria-labelledby="instructor-submissions">
        <h2 id="instructor-submissions" ref={submissionHeading} tabIndex={-1}>{selected ? `${selected.name} submissions` : 'Cohort submissions'}</h2>
        {selectedId ? <>
          <div className="app-form instructor-filters" role="group" aria-label="Submission filters">
            <label>Experiment
              <select value={experimentId} onChange={event => update({ experimentId: event.target.value, page: undefined })}>
                <option value="">All experiments</option>
                {experimentIdSchema.options.map(id => <option key={id} value={id}>{titles.get(id) ?? id}</option>)}
              </select>
            </label>
            <label>Grade
              <select value={grade} onChange={event => update({ grade: event.target.value, page: undefined })}>
                <option value="">All grades</option>
                {gradeSchema.options.map(option => <option key={option} value={option}>{gradeLabels[option]}</option>)}
              </select>
            </label>
          </div>
          {submissions.isPending && <p role="status">Loading submissions…</p>}
          {submissions.isError && <QueryError message={messageFor(submissions.error)} retry={() => { void submissions.refetch(); }} />}
          {results && <>
            <CohortSummary results={results} />
            {results.items.length ? <ul className="instructor-submission-list">
              {results.items.map(submission => {
                const title = titles.get(submission.experimentId) ?? submission.experimentId;
                const student = submission.studentName || submission.userId;
                return <li key={submission.id}>
                  <div className="instructor-submission-info">
                    <strong>{title}</strong>
                    <span title={submission.userId}>{student}</span>
                    <time dateTime={submission.createdAt}>{timestamp.format(new Date(submission.createdAt))}</time>
                  </div>
                  <span className={`instructor-grade instructor-grade-${submission.grade}`}>{gradeLabels[submission.grade]}</span>
                  <Link className="app-button" aria-label={`Replay run, ${title}, ${student}`} to={replayPath(submission.runId)}>Replay run</Link>
                </li>;
              })}
            </ul> : <p>{results.total ? 'There are no submissions on this page.' : 'No submissions match these filters.'}</p>}
            <Pagination label="Submission pages" data={results} onChange={page => {
              submissionHeading.current?.focus();
              update({ page: page === 1 ? undefined : page });
            }} />
          </>}
        </> : <p>Select a cohort to view its submissions.</p>}
      </section>
    </div>
  </main>;
}
