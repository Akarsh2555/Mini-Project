import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CutoffConfigSnapshot, CutoffRunView, RunAction, RunView, SubmitAnswers } from '@lab/contracts';
import type { ControlConfig, Link } from '@lab/engine';
import { CATALOG, DETECTOR_IMG } from '../../catalog';
import { Knob } from './Instruments';
import { CutoffObservations, CutoffWorksheet } from './cutoff-observations';
import { benchLayout, benchPartType, CutoffScene, nearestPosition, PartImage, quickChain } from './cutoff-scene';
import './cutoff-bench.css';

interface PreviewStore {
  get(): RunView;
  subscribe(listener: () => void): () => void;
}

export interface CutoffBenchProps {
  config: CutoffConfigSnapshot;
  view: CutoffRunView;
  commit(actions: readonly RunAction[]): void;
  preview(actions: readonly RunAction[]): void;
  clearPreview(): void;
  submit(answers: SubmitAnswers): void;
  pending: boolean;
  readOnly: boolean;
  previewStore?: PreviewStore;
  scope?: ReactNode;
  reportUrl?: string;
  onReset?: () => void;
}

const labels: Record<string, string> = {
  oscillating: 'oscillation', freq_Hz: 'frequency', sourcePower_W: 'source power', detectorV_V: 'detector reading',
  acAmplitude_V: 'CRO', dcLevel_V: 'CRO', incidentPower_W: 'incident power', wavemeterT: 'wavemeter dip',
  dip_dB: 'wavemeter dip', probePower_W: 'probe power', xLoad_mm: 'load plane', klystronMode: 'active mode',
  supplyCurrent_A: 'beam current',
};

const controlAction = (id: string, value: number | boolean): RunAction => ({ type: 'control', id, value });
const numeric = (view: CutoffRunView, id: string) => Number(view.controls[id] ?? 0);
const canUse = (view: CutoffRunView, id: string) => view.components.some(component => component.id === id);

function advising(view: CutoffRunView, armed: string | null, partLabel: (id: string) => string) {
  if (!view.components.length) return 'Choose equipment from the component menu to begin.';
  if (armed) return `Choose the input port that ${partLabel(armed)} should feed.`;
  if (!view.links.length) return 'Choose an orange output port, then the next green input port.';
  if (!view.topology.ok) return 'Complete the bench using the connection diagnostics below.';
  if (!view.topology.allBolted) return 'Toggle every loose flange to bolt the joint.';
  if (view.stage === 'ASSEMBLED') return 'Set the beam voltage and sweep the repeller voltage to find a klystron mode.';
  if (view.stage === 'SOURCE_OSCILLATING') return 'Tune the frequency meter to its strongest dip, then record the frequency.';
  if (view.stage === 'WAVEMETER_TUNED') return 'Detune the frequency meter, then locate and record two adjacent minima.';
  if (view.stage === 'MINIMA_LOCATED') return 'Calculate the guide wavelength and cutoff frequency, then submit your results.';
  return 'Review your results and export the run report.';
}

function CutoffReadouts({ view, previewStore }: { view: CutoffRunView; previewStore?: PreviewStore }) {
  const readouts = [
    { key: 'meter-value', label: 'Detector (mV)', value: (next: CutoffRunView) => (next.meter_V * 1000).toFixed(2) },
    { key: 'dip', label: 'Wavemeter dip (dB)', value: (next: CutoffRunView) => next.outputs.dip_dB.toFixed(2) },
    { key: 'power', label: 'Source power (mW)', value: (next: CutoffRunView) => (next.outputs.sourcePower_W * 1000).toFixed(1) },
    { key: 'carriage', label: 'Carriage (mm)', value: (next: CutoffRunView) => numeric(next, 'carriage_mm').toFixed(2) },
  ];
  const calibration = [
    { key: 'short-travel', label: 'Short travel', value: (next: CutoffRunView) => `${numeric(next, 'shortPos_mm').toFixed(2)} mm` },
    { key: 'drum-reading', label: 'Drum', value: (next: CutoffRunView) => `${numeric(next, 'wavemeterDrum_mm').toFixed(2)} mm` },
    { key: 'chart-frequency', label: 'Chart frequency', value: (next: CutoffRunView) => `${(next.drumFrequency_Hz / 1e9).toFixed(4)} GHz` },
  ];
  const host = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!previewStore) return;
    const values = [...readouts, ...calibration].map(({ key, value }) => ({
      target: host.current?.querySelector(`[data-role="${key}"]`), value,
    }));
    const bench = host.current?.parentElement?.querySelector<HTMLElement>('[data-role="bench"]');
    const paint = () => {
      const next = previewStore.get();
      if (!('outputs' in next)) return;
      for (const { target, value } of values) if (target) target.textContent = value(next);
      bench?.style.setProperty('--short-shift', `${-numeric(next, 'shortPos_mm') / 6}px`);
    };
    paint();
    return previewStore.subscribe(paint);
  }, [previewStore, view]);

  return <section className="panel" ref={host}>
    <h2>Readouts</h2>
    <div className="readouts">{readouts.map(({ key, label, value }) =>
      <div className="readout" key={key}><div className="v" data-role={key}>{value(view)}</div><div className="k">{label}</div></div>)}</div>
    <div className="calibration-readouts">{calibration.map(({ key, label, value }) =>
      <span key={key}>{label} <strong data-role={key}>{value(view)}</strong></span>)}</div>
  </section>;
}

