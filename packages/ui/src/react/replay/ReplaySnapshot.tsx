import type { ExperimentDetails, ExperimentId, ReplayFrame, RunView } from '@lab/contracts';
import type { PracticalId, PracticalSnapshot } from '@lab/engine';
import { memo, useEffect, useRef } from 'react';
import { drawScope, periodOf, signalLevels, triggerPhase, type ScopeSettings, type ScopeSignal } from '../../cro';
import { instrumentNames } from '../../practical-bench-view';
import { formatPracticalReading, practicalLiveFields, practicalPresentations, practicalScopeSignal } from '../lab/practical-view';

type Control = ExperimentDetails['controls'][number];
type ValueRow = readonly [string, string];

const words = (text: string) => {
  const label = text.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_:-]+/g, ' ').toLowerCase();
  return label.charAt(0).toUpperCase() + label.slice(1);
};
const deviceLabel = (id: string) => instrumentNames[id] ?? words(id);
const formatNumber = (value: number) => value.toLocaleString('en', { maximumSignificantDigits: 7 });

function formatControl(control: Control | undefined, value: unknown) {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const option = control && 'options' in control ? control.options?.find((option) => option.value === value) : undefined;
  return option?.label ?? `${formatNumber(value)}${control?.unit ? ` ${control.unit}` : ''}`;
}

function captureLabel(id: ExperimentId, key: string) {
  if (key === 'verify-calculations') return 'Submit calculations';
  if (id !== 'cutoff-frequency') {
    const record = practicalPresentations[id].stages.flatMap((stage) => stage.records ?? []).find((record) => record.key === key);
    if (record) return record.label;
  }
  return words(key);
}

export function describeEvent(experiment: ExperimentDetails, frame: ReplayFrame): string {
  const payload = frame.event?.payload;
  const controlId = payload?.['id'];
  const key = payload?.['key'];
  switch (frame.eventType) {
    case 'control': {
      if (typeof controlId !== 'string') return 'Adjust instrument';
      const value = payload?.['value'];
      if (controlId === 'bench:assemble') return 'Assemble bench';
      if (controlId.startsWith('bench:place:')) return `${value === 1 ? 'Place' : 'Remove'} ${deviceLabel(controlId.slice('bench:place:'.length))}`;
      if (controlId.startsWith('bench:wire:')) return value === 0 ? 'Disconnect cable' : 'Connect cable';
      if (controlId.startsWith('bench:bolt:')) return value === 1 ? 'Tighten flange' : 'Loosen flange';
      if (controlId.startsWith('answer:')) {
        const answer = experiment.id === 'cutoff-frequency' ? undefined
          : practicalPresentations[experiment.id].results?.find((field) => field.key === controlId.slice('answer:'.length));
        return answer ? `Enter ${answer.label.toLowerCase()}` : 'Enter calculation';
      }
      const control = experiment.controls.find(({ id }) => id === controlId);
      return `${control?.label ?? words(controlId)} · ${formatControl(control, value)}`;
    }
    case 'place': return 'Arrange bench instruments';
    case 'link': return 'Update bench connections';
    case 'recordFrequency': return 'Record frequency';
    case 'recordMinimum': return 'Record minimum';
    case 'record': return typeof key === 'string' ? captureLabel(experiment.id, key) : 'Record observation';
    case 'submit': return 'Submit calculations';
    default: return words(frame.eventType);
  }
}

function ReplayTrace({ signal }: { signal: ScopeSignal }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [low, high] = signalLevels(signal, 'DC');
  const period = periodOf(signal);
  const voltsPerDiv = Math.max(0.0005, Math.max(Math.abs(low), Math.abs(high)) / 3);
  const timePerDiv_s = period / 5;

  useEffect(() => {
    if (!canvas.current) return;
    const options: ScopeSettings = {
      coupling: 'DC', focus: 1, intensity: 1, edge: 'rising', horizontalDiv: 0, verticalDiv: 0,
      trigger: 'auto', trigger_V: null, spectrum: false, timePerDiv_s, voltsPerDiv,
    };
    drawScope(canvas.current, signal, options, triggerPhase(signal, options) ?? 0);
  }, [signal, timePerDiv_s, voltsPerDiv]);

  return <figure className="replay-trace">
    <div className="scope-screen">
      <canvas ref={canvas} width={640} height={220} role="img" aria-label="Oscilloscope trace at this replay position" />
    </div>
    <figcaption>
      {signal.amOn && signal.ac_V > 0 ? `${formatNumber(1 / period)} Hz · ${formatNumber(signal.ac_V * 1000)} mV peak-to-peak`
        : `Steady level · ${formatNumber(signal.dc_V * 1000)} mV`}
      {' · '}{formatNumber(voltsPerDiv * 1000)} mV/div · {formatNumber(timePerDiv_s * 1000)} ms/div
    </figcaption>
  </figure>;
}

