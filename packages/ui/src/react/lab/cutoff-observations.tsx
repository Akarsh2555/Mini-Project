import { useId, type FormEvent } from 'react';
import type { CutoffRunView, SubmitAnswers } from '@lab/contracts';

export function StandingWave({ readings, curve }: Pick<CutoffRunView, 'readings' | 'curve'>) {
  const width = 520, height = 180, margin = 24;
  const lower = Math.min(...readings.map(({ x_mm }) => x_mm)) - 5;
  const upper = Math.max(...readings.map(({ x_mm }) => x_mm)) + 5;
  const maxReading = Math.max(...readings.map(({ reading_V }) => reading_V), 1e-9);
  const modelMax = Math.max(...curve.map(({ v }) => v), 1e-9);
  const plotX = (value: number) => margin + (value - lower) / (upper - lower) * (width - margin - 8);
  const plotY = (fraction: number) => height - margin - fraction * (height - margin - 10);
  return <svg className="sw-plot" data-role="sw-plot" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Standing-wave plot of recorded readings">
    <line x1={margin} y1={height - margin} x2={width - 6} y2={height - margin} stroke="#7d8790" />
    <line x1={margin} y1={6} x2={margin} y2={height - margin} stroke="#7d8790" />
    <text x={width / 2} y={height - 4} textAnchor="middle" fill="#3b4754" fontSize="11">Carriage position (mm)</text>
    {readings.length ? <>
      {curve.length > 0 && <polyline points={curve.map(({ x, v }) =>
        `${plotX(x).toFixed(1)},${plotY(v / modelMax).toFixed(1)}`).join(' ')}
        fill="none" stroke="#0b5cad" strokeWidth="1.5" />}
      {readings.map(row => <circle key={row.t} cx={plotX(row.x_mm)} cy={plotY(row.reading_V / maxReading)} r="3.5" fill="#1b7f3b" />)}
      <text x={margin} y={14} fill="#3b4754" fontSize="11">{curve.length ? 'Measured points and model curve' : 'Measured points'}</text>
    </> : <text x={width / 2} y={height / 2} textAnchor="middle" fill="#3b4754" fontSize="12">Record minima to plot the standing wave.</text>}
  </svg>;
}

export function CutoffObservations({ view, readOnly, onFrequency, onMinimum }: {
  view: CutoffRunView;
  readOnly: boolean;
  onFrequency(): void;
  onMinimum(): void;
}) {
  return <section className="panel">
    <h2>Observations</h2>
    <div className="btn-row" style={{ marginBottom: 8 }}>
      <button type="button" data-action="record-frequency" disabled={readOnly || !view.allowed.recordFrequency} onClick={onFrequency}>Record frequency</button>
      <button type="button" data-action="record-minimum" disabled={readOnly || !view.allowed.recordMinimum} onClick={onMinimum}>Record minimum</button>
    </div>
    <div className="table-scroll" role="region" aria-label="Recorded observations" tabIndex={0}>
      <table data-role="observations">
        <thead><tr><th scope="col">Observation</th><th scope="col">Position (mm)</th><th scope="col">Reading</th><th scope="col">Dip (dB)</th><th scope="col">Time (s)</th></tr></thead>
        <tbody>
          {view.readings.map(row => <tr key={row.t} data-type="reading"><td>Minimum</td><td>{row.x_mm.toFixed(2)}</td><td>{(row.reading_V * 1000).toFixed(2)} mV</td><td>—</td><td>{row.t.toFixed(2)}</td></tr>)}
          {view.freq.map(row => <tr key={row.t} data-type="frequency"><td>Frequency</td><td>{row.drum_mm.toFixed(2)}</td><td>{(row.f_user_Hz / 1e9).toFixed(4)} GHz</td><td>{row.dip_dB.toFixed(2)}</td><td>{row.t.toFixed(2)}</td></tr>)}
        </tbody>
      </table>
    </div>
    {view.readings.length + view.freq.length === 0 && <p data-role="obs-empty" className="empty-note">No observations yet.</p>}
    <h3>Standing-wave pattern</h3>
    <StandingWave readings={view.readings} curve={view.curve} />
  </section>;
}

