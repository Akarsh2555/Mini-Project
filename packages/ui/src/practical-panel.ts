import { answerControl, checkRecord, practicalBench, type PracticalAction, type PracticalControl, type PracticalId, type PracticalModel, type PracticalReadings } from '@lab/engine';
import type { ScopeSignal } from './cro';
import { mountKnob, type KnobHandle } from './knob';
import { escapeHtml } from './markup';
import { imagery, instrumentNames, mountPracticalBench, practicalBenchMarkup, practicalPalette } from './practical-bench-view';
import type { PracticalClient } from './practical-client';
import { drawPracticalPlot, type PracticalPlot } from './practical-plot';
import { mountScope, scopeMarkup } from './scope-panel';
import { measuredSmithPoint, mountSmithChart } from './smith-chart';

export interface PracticalReadout {
  key: string;
  label: string;
  unit?: string;
  digits?: number;
  scale?: number;
  signed?: boolean;
  afterCheck?: boolean;
}

interface PracticalStage {
  title: string;
  instructions: readonly string[];
  controls?: readonly string[];
  readings?: readonly PracticalReadout[];
  records?: readonly { key: string; label: string }[];
  requires?: readonly string[];
  plot?: PracticalPlot;
  smithChart?: boolean;
}

export interface PracticalPresentation {
  id: PracticalId;
  title: string;
  description: string;
  manualPages: string;
  stages: readonly PracticalStage[];
  results?: readonly PracticalReadout[];
}

function formatted(readings: PracticalReadings, field: PracticalReadout): string | undefined {
  const value = readings[field.key];
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `${(value * (field.scale ?? 1)).toFixed(field.digits ?? 2)}${field.unit ? ` ${field.unit}` : ''}`;
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return undefined;
}

function tiles(fields: readonly PracticalReadout[], values: PracticalReadings): string {
  return fields.map((item) => `<div><dt>${escapeHtml(item.label)}</dt><dd>${escapeHtml(formatted(values, item) ?? '—')}</dd></div>`).join('');
}