function Values({ rows }: { rows: readonly ValueRow[] }) {
  return <dl className="replay-values">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function PracticalObservations({ id, view }: { id: PracticalId; view: PracticalSnapshot }) {
  const stages = practicalPresentations[id].stages;
  return <ul>{view.records.map(({ key, readings }) => {
    const fields = stages.find((stage) => stage.records?.some((record) => record.key === key))?.readings;
    const values = fields?.flatMap((field) => {
      const value = formatPracticalReading(readings, field);
      return value === undefined ? [] : [`${field.label} ${value}`];
    });
    return <li key={key}>{captureLabel(id, key)}{values?.length ? ` · ${values.join(' · ')}` : ''}</li>;
  })}</ul>;
}

export const ReplaySnapshot = memo(function ReplaySnapshot({ experiment, view }: { experiment: ExperimentDetails; view: RunView }) {
  const id = experiment.id;
  const cutoff = 'outputs' in view;
  const readings: ValueRow[] = cutoff ? [
    ['Detector', `${formatNumber(view.meter_V * 1000)} mV`],
    ['Beam current', `${formatNumber(view.outputs.supplyCurrent_A * 1000)} mA`],
    ['Source power', `${formatNumber(view.outputs.sourcePower_W * 1000)} mW`],
    ['Wavemeter reading', `${formatNumber(view.drumFrequency_Hz / 1e9)} GHz`],
  ] : id === 'cutoff-frequency' ? [] : practicalLiveFields(id).map((field) =>
    [field.label, formatPracticalReading(view.readings, field) ?? '—']);
  const signal: ScopeSignal | undefined = cutoff ? {
    ac_V: view.outputs.acAmplitude_V, dc_V: view.outputs.dcLevel_V, amOn: view.controls['amOn'] === true,
  } : id === 'cutoff-frequency' ? undefined : practicalScopeSignal(id, view);
  const settings = cutoff ? view.controls : view.values;
  const placed = cutoff ? view.components.map(({ id }) => id) : (view.bench?.installed ?? []);
  const connections = cutoff ? view.links : (view.bench?.connections ?? []).flatMap((connection) => {
    const wires = experiment.config.experimentId === 'cutoff-frequency' ? [] : experiment.config.config.bench.wires;
    const from = wires[connection.from]?.from;
    const to = wires[connection.to]?.to;
    return from && to ? [{ from, to, bolted: connection.bolted }] : [];
  });
  const recorded = cutoff ? view.freq.length + view.readings.length : view.records.length;
  const controls: ValueRow[] = experiment.controls.filter((control) => settings[control.id] !== undefined)
    .map((control) => [control.label, formatControl(control, settings[control.id])]);

  return <section className="replay-snapshot" aria-labelledby="replay-snapshot-heading">
    <h2 id="replay-snapshot-heading">Bench state</h2>
    <p>{cutoff ? words(view.stage) : view.bench?.ready ? 'Bench assembled and bolted' : 'Bench setup in progress'}</p>
    <Values rows={readings} />
    {signal && <ReplayTrace signal={signal} />}
    <details open>
      <summary>Instruments and connections</summary>
      {placed.length ? <p>{placed.map(deviceLabel).join(', ')}</p> : <p>No instruments placed.</p>}
      {connections.length > 0 && <ul>{connections.map(({ from, to, bolted }) => <li key={`${from}:${to}`}>
        {deviceLabel(from)} to {deviceLabel(to)} · {bolted ? 'Bolted' : 'Loose'}
      </li>)}</ul>}
    </details>
    <details>
      <summary>Instrument settings</summary>
      <Values rows={controls} />
    </details>
    <details open>
      <summary>Recorded observations ({recorded})</summary>
      {recorded === 0 ? <p>No observations recorded.</p> : cutoff ? <ul>
        {view.freq.map(({ f_user_Hz, drum_mm, t }, index) => <li key={`frequency:${t}:${index}`}>
          Frequency {formatNumber(f_user_Hz / 1e9)} GHz · drum {formatNumber(drum_mm)} mm
        </li>)}
        {view.readings.map(({ x_mm, reading_V, t }, index) => <li key={`minimum:${t}:${index}`}>
          Minimum at {formatNumber(x_mm)} mm · {formatNumber(reading_V * 1000)} mV
        </li>)}
      </ul> : id !== 'cutoff-frequency' && <PracticalObservations id={id} view={view} />}
    </details>
  </section>;
});
