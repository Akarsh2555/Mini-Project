import type { PracticalConfigSnapshot, RunAction, RunView, SubmitAnswers } from '@lab/contracts';
import { answerControl, practicalModels, type PracticalControl, type PracticalReadings, type PracticalSnapshot } from '@lab/engine';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { PracticalReadout } from '../../practical-panel';
import { drawPracticalPlot, type PracticalPlot } from '../../practical-plot';
import { instrumentNames } from '../../practical-bench-view';
import { measuredSmithPoint } from '../../smith-chart';
import { Knob } from './Instruments';
import { PracticalDeviceImage, PracticalPalette, PracticalScene, usePracticalWiring } from './practical-scene';
import { formatPracticalReading, practicalLiveFields, practicalPresentations } from './practical-view';
import { SmithChart } from './SmithChart';

interface PreviewStore {
  get: () => RunView;
  subscribe: (listener: () => void) => () => void;
}

interface BenchProps {
  config: PracticalConfigSnapshot;
  view: PracticalSnapshot;
  commit: (actions: readonly RunAction[]) => void;
  preview: (actions: readonly RunAction[]) => void;
  clearPreview: () => void;
  submit: (answers: SubmitAnswers) => void;
  pending: boolean;
  readOnly: boolean;
  scope?: ReactNode;
  reportUrl?: string;
  onReset?: () => void;
  previewStore?: PreviewStore;
}

interface SettingProps {
  control: PracticalControl;
  value: number;
  disabled: boolean;
  onCommit: (value: number) => void;
  onPreview: (value: number) => void;
  onCancel: () => void;
}

function Setting({ control, value, disabled, onCommit, onPreview, onCancel }: SettingProps) {
  const { id, label, unit, options, min, max, step, pageStep, turns } = control;
  const title = `${label}${unit ? ` (${unit})` : ''}`;
  const numeric = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (numeric.current && document.activeElement !== numeric.current) numeric.current.value = String(value);
  }, [value]);

  if (options) return <label className="practical-control">{title}
    <select data-setting={id} value={value} disabled={disabled}
      onChange={(event) => onCommit(Number(event.currentTarget.value))}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>;

  return <fieldset className="practical-control">
    <legend>{title}</legend>
    <Knob id={id} label={title} min={min} max={max} step={step} value={value} disabled={disabled}
      linear={id === 'carriage_mm' || id === 'shortPos_mm'}
      {...(unit === undefined ? {} : { unit })} {...(pageStep === undefined ? {} : { pageStep })}
      {...(turns === undefined ? {} : { turns })} onCommit={onCommit} onPreview={onPreview} onCancel={onCancel} />
    <input type="number" ref={numeric} aria-label={`${title}, exact value`} data-setting={id} defaultValue={value}
      min={min} max={max} step={step} disabled={disabled} onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
        if (event.key === 'Escape') { event.currentTarget.value = String(value); event.currentTarget.blur(); }
      }} onBlur={(event) => {
        const input = event.currentTarget;
        const updated = input.valueAsNumber;
        if (!Number.isFinite(updated) || updated < min || updated > max) { input.value = String(value); return; }
        if (updated !== value) onCommit(updated);
      }} />
  </fieldset>;
}

function ReadingTiles({ fields, values, preview }: {
  fields: readonly PracticalReadout[]; values: PracticalReadings; preview?: boolean;
}) {
  return <>{fields.map((item) => <div key={item.key}><dt>{item.label}</dt>
    <dd data-preview-key={preview ? item.key : undefined}>{formatPracticalReading(values, item) ?? '—'}</dd></div>)}</>;
}

function usePreviewPainter(
  scope: PreviewStore | undefined,
  view: PracticalSnapshot,
  liveFields: readonly PracticalReadout[],
  stageFields: readonly PracticalReadout[],
  plot: PracticalPlot | undefined,
) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = container.current;
    if (!host) return;
    const canvas = host.querySelector<HTMLCanvasElement>('canvas[data-practical="plot"]');
    const stageMap = new Map(stageFields.map((reading) => [reading.key, reading]));
    const liveMap = new Map(liveFields.map((reading) => [reading.key, reading]));
    let frame: number | undefined;
    const paint = () => {
      frame = undefined;
      const sensed = scope?.get();
      const { readings, results } = sensed && 'values' in sensed ? sensed : view;
      const values = { ...results, ...readings };
      for (const el of host.querySelectorAll<HTMLElement>('[data-preview-key]')) {
        const isMeter = el.dataset['previewFormat'] === 'meter';
        const field = (isMeter ? liveMap : stageMap).get(el.dataset['previewKey'] ?? '');
        if (!field) continue;
        const display = isMeter ? { ...field, unit: '' } : field;
        const next = formatPracticalReading(values, display) ?? '—';
        if (el.textContent !== next) el.textContent = next;
      }
      if (canvas && plot) {
        const xs = readings[plot.x];
        const ys = readings[plot.y];
        if (Array.isArray(xs) && Array.isArray(ys)) drawPracticalPlot(canvas, xs, ys);
        else if (canvas.width !== 0) canvas.width = 0;
      }
    };
    const schedule = () => { if (frame === undefined) frame = requestAnimationFrame(paint); };
    const unsubscribe = scope?.subscribe(schedule);
    const observer = canvas && typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : undefined;
    if (canvas) observer?.observe(canvas);
    schedule();
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      observer?.disconnect();
      unsubscribe?.();
    };
  }, [scope, view, liveFields, stageFields, plot]);
  return container;
}