function CutoffControl({ control, view, readOnly, commit, preview, clearPreview }: Pick<CutoffBenchProps,
  'view' | 'readOnly' | 'commit' | 'preview' | 'clearPreview'> & { control: ControlConfig }) {
  const { id, label, kind } = control;
  const current = view.controls[id] ?? control.default;
  const set = (value: number | boolean) => commit([controlAction(id, value)]);
  const affects = [...new Set(control.affects.map(key => labels[key] ?? key))].join(', ');
  const value = Number(current);
  const [draft, setDraft] = useState<string | null>(null);
  const min = control.min ?? 0;
  const max = control.max ?? 1;
  return <div className="ctrl">
    {id === 'detectorPlunger_mm' && <div className="ctrl-thumb"><img src={DETECTOR_IMG} alt="" /></div>}
    <div className="label">{label}{control.unit ? ` (${control.unit})` : ''}</div>
    {kind === 'mode' ? <select aria-label={label} data-role="mode-select" disabled={readOnly} value={String(value)}
      onChange={event => set(Number(event.currentTarget.value))}>
      <option value="-1">Automatic</option>
      {view.modes.map(({ mode, centre_V }) => <option key={mode} value={mode}>Mode {mode} (near {centre_V.toFixed(1)} V)</option>)}
      {value >= 0 && !view.modes.some(({ mode }) => mode === value) && <option value={value} disabled>Mode {value} (outside repeller range)</option>}
    </select> : kind === 'switch' ? <button type="button" className="switch" data-control={id} role="switch" aria-label={label}
      aria-checked={Boolean(current)} disabled={readOnly} onClick={() => set(!current)} />
      : <>
        <Knob id={id} label={label} value={value} min={min} max={max} step={control.step ?? 1}
          {...(control.pageStep !== undefined ? { pageStep: control.pageStep } : {})}
          {...(control.turns !== undefined ? { turns: control.turns } : {})}
          {...(control.unit !== undefined ? { unit: control.unit } : {})}
          linear={id === 'shortPos_mm'} disabled={readOnly} onCommit={set}
          onPreview={next => preview([controlAction(id, next)])} onCancel={clearPreview}
          {...(id === 'carriage_mm' ? { onGestureCommit: (points: readonly number[]) => {
            if (points.length) commit(points.map(next => controlAction(id, next)));
          } } : {})} />
        <input type="number" className="cutoff-control-exact" aria-label={`${label} exact value`}
          disabled={readOnly} min={min} max={max} step={control.step ?? 1}
          value={draft ?? value} onChange={event => setDraft(event.currentTarget.value)}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          onBlur={event => {
            const next = event.currentTarget.valueAsNumber;
            if (Number.isFinite(next) && next !== value && next >= min && next <= max && event.currentTarget.validity.valid) set(next);
            setDraft(null);
          }} />
        {(id === 'shortPos_mm' || kind === 'drum') && <button type="button" className="instrument-zero" disabled={readOnly}
          onClick={() => set(control.min ?? 0)}>{kind === 'drum' ? 'Detune to zero' : 'Return to zero'}</button>}
      </>}
    <div className="affects">{id === 'shortPos_mm' ? 'Slide the plunger horizontally. Hold Shift for fine motion.'
      : kind === 'drum' ? 'Turn the drum. Hold Shift while dragging for fine tuning.' : `Changes ${affects}.`}</div>
  </div>;
}