function knob(control: PracticalControl, value: number): string {
  const { label, id, unit, min, max, step, options } = control;
  const title = escapeHtml(`${label}${unit ? ` (${unit})` : ''}`);
  if (options) return `<label class="practical-control">${title}<select data-setting="${id}">${options.map((o) =>
    `<option value="${o.value}" ${o.value === value ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}</select></label>`;
  const attrs = `min="${min}" max="${max}" step="${step}" value="${value}"`;
  return `<fieldset class="practical-control"><legend>${title}</legend>
    <div class="knob-host" data-dial="${id}"><div class="knob"></div><div class="knob-readout"></div></div>
    <input type="number" aria-label="${title}, exact value" data-setting="${id}" ${attrs}>
  </fieldset>`;
}

function instrumentControls(controls: readonly PracticalControl[], values: Readonly<Record<string, number>>): string {
  const groups = [...new Set(controls.map(({ component }) => component))];
  return groups.map((group) => `<section class="inst"><header class="inst-head">
    <span class="inst-thumb">${imagery(group)}</span><h3>${escapeHtml(instrumentNames[group] ?? group)}</h3></header>
    <div class="inst-body">${controls.filter(({ component }) => component === group)
      .map((control) => knob(control, values[control.id] ?? control.initial)).join('')}</div></section>`).join('');
}

function scopeSignal(id: PracticalId, readings: PracticalReadings, fm: boolean): ScopeSignal {
  const number = (key: string): number => {
    const value = readings[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  };
  if (id === 'klystron-tuning') {
    const dc_V = number('detector_mV') / 1000;
    const ac_V = number('envelope_mVpp') / 1000;
    const sweep = readings['scopeTrace_mV'];
    return { dc_V, ac_V, amOn: ac_V > 0, modulation_Hz: number('modulation_Hz'),
      ...(fm && Array.isArray(sweep) ? { trace_mV: sweep } : { low_V: dc_V - ac_V / 2 }) };
  }
  const ac_V = number('acAmplitude_V');
  return { ac_V, dc_V: number('dcLevel_V'), amOn: ac_V > 0 };
}

function liveFields(id: PracticalId): readonly PracticalReadout[] {
  const klystron = id === 'klystron-tuning';
  return [
    { key: klystron ? 'detector_mV' : id === 'waveguide-measurement' ? 'acAmplitude_V' : 'detectorV_V',
      label: 'Detector', unit: 'mV', scale: klystron ? 1 : 1000 },
    { key: 'dip_dB', label: 'Frequency-meter dip', unit: 'dB' },
    { key: klystron ? 'beamCurrent_mA' : id === 'waveguide-measurement' ? 'beamCurrent_A' : 'current_A',
      label: 'Beam current', unit: 'mA', scale: klystron ? 1 : 1000 },
    { key: klystron ? 'sourcePower_mW' : 'sourcePower_W', label: 'Source power', unit: 'mW', scale: klystron ? 1 : 1000 },
  ];
}

export function mountPractical(root: HTMLElement, presentation: PracticalPresentation, model: PracticalModel, client: PracticalClient): void {
  const steps = presentation.stages;
  const fields = liveFields(presentation.id);
  const captureLabels = new Map(steps.flatMap((step) => (step.records ?? []).map(({ key, label }) => [key, label] as const)));
  const observationLabel = (key: string) => (captureLabels.get(key) ?? key).replace(/^Record\s+/i, '');
  const fieldsByCapture = new Map(steps.flatMap((step) => (step.records ?? []).map(({ key }) => [key, step.readings ?? []] as const)));
  const answerKeys = new Set(practicalBench(presentation.id).answers.map(({ key }) => key));
  const answers = (presentation.results ?? []).filter(({ key }) => answerKeys.has(key));
  const dials = new Map<string, KnobHandle>();
  let stageIndex = 0;
  const pending: PracticalAction[] = [];
  let saving = false;
  let smithChart: ReturnType<typeof mountSmithChart> | undefined;

  const completed = (step: PracticalStage) => (step.requires ?? []).every((key) => client.snapshot.records.some((r) => r.key === key));
  const canOpen = (index: number) => steps.slice(0, index).every(completed);
  // On a return visit, resume at the first measurement that still needs an observation.
  if (client.snapshot.records.length) {
    const incomplete = steps.findIndex((step) => !completed(step));
    stageIndex = incomplete < 0 ? steps.length - 1 : incomplete;
  }

  root.innerHTML = `<header class="topbar"><div class="brand"><h1 tabindex="-1">${escapeHtml(presentation.title)}</h1>
      <div class="sim-note">${escapeHtml(presentation.description)}</div></div></header>
    <div class="page"><div class="workspace"><aside class="sidebar">
    <nav class="panel guide-panel practical-steps" aria-label="Experiment steps"><h2>Experiment steps</h2><ol data-practical="steps"></ol></nav>
    ${practicalPalette}</aside>
    <div class="stage practical-main"><div class="stage practical-workbench">${scopeMarkup(presentation.id)}${practicalBenchMarkup(presentation.id)}
    <section class="panel"><h2>Readouts</h2><div class="readouts" data-practical="bench-readouts">${fields.map(({ label, key, unit }) =>
      `<div class="readout"><div class="v" data-live-value="${key}">0.00</div><div class="k">${label} (${unit})</div></div>`).join('')}</div></section>
    <section class="panel" data-practical="stage"></section>
    <p class="practical-status" role="status" data-practical="status"></p></div>
    <section class="panel" data-practical="observations" hidden><div class="practical-actions"><h2>Observations</h2><button data-practical="download">Download CSV</button></div><dl data-practical="records"></dl></section>
    <section class="panel" data-practical="outcome" hidden><h2>Calculated results</h2><dl class="practical-readouts" data-practical="results"></dl></section>
    <section class="panel" data-practical="worksheet" hidden><h2>Calculation worksheet</h2>
      <form data-practical="answer-form"><div class="practical-answers">${answers.map(({ key, label, unit, scale, signed }) =>
        `<label class="practical-control">${escapeHtml(label)}${unit ? ` (${escapeHtml(unit)})` : ''}<input type="number" required ${signed ? '' : 'min="0"'} step="any"
          data-answer="${key}" value="${client.snapshot.values[answerControl(key)] === undefined ? '' : (client.snapshot.values[answerControl(key)] ?? 0) * (scale ?? 1)}"></label>`).join('')}</div>
        <button class="primary" data-practical="verify">Check answers</button></form>
      <ul class="practical-checks" data-practical="checks" aria-live="polite"></ul></section>
    <p class="practical-reference">NV9004 Microwave Test Bench manual · pages ${escapeHtml(presentation.manualPages)}</p></div></div></div>`;
  const query = <T extends HTMLElement = HTMLElement>(role: string) => root.querySelector<T>(`[data-practical="${role}"]`);
  const stageHost = query('stage');
  if (!stageHost) return;
  const currentStage = stageHost;
  const status = (message: string) => { const el = query('status'); if (el) el.textContent = message; };
  const renderPlot = (): void => {
    const definition = steps[stageIndex]?.plot;
    const chart = query<HTMLCanvasElement>('plot');
    if (!definition || !chart) return;
    const series = client.snapshot.readings;
    const xs = series[definition.x];
    const ys = series[definition.y];
    if (Array.isArray(xs) && Array.isArray(ys)) drawPracticalPlot(chart, xs, ys);
  };
  const observer = new ResizeObserver(renderPlot);
  observer.observe(currentStage);
  const paintBench = mountPracticalBench(root, presentation.id, () => client.snapshot, dispatch);
  const refreshScope = mountScope(root, () => scopeSignal(presentation.id, client.snapshot.readings,
    client.snapshot.values['mode'] === 2), () => {});

  function update(): void {
    const step = steps[stageIndex];
    if (!step) return;
    const { readings, values, records, results, checks = [] } = client.snapshot;
    const verified = checks.length === answers.length && checks.every(({ passed }) => passed);
    smithChart?.showMeasured(verified ? measuredSmithPoint(results) : null);
    paintBench();
    refreshScope();
    for (const field of fields) {
      const output = root.querySelector<HTMLElement>(`[data-live-value="${field.key}"]`);
      const raw = readings[field.key];
      if (output) output.textContent = typeof raw === 'number' ? (raw * (field.scale ?? 1)).toFixed(field.digits ?? 2) : '—';
    }
    const current = fields.find(({ label }) => label === 'Beam current');
    const monitor = root.querySelector('[data-role="supply-current"]');
    if (monitor && current) monitor.textContent = formatted(readings, { ...current, digits: 3 }) ?? '—';
    const mode = root.querySelector('[data-role="active-mode"]');
    const modeIndex = readings['klystronMode'];
    if (mode) mode.textContent = typeof modeIndex === 'number' ? `Mode ${modeIndex} active` : 'Source idle';
    const list = query('steps');
    if (list) {
      list.querySelectorAll<HTMLButtonElement>('button').forEach((button, i) => {
        button.disabled = !canOpen(i);
        button.toggleAttribute('data-active', i === stageIndex);
        if (i === stageIndex) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
        const mark = button.querySelector('small');
        const stage = steps[i];
        if (mark) mark.textContent = i === stageIndex ? (stage && completed(stage) && i === steps.length - 1 && verified ? 'Complete' : 'Current')
          : stage?.requires?.length && completed(stage) ? 'Done' : '';
      });
    }
    for (const input of currentStage.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-setting]')) {
      const id = input.dataset['setting'];
      if (!id || document.activeElement === input || pending.some((action) => action.type === 'control' && action.id === id)) continue;
      input.value = String(values[id] ?? '');
    }
    for (const [id, handle] of dials) {
      const value = values[id];
      if (value !== undefined && !pending.some((action) => action.type === 'control' && action.id === id) && value !== handle.value) handle.set(value);
    }
    const live = query('readings');
    if (live) live.innerHTML = tiles(step.readings ?? [], { ...results, ...readings });
    const next = query<HTMLButtonElement>('next');
    if (next) next.disabled = saving || !completed(step);
    currentStage.querySelectorAll<HTMLButtonElement>('[data-record]').forEach((button) => {
      const key = button.dataset['record'] ?? '';
      button.textContent = records.some((r) => r.key === key) ? `Update ${observationLabel(key)}` : captureLabels.get(key) ?? 'Record observation';
    });
    const observations = query('observations');
    const data = query('records');
    if (observations) observations.hidden = !records.length;
    if (data) data.innerHTML = records.map((r) => {
      const readings = (fieldsByCapture.get(r.key) ?? []).flatMap((field) => {
        const value = formatted(r.readings, field);
        return value === undefined ? [] : [`${field.label} ${value}`];
      });
      return `<div><dt>${escapeHtml(observationLabel(r.key))}</dt><dd>${escapeHtml(readings.join(' · '))}</dd></div>`;
    }).join('');
    const outcome = query('outcome');
    const summary = query('results');
    const resultFields = (presentation.results ?? []).filter((result) =>
      (!(answerKeys.has(result.key) || result.afterCheck) || verified) && formatted(results, result) !== undefined);
    if (outcome) outcome.hidden = !resultFields.length;
    if (summary) summary.innerHTML = tiles(resultFields, results);
    const worksheet = query('worksheet');
    if (worksheet) worksheet.hidden = stageIndex !== steps.length - 1 || !steps.every(completed) ||
      !answers.length || !answers.every(({ key }) => typeof results[key] === 'number');
    const verify = query<HTMLButtonElement>('verify');
    if (verify) verify.disabled = saving;
    const checkList = query('checks');
    const checkHtml = checks.map(({ key, passed }) =>
      `<li data-passed="${passed}">${escapeHtml(answers.find((item) => item.key === key)?.label ?? key)} ${passed ? 'is within tolerance.' : 'needs revision. Check the formula and units.'}</li>`).join('');
    if (checkList && checkList.innerHTML !== checkHtml) checkList.innerHTML = checkHtml;
    renderPlot();
  }

  function renderStage(focus: boolean): void {
    const step = steps[stageIndex];
    if (!step) return;
    const controls = model.controls.filter((control) => step.controls?.includes(control.id));
    smithChart?.dispose();
    smithChart = undefined;
    currentStage.innerHTML = `<h2 tabindex="-1">${escapeHtml(step.title)}</h2>
      <ol class="practical-instructions">${step.instructions.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ol>
      <div class="inst-grid practical-controls">${instrumentControls(controls, client.snapshot.values)}</div>
      <dl class="practical-readouts" data-practical="readings"></dl>
      ${step.plot ? `<figure class="practical-plot"><canvas data-practical="plot" role="img" aria-label="${escapeHtml(`${step.plot.yLabel} versus ${step.plot.xLabel}`)}"></canvas>
       <figcaption>${escapeHtml(step.plot.xLabel)} (horizontal) · ${escapeHtml(step.plot.yLabel)} (vertical)</figcaption></figure>` : ''}
      ${step.smithChart ? '<div data-practical="smith-chart"></div>' : ''}
      <div class="practical-actions">${(step.records ?? []).map(({ key }) => `<button data-record="${key}"></button>`).join('')}
      ${stageIndex > 0 ? '<button data-practical="previous">Previous</button>' : ''}
      ${stageIndex < steps.length - 1 ? '<button class="primary" data-practical="next">Next step</button>' : ''}
      <button data-practical="reset">Reset experiment</button></div>`;
    const chartHost = query('smith-chart');
    if (chartHost) smithChart = mountSmithChart(chartHost, true);
    dials.clear();
    for (const control of controls) {
      const host = currentStage.querySelector<HTMLElement>(`[data-dial="${control.id}"]`);
      if (!host) continue;
      const dial = mountKnob(host, { ...control, unit: control.unit ?? '', pageStep: control.pageStep ?? control.step * 10,
        value: client.snapshot.values[control.id] ?? control.initial },
      (value) => dispatch({ type: 'control', id: control.id, value }));
      dials.set(control.id, dial);
    }
    update();
    if (focus) currentStage.querySelector('h2')?.focus();
  }

  async function flush(): Promise<void> {
    if (saving) return;
    saving = true;
    update();
    try {
      while (pending.length) {
        const action = pending.shift();
        if (!action) break;
        await client.apply(action);
        if (action.type === 'reset') {
          stageIndex = 0;
          query('answer-form')?.querySelectorAll<HTMLInputElement>('[data-answer]').forEach((input) => { input.value = ''; });
          renderStage(false);
        }
        if (action.type === 'record') status(action.key === checkRecord ? 'Calculation check complete.' : `Saved ${observationLabel(action.key)}.`);
        update();
      }
    } catch (error) {
      pending.length = 0;
      status(error instanceof Error ? error.message : 'The experiment could not save the change.');
    } finally {
      saving = false;
      update();
    }
  }

  function dispatch(action: PracticalAction): void {
    const last = pending.at(-1);
    if (last?.type === 'control' && action.type === 'control' && last.id === action.id) pending.pop();
    pending.push(action);
    status('');
    void flush();
  }

  query('steps')?.replaceChildren(...steps.map((step, i) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.dataset['step'] = String(i);
    button.append(step.title, document.createElement('small'));
    li.append(button);
    return li;
  }));

  const answerForm = query<HTMLFormElement>('answer-form');
  answerForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    for (const answer of answers) {
      const input = answerForm.querySelector<HTMLInputElement>(`[data-answer="${answer.key}"]`);
      if (input) pending.push({ type: 'control', id: answerControl(answer.key), value: input.valueAsNumber / (answer.scale ?? 1) });
    }
    dispatch({ type: 'record', key: checkRecord });
  });
  root.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement) || !input.dataset['setting'] || input.type === 'range') return;
    dispatch({ type: 'control', id: input.dataset['setting'], value: input.value === '' ? NaN : Number(input.value) });
  });
  root.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('button');
    if (!button) return;
    const record = button.dataset['record'];
    if (record) { dispatch({ type: 'record', key: record }); return; }
    const role = button.dataset['practical'];
    if (role === 'reset') { dispatch({ type: 'reset' }); return; }
    if (role === 'download') { downloadObservations(presentation, client); return; }
    const next = role === 'next' ? stageIndex + 1 : role === 'previous' ? stageIndex - 1 : Number(button.dataset['step']);
    if (Number.isInteger(next) && next >= 0 && next < steps.length && canOpen(next)) {
      stageIndex = next;
      status('');
      renderStage(true);
    }
  });
  renderStage(false);
}

function downloadObservations(presentation: PracticalPresentation, client: PracticalClient): void {
  const rows: (string | number | boolean | null)[][] = [['observation', 'quantity', 'value']];
  const { checks = [], records, results } = client.snapshot;
  const observationsOnly = presentation.id === 'smith-impedance' && (!checks.length || checks.some(({ passed }) => !passed));
  const measuredFields = new Set(presentation.stages.flatMap((stage) => stage.readings?.map(({ key }) => key) ?? []));
  for (const record of records) for (const [key, value] of Object.entries(record.readings)) {
    if ((!observationsOnly || measuredFields.has(key)) && (typeof value !== 'object' || value === null)) {
      rows.push([record.key, key, value]);
    }
  }
  if (!observationsOnly) for (const [key, value] of Object.entries(results)) {
    if (typeof value !== 'object' || value === null) rows.push(['calculated', key, value]);
  }
  for (const check of checks) {
    rows.push(['submitted', check.key, check.submitted], ['within tolerance', check.key, check.passed]);
  }
  const csv = rows.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${presentation.id}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
