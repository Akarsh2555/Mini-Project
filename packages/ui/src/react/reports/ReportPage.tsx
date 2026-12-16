import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { measuredSmithPoint } from '../../smith-chart';
import { labPath } from '../app/api';
import { formatPracticalReading, practicalPresentations } from '../lab/practical-view';
import { SmithChart } from '../lab/SmithChart';
import { ApiRequestError, apiRequest } from '../sync/http';
import { ReportPlot } from './ReportPlot';
import {
  cutoffPlots, cutoffTitle, isCutoffReport, practicalPlots, type CutoffReport,
  type PracticalReport, type SavedReport,
} from './report-model';
import './report.css';

const cutoffFields = {
  frequency: { label: 'Operating frequency', scale: 1e-9, unit: 'GHz' },
  lambdaG: { label: 'Guide wavelength', scale: 1000, unit: 'mm' },
  fc: { label: 'Cutoff frequency', scale: 1e-9, unit: 'GHz' },
  arithmetic: { label: 'Cutoff consistency', scale: 1e-9, unit: 'GHz' },
};
const quantities = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8 });

function numeric(value: number | null, scale = 1, unit = ''): string {
  return value !== null && Number.isFinite(value) ? quantities.format(value * scale) + (unit ? ` ${unit}` : '') : '—';
}

const percent = (value: number | null) => numeric(value, 100, '%');