export function CutoffBench({ config, view, commit, preview, clearPreview, submit, pending, readOnly,
  previewStore, scope, reportUrl, onReset }: CutoffBenchProps) {
  const [offsets, setOffsets] = useState<ReadonlyMap<string, number>>(new Map());
  const [source, arm] = useState<string | null>(null);
  const [checkMessage, setCheckMessage] = useState('');
  const [benchMessage, setBenchMessage] = useState('');
  const [meterMessage, setMeterMessage] = useState('');
  const [refocus, setRefocus] = useState<string | null>(null);
  const palette = useRef<HTMLUListElement>(null);
  const lastMeter = useRef(view.meter_V);
  const { components, controls, tasks } = config.config;
  const positions = benchLayout(view.components, offsets);
  const partLabel = (id: string) => {
    const part = components.find(item => item.id === id);
    return part && 'label' in part && typeof part.label === 'string' ? part.label : id;
  };
  const stageIndex = tasks.findIndex(task => task.stage === view.stage);
  const topology = view.topology;
  const assembled = topology.ok && topology.allBolted;
  const recordTotal = view.readings.length + view.freq.length;
  const latestMinimum = view.readings.at(-1);
  const latestFrequency = view.freq.at(-1);

  useEffect(() => {
    if (Math.abs(lastMeter.current - view.meter_V) < 0.0001) return;
    const timer = window.setTimeout(() => {
      lastMeter.current = view.meter_V;
      setMeterMessage(`Detector ${(view.meter_V * 1000).toFixed(2)} millivolts.`);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [view.meter_V]);

  useEffect(() => {
    if (!refocus || canUse(view, refocus)) return;
    Array.from(palette.current?.querySelectorAll<HTMLButtonElement>('[data-place]') ?? [])
      .find(button => button.dataset['place'] === refocus)?.focus();
    setRefocus(null);
  }, [view, refocus]);

  function move(id: string, x: number) {
    setOffsets(previous => new Map(previous).set(id, x));
  }

  function place(id: string, x = 10) {
    if (readOnly || !components.some(item => item.id === id) || canUse(view, id)) return;
    move(id, nearestPosition(positions, id, x));
    setCheckMessage('');
    commit([{ type: 'place', components: [...view.components.map(item => ({ id: item.id })), { id }] }]);
    setBenchMessage(`${partLabel(id)} placed on the bench.`);
  }

  function remove(id: string) {
    if (readOnly) return;
    if (source === id) arm(null);
    setOffsets(previous => {
      const result = new Map(previous);
      result.delete(id);
      return result;
    });
    setCheckMessage('');
    setRefocus(id);
    commit([
      { type: 'place', components: view.components.filter(item => item.id !== id).map(item => ({ id: item.id })) },
      { type: 'link', links: view.links.filter(wire => wire.from !== id && wire.to !== id) },
    ]);
    setBenchMessage(`${partLabel(id)} removed from the bench.`);
  }

  function setLinks(links: readonly Link[]) {
    if (readOnly) return;
    setCheckMessage('');
    commit([{ type: 'link', links: [...links] }]);
  }

  function connect(from: string, to: string) {
    if (readOnly) return;
    arm(null);
    if (from === to || !CATALOG[from]?.hasOut || !CATALOG[to]?.hasIn ||
      view.links.some(wire => wire.from === from && wire.to === to)) return;
    setLinks([...view.links, { from, to, bolted: false }]);
    setBenchMessage(`Connected ${partLabel(from)} to ${partLabel(to)}. Bolt the loose flange.`);
  }

  function toggleBolt(wire: Link) {
    setLinks(view.links.map(item => item.from === wire.from && item.to === wire.to ? { ...item, bolted: !item.bolted } : item));
    setBenchMessage(`Flange ${wire.bolted ? 'loosened' : 'bolted'} between ${partLabel(wire.from)} and ${partLabel(wire.to)}.`);
  }

  function quickAssemble() {
    const links = quickChain.slice(1).flatMap((to, index) => {
      const from = quickChain[index];
      return from ? [{ from, to, bolted: true }] : [];
    });
    setOffsets(new Map());
    arm(null);
    setCheckMessage('');
    commit([{ type: 'place', components: quickChain.map(id => ({ id })) }, { type: 'link', links }]);
    setBenchMessage('Reference bench placed, connected and bolted.');
  }

  function checkConnections() {
    if (!view.components.length) setCheckMessage('Nothing is on the bench yet.');
    else if (assembled && topology.chain) setCheckMessage(`Connections are correct. ${topology.chain.map(partLabel).join(' → ')}.`);
    else if (topology.ok) setCheckMessage('The order is correct. Bolt the remaining loose flanges.');
    else setCheckMessage(topology.diagnostics.filter(issue => issue.severity === 'error').map(issue => issue.message).join(' '));
  }

  return <div className="page cutoff-lab">
    <h1 tabIndex={-1}>WR-90 cutoff frequency</h1>
    <div className="cutoff-run-meta">
      <span>Stage <strong data-role="stage">{view.stage.replaceAll('_', ' ').toLowerCase()}</strong></span>
      <span>Settings <strong>{view.profile}</strong></span>
      {onReset && <button type="button" data-action="reset" disabled={pending} onClick={onReset}>Start a fresh run</button>}
    </div>
    <div className="workspace">
      <aside className="sidebar">
        <section className="panel guide-panel">
          <h2>Experiment steps</h2>
          <ol className="tasks" data-role="tasks">{tasks.map((task, index) => {
            const done = index <= stageIndex;
            const next = index === stageIndex + 1;
            return <li key={task.id} className={done ? 'done' : next ? 'current' : undefined} aria-current={next ? 'step' : undefined}>
              <details open={next || undefined}>
                <summary><strong>{task.title}</strong> <small>{done ? 'Done' : next ? 'Next' : 'Upcoming'}</small></summary>
                <ol>{task.steps?.map(step => <li key={step}>{step}</li>)}</ol>
              </details>
            </li>;
          })}</ol>
        </section>
        <section className="panel palette-panel">
          <h2>Components</h2>
          <p className="menu-help">Choose a part or drag it onto the bench.</p>
          <ul className="palette" data-role="palette" ref={palette}>{components.map(({ id }) => {
            const label = partLabel(id);
            const description = CATALOG[id]?.blurb;
            const placed = canUse(view, id);
            const draggable = !readOnly && !placed;
            return <li key={id}>
              <button type="button" className={`pal-item${placed ? ' placed' : ''}`} data-place={id}
                disabled={!draggable} draggable={draggable}
                onClick={() => place(id)} onDragStart={event => {
                  event.dataTransfer.setData(benchPartType, id);
                  event.dataTransfer.effectAllowed = 'copy';
                }}>
                <span className="pal-thumb"><PartImage id={id} /></span>
                <span className="pal-text"><b>{label}</b><small>{description}</small></span>
                <span className="pal-state" aria-hidden="true">{placed ? '✓' : '+'}</span>
                {placed && <span className="app-sr-status">Placed</span>}
              </button>
            </li>;
          })}</ul>
          <div className="side-actions">
            <button type="button" data-action="check-connections" onClick={checkConnections}>Check connections</button>
            <button type="button" className="primary" data-action="bolt-all" disabled={readOnly} onClick={quickAssemble}>Quick assemble (demo)</button>
          </div>
        </section>
      </aside>
      <div className="stage">
        {scope}
        <section className="panel bench-panel">
          <h2>Test bench</h2>
          <CutoffScene parts={view.components} links={view.links} positions={positions} readOnly={readOnly}
            source={source} shortMm={numeric(view, 'shortPos_mm')} label={partLabel} add={place} remove={remove} move={move}
            arm={arm} connect={connect} bolt={toggleBolt}
            removeWire={wire => setLinks(view.links.filter(item => item.from !== wire.from || item.to !== wire.to))} />
          <p className="bench-hint" data-role="hint">{advising(view, source, partLabel)}</p>
          {checkMessage && <p className="check-result" data-role="check-result" role="status">{checkMessage}</p>}
          <h3>Diagnostics</h3>
          <ul className="diag" data-role="diagnostics">
            {view.controls['isolatorReversed'] === true && <li className="warning" data-code="isolator-reversed"><span className="tag">Info</span>The isolator is reversed. Reverse loss suppresses the detector signal.</li>}
            {(view.components.length ? topology.diagnostics : []).map((item, index) => <li key={`${item.code}-${index}`} className={item.severity} data-code={item.code}>
              <span className="tag">{item.severity === 'error' ? 'Error' : 'Warning'}</span>{item.message}
            </li>)}
            {assembled && <li className="ok" data-code="ok"><span className="tag">OK</span>Bench assembled and bolted.</li>}
          </ul>
          {view.components.length > 0 && <details className="cutoff-flange-list">
            <summary>Ports and flanges</summary>
            <ul>{view.components.map(({ id }) => <li key={id}>
              {partLabel(id)}
              {CATALOG[id]?.hasOut && <button type="button" disabled={readOnly}
                aria-label={`Arm output of ${partLabel(id)}`} aria-pressed={source === id}
                onClick={() => arm(source === id ? null : id)}>Output</button>}
              {CATALOG[id]?.hasIn && <button type="button" disabled={readOnly || !source || source === id}
                aria-label={`Connect to input of ${partLabel(id)}`}
                onClick={() => { if (source) connect(source, id); }}>Input</button>}
            </li>)}</ul>
            <ul>{view.links.map(wire => <li key={`${wire.from}:${wire.to}`}>
              {partLabel(wire.from)} to {partLabel(wire.to)} · {wire.bolted ? 'Bolted' : 'Loose'}
              <button type="button" disabled={readOnly} onClick={() => toggleBolt(wire)}>{wire.bolted ? 'Loosen' : 'Bolt'}</button>
              <button type="button" disabled={readOnly}
                onClick={() => setLinks(view.links.filter(item => item.from !== wire.from || item.to !== wire.to))}>Disconnect</button>
            </li>)}</ul>
          </details>}
        </section>
        <CutoffReadouts view={view} {...(previewStore ? { previewStore } : {})} />
        <section className="panel">
          <h2>Instrument panels</h2>
          <div className="inst-grid" data-role="panels">
            {components.filter(({ id }) => canUse(view, id) && controls.some(control => control.component === id))
              .map(({ id }) => <section className="inst" key={id}>
                <div className="inst-head"><span className="inst-thumb"><PartImage id={id} /></span><h3>{partLabel(id)}</h3></div>
                <div className="inst-body">{controls.filter(control => control.component === id).map(control =>
                  <CutoffControl key={control.id} control={control} view={view} readOnly={readOnly} commit={commit}
                    preview={preview} clearPreview={clearPreview} />)}</div>
              </section>)}
            {view.components.length === 0 && <p className="inst-empty">Place equipment to show its controls.</p>}
          </div>
        </section>
      </div>
    </div>
    <div className="lower">
      <h2 className="cutoff-print-heading">WR-90 cutoff frequency</h2>
      <CutoffObservations view={view} readOnly={readOnly} onFrequency={() => commit([{ type: 'recordFrequency' }])}
        onMinimum={() => commit([{ type: 'recordMinimum' }])} />
      <CutoffWorksheet submission={view.submission} allowed={view.allowed.submit} pending={pending} readOnly={readOnly} submit={submit}
        {...(reportUrl ? { reportUrl } : {})} />
    </div>
    <details className="drawer">
      <summary>Theory and aim</summary>
      <div className="drawer-body">
        <p>Measure the guide wavelength and cutoff frequency of a WR-90 rectangular waveguide in its dominant TE<sub>10</sub> mode.</p>
        <p>Adjacent voltage minima are half a guide wavelength apart. With the frequency and guide wavelength measured,
          the cutoff follows from the rectangular waveguide dispersion relation.</p>
      </div>
    </details>
    <div className="sr-only" aria-live="polite" data-role="live">{benchMessage}</div>
    <div className="sr-only" aria-live="polite">{meterMessage}</div>
    <div className="sr-only" aria-live="polite">{recordTotal > 0 && (
      latestFrequency && (!latestMinimum || latestFrequency.t > latestMinimum.t)
        ? `Frequency recorded at ${(latestFrequency.f_user_Hz / 1e9).toFixed(4)} GHz.`
        : latestMinimum && `Minimum recorded at ${latestMinimum.x_mm.toFixed(2)} millimetres.`
    )}</div>
  </div>;
}

export default CutoffBench;
