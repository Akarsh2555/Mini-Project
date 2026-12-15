import type { RunView } from '@lab/contracts';
import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import type { ScopeSignal } from '../../cro';
import { mountScope } from '../../scope-panel';

interface ScopeProps {
  store: { get: () => RunView; subscribe: (listener: () => void) => () => void };
  sample: (view: RunView) => ScopeSignal;
  monitor: (view: RunView) => { current_mA: number; mode: number | null };
}

const gainOptions = [
  [0.0005, '0.5 mV'], [0.001, '1 mV'], [0.002, '2 mV'], [0.005, '5 mV'], [0.01, '10 mV'],
  [0.02, '20 mV'], [0.05, '50 mV'], [0.1, '100 mV'], [0.2, '200 mV'],
] as const;
const timeOptions = [
  [0.0001, '0.1 ms'], [0.0002, '0.2 ms'], [0.0005, '0.5 ms'], [0.001, '1 ms'], [0.002, '2 ms'],
] as const;

function adjustRange(event: KeyboardEvent<HTMLInputElement>) {
  const input = event.currentTarget;
  const step = Number(input.step);
  const delta = step * (event.shiftKey ? 10 : 1);
  const previous = input.valueAsNumber;
  const min = Number(input.min);
  const max = Number(input.max);
  const value = {
    ArrowLeft: previous - delta, ArrowDown: previous - delta, ArrowRight: previous + delta, ArrowUp: previous + delta,
    PageUp: previous + 10 * step, PageDown: previous - 10 * step, Home: min, End: max,
  }[event.key];
  if (value === undefined) return;
  event.preventDefault();
  input.valueAsNumber = Math.max(min, Math.min(max, value));
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

export function Scope({ store, sample, monitor }: ScopeProps) {
  const root = useRef<HTMLElement>(null);
  const current = useRef<HTMLElement>(null);
  const mode = useRef<HTMLSpanElement>(null);
  const settled = useRef<HTMLSpanElement>(null);
  const selectors = useRef({ sample, monitor });
  const id = useId();
  useEffect(() => { selectors.current = { sample, monitor }; }, [sample, monitor]);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const lifetime = new AbortController();
    let timer: number | undefined;
    let previous = '';
    const number = element.querySelector('[data-role="scope-measure"]');
    const refresh = mountScope(element, () => {
      const view = store.get();
      const { current_mA, mode: operatingMode } = selectors.current.monitor(view);
      const text = `${current_mA.toFixed(3)} mA`;
      const modeText = operatingMode === null ? 'Source idle' : `Mode ${operatingMode} active`;
      if (current.current && current.current.textContent !== text) current.current.textContent = text;
      if (mode.current && mode.current.textContent !== modeText) mode.current.textContent = modeText;
      return selectors.current.sample(view);
    }, () => {
      const message = number?.textContent ?? '';
      if (message === previous) return;
      previous = message;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (settled.current) settled.current.textContent = `Oscilloscope ${message}`;
      }, 250);
    }, lifetime.signal);
    const unsubscribe = store.subscribe(refresh);
    return () => {
      unsubscribe();
      lifetime.abort();
      window.clearTimeout(timer);
    };
  }, [store]);

  return <section ref={root} className="scope-dock scope-instrument" aria-label="Live oscilloscope and supply current">
    <div className="scope-face">
      <div className="scope-screen">
        <canvas data-role="cro" role="img" width="720" height="220" aria-label="Oscilloscope trace" />
        <i className="scope-cursor" data-role="scope-marker-a" hidden />
        <i className="scope-cursor" data-role="scope-marker-b" hidden />
      </div>
      <div className="scope-instrument-strip">
        <div className="scope-readings">
          <strong data-role="scope-measure" />
          <span data-role="scope-scale" />
          <span data-role="scope-delta" />
        </div>
        <div className="scope-monitor">
          <span>Beam current <strong ref={current} data-role="supply-current">0.000 mA</strong></span>
          <span ref={mode} data-role="active-mode">Source idle</span>
        </div>
        <div className="scope-primary">
          <div className="scope-adjustment"><div className="scope-dial" data-role="scope-dial-gain" title="CRO volts per division" /><span>V/div</span></div>
          <div className="scope-adjustment"><div className="scope-dial" data-role="scope-dial-time" title="CRO time per division" /><span>Time/div</span></div>
          <div className="scope-sweep"><button type="button" data-action="scope-run">Hold</button><span data-role="scope-status">Auto sweep</span></div>
        </div>
      </div>
    </div>
    <details className="scope-controls">
      <summary>CRO controls</summary>
      <div className="scope-settings">
        <label>V/div <select data-role="scope-vdiv" defaultValue="0.05">{gainOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Time/div <select data-role="scope-tdiv" defaultValue="0.0005">{timeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Coupling <select data-role="scope-coupling"><option>DC</option><option>AC</option><option>GND</option></select></label>
        <label>Trigger <select data-role="scope-trigger"><option value="auto">Auto</option><option value="normal">Normal</option><option value="single">Single</option></select></label>
        <label>Edge <select data-role="scope-edge"><option value="rising">Rising</option><option value="falling">Falling</option></select></label>
        <label>Trigger level (mV) <input type="number" min="-500" max="500" step="1" data-role="scope-level" placeholder="Midpoint" /></label>
        <label>Horizontal position <input data-role="scope-x" type="range" min="-4" max="4" defaultValue="0" step="0.1" onKeyDown={adjustRange} /></label>
        <label>Vertical position <input data-role="scope-y" type="range" min="-4" max="4" defaultValue="0" step="0.1" onKeyDown={adjustRange} /></label>
        <label>Intensity <input data-role="scope-intensity" type="range" min="0.25" max="1" defaultValue="0.9" step="0.05" onKeyDown={adjustRange} /></label>
        <label>Focus <input data-role="scope-focus" type="range" min="0" max="1" defaultValue="0.9" step="0.05" onKeyDown={adjustRange} /></label>
        <label>Display <select data-role="scope-display"><option value="time">Waveform</option><option value="spectrum">Spectrum</option></select></label>
        <label className="scope-toggle"><input type="checkbox" data-role="scope-auto-range" defaultChecked /> Auto range</label>
        <label className="scope-toggle"><input type="checkbox" data-role="scope-cursors" /> Time cursors</label>
        <label htmlFor={`${id}-a`} data-role="scope-cursor-a-row" hidden>
          Cursor A <input id={`${id}-a`} data-role="scope-cursor-a" type="range" min="0" max="100" step="1" defaultValue="20" onKeyDown={adjustRange} />
        </label>
        <label htmlFor={`${id}-b`} data-role="scope-cursor-b-row" hidden>
          Cursor B <input id={`${id}-b`} data-role="scope-cursor-b" type="range" min="0" max="100" step="1" defaultValue="40" onKeyDown={adjustRange} />
        </label>
        <div className="scope-actions">
          <button type="button" data-action="scope-autoset">Autoset</button><button type="button" data-action="scope-save">Save PNG</button>
        </div>
      </div>
    </details>
    <span ref={settled} className="sr-only" role="status" aria-live="polite" />
  </section>;
}