const fields = [
  { key: 'f_Hz', label: 'Operating frequency f (GHz)', scale: 1e9, step: 0.0001 },
  { key: 'lambdaG_m', label: 'Guide wavelength λg (mm)', scale: 1e-3, step: 0.001 },
  { key: 'fc_Hz', label: 'Cutoff frequency f₍c₎ (GHz)', scale: 1e9, step: 0.0001 },
] as const;
const percentage = (value: number | null) => value === null || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(2)}%`;

function formattedQuantity(id: string, value: number | null) {
  if (value === null || !Number.isFinite(value)) return '—';
  return id === 'lambdaG' ? `${(value * 1000).toFixed(3)} mm` : `${(value / 1e9).toFixed(4)} GHz`;
}

export function CutoffWorksheet({ submission, allowed, readOnly, pending, submit, reportUrl }: {
  submission: CutoffRunView['submission'];
  allowed: boolean;
  readOnly: boolean;
  pending: boolean;
  submit(answers: SubmitAnswers): void;
  reportUrl?: string;
}) {
  const uid = useId();
  const grade = submission?.result;
  const reportPath = reportUrl?.split('?')[0];

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || pending || !allowed) return;
    const data = new FormData(event.currentTarget);
    const [frequency, wavelength, cutoff] = fields.map(({ key, scale }) => Number(data.get(key)) * scale);
    if (frequency && wavelength && cutoff && [frequency, wavelength, cutoff].every(value =>
      Number.isFinite(value) && value > 0)) submit({ f_Hz: frequency, lambdaG_m: wavelength, fc_Hz: cutoff });
  }

  return <section className="panel">
    <h2>Calculate and submit</h2>
    <form onSubmit={onSubmit}>
      <div className="form-grid">
        {fields.map(({ key, label, scale, step }) => <div className="cutoff-answer-field" key={key}>
          <label htmlFor={`${uid}-${key}`}>{label}</label>
          <input type="number" id={`${uid}-${key}`} name={key} data-input={key} min={step} step={step} required
            disabled={readOnly} defaultValue={submission ? Number(submission.sub[key] / scale).toFixed(4) : undefined} />
        </div>)}
      </div>
      <div className="btn-row" style={{ marginTop: 10 }}>
        <button data-action="submit" className="primary" disabled={!allowed || readOnly || pending}>Submit</button>
        {reportPath && <><a data-action="export-csv" href={`${reportPath}?format=csv`} download>Download CSV</a>
          <a data-action="export-report" href={`${reportPath}?format=json`} target="_blank" rel="noreferrer">View run report</a></>}
        {grade && <button type="button" onClick={() => window.print()}>Print results</button>}
      </div>
    </form>
    {grade && <div data-role="verdict-wrap">
      <div className={`verdict ${grade.grade}`} data-role="verdict" role="status">
        {grade.grade.toUpperCase()} · {grade.grade === 'gold' ? 'Within three standard deviations' : grade.grade === 'pass' ? 'Within the tolerance band' : 'Outside tolerance'}
      </div>
      <div className="table-scroll checks" role="region" aria-label="Answer checks" tabIndex={0}><table>
        <thead><tr><th scope="col">Quantity</th><th scope="col">Submitted</th><th scope="col">Reference</th><th scope="col">Error</th><th scope="col">Tolerance</th><th scope="col">Status</th></tr></thead>
        <tbody>{grade.checks.map(check => <tr key={check.id}><td>{check.id}</td>
          <td>{formattedQuantity(check.id, check.user)}</td><td>{formattedQuantity(check.id, check.truth)}</td>
          <td>{percentage(check.relErr)}</td><td>±{percentage(check.passBand)}</td><td><span className={`st ${check.status}`}>{check.status}</span></td>
        </tr>)}</tbody>
      </table></div>
      <ul className="hints" data-role="hints">{grade.hints.map(hint =>
        <li key={hint.code} data-code={hint.code}><span className="code">{hint.code}</span>{hint.message}</li>)}</ul>
    </div>}
  </section>;
}