export function PracticalBench({ config, view, commit, preview, clearPreview, submit, pending, readOnly, scope, reportUrl, onReset, previewStore }: BenchProps) {
  const presentation = practicalPresentations[config.experimentId];
  const steps = presentation.stages;
  const complete = (step: typeof steps[number]) => (step.requires ?? []).every((key) => view.records.some((record) => record.key === key));
  const firstMissing = steps.findIndex((step) => !complete(step));
  const highest = firstMissing < 0 ? steps.length - 1 : firstMissing;
  const [selected, setSelected] = useState(highest);
  const stageIndex = Math.min(selected, highest);
  const step = steps[stageIndex] ?? steps[0];
  if (!step) throw new Error('The practical requires at least one step.');
  const model = practicalModels.get(config.experimentId);
  const controls = model?.controls.filter((control) => step.controls?.includes(control.id)) ?? [];
  const boxes = [...new Set(controls.map((control) => control.component))];
  const wiring = usePracticalWiring(view.bench, commit);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusAfterChange = useRef(false);
  const open = (index: number) => {
    if (index < 0 || index > highest || index === stageIndex) return;
    focusAfterChange.current = true;
    setSelected(index);
  };
  useEffect(() => {
    if (focusAfterChange.current) { heading.current?.focus(); focusAfterChange.current = false; }
  }, [stageIndex]);

  const live = practicalLiveFields(config.experimentId);
  const workbench = usePreviewPainter(previewStore, view, live, step.readings ?? [], step.plot);
  const captures = new Map(steps.flatMap((item) => (item.records ?? []).map((record) => [record.key, { ...record, readings: item.readings ?? [] }] as const)));
  const captureName = (key: string) => (captures.get(key)?.label ?? key).replace(/^Record\s+/i, '');
  const checked = Boolean(view.checks?.length);
  const verified = checked && view.checks?.every(({ passed }) => passed);
  const answerKeys = new Set(config.config.bench.answers.map(({ key }) => key));
  const answerFields = (presentation.results ?? []).filter(({ key }) => answerKeys.has(key));
  const displayedResults = (presentation.results ?? []).filter((result) =>
    (!result.afterCheck || verified) && (!answerKeys.has(result.key) || checked) &&
    formatPracticalReading(view.results, result) !== undefined);
  const showWorksheet = stageIndex === steps.length - 1 && steps.every(complete) && answerFields.length > 0 &&
    answerFields.every(({ key }) => typeof view.results[key] === 'number');
  const answerSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    submit(Object.fromEntries(answerFields.map(({ key, scale = 1 }) => [key, Number(data.get(key)) / scale])));
  };
  const controlAction = (id: string, value: number): readonly RunAction[] => [{ type: 'control', id, value }];
  const savedCount = view.records.length;
  const detectorField = live[0];
  const detectorReading = detectorField ? formatPracticalReading(view.readings, detectorField) : undefined;

  return <div>
    <header className="topbar"><div className="brand">
      <h1 tabIndex={-1}>{presentation.title}</h1><p className="sim-note">{presentation.description}</p>
    </div></header>
    <div className="page"><div className="workspace">
    <aside className="sidebar">
      <nav className="panel guide-panel practical-steps" aria-label="Experiment steps">
        <h2>Experiment steps</h2>
        <ol data-practical="steps">{steps.map((item, index) => {
          const active = index === stageIndex;
          return <li key={item.title}>
            <button data-step={index} data-active={active ? '' : undefined} aria-current={active ? 'step' : undefined}
              disabled={index > highest} onClick={() => open(index)}>
              {item.title}<small>{active ? checked && index === steps.length - 1 ? 'Complete' : 'Current'
                : item.requires?.length && complete(item) ? 'Done' : ''}</small>
            </button>
          </li>;
        })}</ol>
      </nav>
      <PracticalPalette config={config.config.bench} wiring={wiring} disabled={readOnly} />
    </aside>
    <div className="stage practical-main">
      <div className="stage practical-workbench" ref={workbench}>
        {scope}
        <PracticalScene config={config.config.bench} wiring={wiring} disabled={readOnly} />
        <section className="panel">
          <h2>Readouts</h2>
          <div className="readouts" data-practical="bench-readouts">
            {live.map((field) => <div className="readout" key={field.key}>
              <div className="v" data-live-value={field.key} data-preview-key={field.key} data-preview-format="meter">
                {formatPracticalReading(view.readings, { ...field, unit: '' }) ?? '—'}
              </div>
              <div className="k">{field.label} ({field.unit})</div>
            </div>)}
          </div>
        </section>
        <section className="panel" data-practical="stage">
          <h2 ref={heading} tabIndex={-1}>{step.title}</h2>
          <ol className="practical-instructions">{step.instructions.map((line) => <li key={line}>{line}</li>)}</ol>
          <div className="inst-grid practical-controls">
            {boxes.map((component) => <section className="inst" key={component}>
              <header className="inst-head"><span className="inst-thumb"><PracticalDeviceImage device={component} /></span>
                <h3>{instrumentNames[component] ?? component}</h3></header>
              <div className="inst-body">
                {controls.filter((control) => control.component === component).map((control) => <Setting key={control.id}
                  control={control} value={view.values[control.id] ?? control.initial} disabled={readOnly}
                  onCommit={(value) => commit(controlAction(control.id, value))}
                  onPreview={(value) => preview(controlAction(control.id, value))} onCancel={clearPreview} />)}
              </div>
            </section>)}
          </div>
          {!!step.readings?.length && <dl className="practical-readouts" data-practical="readings">
            <ReadingTiles fields={step.readings} values={{ ...view.results, ...view.readings }} preview />
          </dl>}
          {step.plot && <figure className="practical-plot"><canvas data-practical="plot" role="img" aria-label={`${step.plot.yLabel} versus ${step.plot.xLabel}`} />
            <figcaption>{step.plot.xLabel} (horizontal) · {step.plot.yLabel} (vertical)</figcaption></figure>}
          {step.smithChart && <SmithChart interactive={!readOnly} measured={verified ? measuredSmithPoint(view.results) : null} />}
          <div className="practical-actions">
            {(step.records ?? []).map(({ key, label }) => <button key={key} data-record={key}
              disabled={readOnly || pending || !view.bench?.ready} onClick={() => commit([{ type: 'record', key }])}>
              {view.records.some((record) => record.key === key) ? `Update ${captureName(key)}` : label}
            </button>)}
            {stageIndex > 0 && <button data-practical="previous" onClick={() => open(stageIndex - 1)}>Previous</button>}
            {stageIndex < steps.length - 1 && <button data-practical="next" className="primary"
              disabled={pending || stageIndex + 1 > highest} onClick={() => open(stageIndex + 1)}>Next step</button>}
            {onReset && <button data-practical="reset" disabled={pending} onClick={onReset}>Reset experiment</button>}
          </div>
          <p className="sr-only" aria-live="polite">{detectorReading ? `Detector ${detectorReading}. ` : ''}
            {savedCount ? `${savedCount} saved observation${savedCount === 1 ? '' : 's'}.` : 'No observations saved.'}</p>
        </section>
      </div>
      {!!view.records.length && <section className="panel" data-practical="observations">
        <div className="practical-actions"><h2>Observations</h2>
          {reportUrl && <a href={reportUrl} className="report-download" data-practical="download">Download CSV</a>}
        </div>
        <dl data-practical="records">{view.records.map((record) => <div key={record.key}>
          <dt>{captureName(record.key)}</dt>
          <dd>{(captures.get(record.key)?.readings ?? []).flatMap((field) => {
            const value = formatPracticalReading(record.readings, field);
            return value === undefined ? [] : [`${field.label} ${value}`];
          }).join(' · ')}</dd>
        </div>)}</dl>
      </section>}
      {!!displayedResults.length && <section className="panel" data-practical="outcome">
        <h2>Calculated results</h2>
        <dl className="practical-readouts" data-practical="results"><ReadingTiles fields={displayedResults} values={view.results} /></dl>
      </section>}
      {showWorksheet && <section className="panel" data-practical="worksheet">
        <h2>Calculation worksheet</h2>
        <form data-practical="answer-form" onSubmit={answerSubmit}>
          <div className="practical-answers">
            {answerFields.map(({ key, label, unit, scale = 1, signed }) => {
              const saved = view.values[answerControl(key)];
              return <label className="practical-control" key={key}>{label}{unit ? ` (${unit})` : ''}
                <input type="number" required min={signed ? undefined : 0} step="any" name={key} data-answer={key}
                  defaultValue={saved === undefined ? '' : saved * scale} disabled={readOnly} />
              </label>;
            })}
          </div>
          <button className="primary" data-practical="verify" disabled={pending || readOnly}>Submit calculations</button>
        </form>
        <ul className="practical-checks" data-practical="checks" aria-live="polite">{view.checks?.map(({ key, passed }) => <li key={key} data-passed={passed}>
          {answerFields.find((item) => item.key === key)?.label ?? key} {passed ? 'is within tolerance.' : 'is outside tolerance. Check the formula and units.'}
        </li>)}</ul>
      </section>}
      <p className="practical-reference">NV9004 Microwave Test Bench manual · pages {presentation.manualPages}</p>
    </div>
  </div></div></div>;
}