function DataTable({ label, columns, rows }: {
  label: string;
  columns: readonly string[];
  rows: readonly (readonly ReactNode[])[];
}) {
  if (!rows.length) return null;
  return <div className="report-table-wrap" tabIndex={0} aria-label={label + ' table'} role="region">
    <table className="report-table">
      <caption>{label}</caption>
      <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map(([first, ...cells], index) => <tr key={index}>
        <th scope="row">{first}</th>{cells.map((cell, column) => <td key={column}>{cell}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function GradingHints({ verification }: { verification: SavedReport['verification'] }) {
  if (!verification?.hints.length) return null;
  return <div className="report-hints">
    <h3>Feedback</h3>
    <ul>{verification.hints.map(({ code, message }) => <li key={code}>{message}</li>)}</ul>
  </div>;
}

function CutoffSections({ report }: { report: CutoffReport }) {
  const { calculations, observations, uncertainty, verification } = report;
  return <>
    {calculations && <section className="report-section" aria-labelledby="report-calculations">
      <h2 id="report-calculations">Calculated values</h2>
      <dl className="report-metadata">
        <div><dt>Operating frequency</dt><dd>{numeric(calculations.f_Hz, 1e-9, 'GHz')}</dd></div>
        <div><dt>Guide wavelength</dt><dd>{numeric(calculations.lambdaG_m, 1000, 'mm')}</dd></div>
        <div><dt>Cutoff frequency</dt><dd>{numeric(calculations.fc_Hz, 1e-9, 'GHz')}</dd></div>
        <div><dt>Free-space wavelength</dt><dd>{numeric(calculations.lambda0_m, 1000, 'mm')}</dd></div>
        <div><dt>Cutoff wavelength</dt><dd>{numeric(calculations.lambdaC_m, 1000, 'mm')}</dd></div>
      </dl>
    </section>}
    <section className="report-section" aria-labelledby="report-observations">
      <h2 id="report-observations">Recorded observations</h2>
      <DataTable label="Frequency meter" columns={['Time', 'Drum position', 'Frequency', 'Dip depth']} rows={
        observations.frequency.map((record) => [numeric(record.t, 1, 's'), numeric(record.drum_mm, 1, 'mm'),
          numeric(record.f_user_Hz, 1e-9, 'GHz'), numeric(record.dip_dB, 1, 'dB')])} />
      <DataTable label="Standing-wave minima" columns={['Probe position', 'Detector voltage', 'Dip depth', 'Time']} rows={
        observations.minima.map((record) => [numeric(record.x_mm, 1, 'mm'), numeric(record.reading_V, 1000, 'mV'),
          numeric(record.dip_dB, 1, 'dB'), numeric(record.t, 1, 's')])} />
    </section>
    {verification && <section className="report-section" aria-labelledby="report-verification">
      <h2 id="report-verification">Verification</h2>
      <DataTable label="Submitted answers" columns={['Quantity', 'Submitted', 'Reference', 'Relative error', 'Gold band', 'Pass band', 'Result']} rows={
        verification.checks.map(({ id, user, truth, relErr, goldBand, passBand, status }) => {
          const { label, scale, unit } = cutoffFields[id];
          return [label, numeric(user, scale, unit), numeric(truth, scale, unit), percent(relErr), percent(goldBand), percent(passBand), status];
        })} />
      <GradingHints verification={verification} />
    </section>}
    {uncertainty && <section className="report-section" aria-labelledby="report-uncertainty">
      <h2 id="report-uncertainty">Uncertainty breakdown</h2>
      <DataTable label="Relative standard uncertainty" columns={['Quantity', 'Uncertainty']} rows={[
        ['Operating frequency', percent(uncertainty.uF_rel)],
        ['Guide wavelength', percent(uncertainty.uLambdaG_rel)],
        ['Cutoff frequency', percent(uncertainty.uFc_rel)],
      ]} />
    </section>}
  </>;
}

function PracticalSections({ report }: { report: PracticalReport }) {
  const { header, calculations, observations, verification } = report;
  if (header.experimentId === 'cutoff-frequency') return null;
  const presentation = practicalPresentations[header.experimentId];
  const captures = new Map(presentation.stages.flatMap((stage) => stage.records?.map((record) =>
    [record.key, { title: record.label.replace(/^Record |^Confirm /, ''), fields: stage.readings ?? [] }] as const) ?? []));
  const fields = presentation.results ?? [];
  const smithPoint = header.experimentId === 'smith-impedance' ? measuredSmithPoint(calculations) : null;
  const calculated = fields.flatMap((field) => {
    const value = formatPracticalReading(calculations, field);
    return value === undefined ? [] : [[field.label, value]];
  });
  return <>
    <section className="report-section" aria-labelledby="report-calculations">
      <h2 id="report-calculations">Calculated values</h2>
      <DataTable label="Results by quantity" columns={['Quantity', 'Value']} rows={calculated} />
      {smithPoint && <SmithChart interactive={false} measured={smithPoint} />}
    </section>
    <section className="report-section" aria-labelledby="report-observations">
      <h2 id="report-observations">Recorded observations</h2>
      <div className="report-captures">
        {observations.map(({ key, readings }) => {
          const capture = captures.get(key);
          return <DataTable key={key} label={capture?.title ?? key} columns={['Quantity', 'Value']} rows={
            (capture?.fields ?? []).flatMap((field) => {
              const value = formatPracticalReading(readings, field);
              return value === undefined ? [] : [[field.label, value]];
            })} />;
        })}
      </div>
    </section>
    {verification && <section className="report-section" aria-labelledby="report-verification">
      <h2 id="report-verification">Verification</h2>
      <DataTable label="Submitted answers" columns={['Quantity', 'Submitted', 'Reference', 'Result']} rows={
        verification.checks.map(({ key, submitted, expected, passed }) => {
          const field = fields.find((result) => result.key === key);
          return [field?.label ?? key, numeric(submitted, field?.scale, field?.unit),
            numeric(expected, field?.scale, field?.unit), passed ? 'Pass' : 'Fail'];
        })} />
      <GradingHints verification={verification} />
    </section>}
  </>;
}

export default function ReportPage() {
  const { submissionId = '' } = useParams();
  const endpoint = `/submissions/${encodeURIComponent(submissionId)}/report`;
  const report = useQuery({
    queryKey: ['submission-report', submissionId],
    queryFn: ({ signal }) => apiRequest<SavedReport>(endpoint, { signal }),
    enabled: !!submissionId,
    staleTime: 60_000,
    retry: false,
  });
  const data = report.data;
  const heading = useRef<HTMLHeadingElement>(null);
  const loaded = Boolean(data);
  useEffect(() => { if (loaded) heading.current?.focus({ preventScroll: true }); }, [loaded, submissionId]);
  if (!data) {
    const inaccessible = report.error instanceof ApiRequestError && [403, 404].includes(report.error.status);
    return <main className="app-page app-status-page" aria-busy={report.isPending}>
      <h1 tabIndex={-1}>{report.isPending ? 'Loading report' : inaccessible ? 'Report unavailable' : 'Report could not be loaded'}</h1>
      {report.isPending ? <p role="status">Retrieving the saved measurements and results…</p> : <>
        <p role="alert">{inaccessible ? 'The report may have moved or access is unavailable for this account.' : 'The lab service could not return the report.'}</p>
        {!inaccessible && <button className="app-button" type="button" onClick={() => void report.refetch()}>Try again</button>}
      </>}
      <p><Link to="/runs">Run history</Link></p>
    </main>;
  }
  const { header, verification } = data;
  const cutoff = isCutoffReport(data);
  const title = header.experimentId === 'cutoff-frequency' ? cutoffTitle : practicalPresentations[header.experimentId].title;
  const plots = cutoff ? cutoffPlots(data) : practicalPlots(data);
  return <main className="app-page report-page">
    <Link to="/runs" className="app-back-link">← Run history</Link>
    <header className="app-page-heading report-heading">
      <div>
        <h1 ref={heading} tabIndex={-1}>{title} report</h1>
        {verification && <p>Grade <strong className="report-grade" data-grade={verification.grade}>{verification.grade}</strong></p>}
      </div>
      <div className="report-actions">
        {header.runId && <Link className="app-button" to={labPath(header.experimentId, header.runId)}>View bench</Link>}
        <a className="app-button app-button-primary" href={`/api/v1${endpoint}?format=csv`}>Download CSV</a>
      </div>
    </header>
    <dl className="report-metadata">
      <div><dt>Seed</dt><dd>{header.seed}</dd></div>
      <div><dt>Simulation profile</dt><dd>{header.profile}</dd></div>
      <div><dt>Engine version</dt><dd>{header.engineVersion}</dd></div>
      <div><dt>Recorded events</dt><dd>{header.events}</dd></div>
      <div className="report-integrity"><dt>Log hash</dt><dd><code>{header.logHash}</code></dd></div>
    </dl>
    {plots.length > 0 && <section className="report-section" aria-labelledby="report-plots">
      <h2 id="report-plots">Plots</h2>
      <div className="report-plot-grid-layout">{plots.map((series) => <ReportPlot key={series.title} series={series} />)}</div>
    </section>}
    {cutoff ? <CutoffSections report={data} /> : <PracticalSections report={data} />}
  </main>;
}
