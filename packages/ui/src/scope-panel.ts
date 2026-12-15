import { acquireFrame, drawScope, periodOf, signalLevels, triggerPhase, type ScopeFrame, type ScopeSettings, type ScopeSignal } from './cro';
import { mountKnob } from './knob';

// The compact control groups and measurement bar follow the Virtual School Oscilloscope reference.
const scopeControls = `
  <details class="scope-controls">
    <summary>CRO controls</summary>
    <div class="scope-settings">
      <label for="scope-vdiv">V/div <select id="scope-vdiv" data-role="scope-vdiv"><option value="0.0005">0.5 mV</option><option value="0.001">1 mV</option><option value="0.002">2 mV</option><option value="0.005">5 mV</option><option value="0.01">10 mV</option><option value="0.02">20 mV</option><option value="0.05" selected>50 mV</option><option value="0.1">100 mV</option><option value="0.2">200 mV</option></select></label>
      <label for="scope-tdiv">Time/div <select id="scope-tdiv" data-role="scope-tdiv"><option value="0.0001">0.1 ms</option><option value="0.0002">0.2 ms</option><option value="0.0005" selected>0.5 ms</option><option value="0.001">1 ms</option><option value="0.002">2 ms</option></select></label>
      <label for="scope-coupling">Coupling <select id="scope-coupling" data-role="scope-coupling"><option>DC</option><option>AC</option><option>GND</option></select></label>
      <label for="scope-trigger">Trigger <select id="scope-trigger" data-role="scope-trigger"><option value="auto">Auto</option><option value="normal">Normal</option><option value="single">Single</option></select></label>
      <label for="scope-edge">Edge <select id="scope-edge" data-role="scope-edge"><option value="rising">Rising</option><option value="falling">Falling</option></select></label>
      <label for="scope-level">Trigger level (mV) <input id="scope-level" type="number" min="-500" max="500" step="1" data-role="scope-level" placeholder="Midpoint"></label>
      <label for="scope-x">Horizontal position <input id="scope-x" data-role="scope-x" type="range" min="-4" max="4" value="0" step="0.1"></label>
      <label for="scope-y">Vertical position <input id="scope-y" data-role="scope-y" type="range" min="-4" max="4" value="0" step="0.1"></label>
      <label for="scope-intensity">Intensity <input id="scope-intensity" data-role="scope-intensity" type="range" min="0.25" max="1" value="0.9" step="0.05"></label>
      <label for="scope-focus">Focus <input id="scope-focus" data-role="scope-focus" type="range" min="0" max="1" value="0.9" step="0.05"></label>
      <label for="scope-display">Display <select id="scope-display" data-role="scope-display"><option value="time">Waveform</option><option value="spectrum">Spectrum</option></select></label>
      <label for="scope-auto-range" class="scope-toggle"><input id="scope-auto-range" type="checkbox" data-role="scope-auto-range" checked> Auto range</label>
      <label for="scope-cursors" class="scope-toggle"><input id="scope-cursors" type="checkbox" data-role="scope-cursors"> Time cursors</label>
      <label for="scope-cursor-a" data-role="scope-cursor-a-row" hidden>Cursor A <input id="scope-cursor-a" data-role="scope-cursor-a" type="range" min="0" max="100" value="20"></label>
      <label for="scope-cursor-b" data-role="scope-cursor-b-row" hidden>Cursor B <input id="scope-cursor-b" data-role="scope-cursor-b" type="range" min="0" max="100" value="40"></label>
      <div class="scope-actions"><button data-action="scope-autoset">Autoset</button><button data-action="scope-save">Save PNG</button></div>
    </div>
  </details>`;

/** Shared instrument face; each mounted experiment gets its own labelled controls. */
export function scopeMarkup(prefix: string): string {
  return `<section class="scope-dock scope-instrument" aria-label="Live oscilloscope and supply current">
  <div class="scope-face">
    <div class="scope-screen">
      <canvas data-role="cro" width="720" height="220" aria-label="Oscilloscope trace"></canvas>
      <i class="scope-cursor" data-role="scope-marker-a" hidden></i>
      <i class="scope-cursor" data-role="scope-marker-b" hidden></i>
    </div>
    <div class="scope-instrument-strip">
      <div class="scope-readings">
        <strong data-role="scope-measure"></strong>
        <span data-role="scope-scale"></span>
        <span data-role="scope-delta"></span>
      </div>
      <div class="scope-monitor">
        <span>Beam current <strong data-role="supply-current">0.000 mA</strong></span>
        <span data-role="active-mode">Source idle</span>
      </div>
      <div class="scope-primary">
        <div class="scope-adjustment"><div class="scope-dial" data-role="scope-dial-gain" title="CRO volts per division"></div><span>V/div</span></div>
        <div class="scope-adjustment"><div class="scope-dial" data-role="scope-dial-time" title="CRO time per division"></div><span>Time/div</span></div>
        <div class="scope-sweep"><button data-action="scope-run">Hold</button><span data-role="scope-status">Auto sweep</span></div>
      </div>
    </div>
  </div>
  ${scopeControls.replace(/(id|for)="scope-/g, `$1="${prefix}-scope-`)}
</section>`;
}

export function mountScope(root: HTMLElement, sample: () => ScopeSignal, frameTime: (ms: number) => void, lifetime?: AbortSignal): () => void {
  const display = root.querySelector<HTMLCanvasElement>('[data-role="cro"]');
  if (!display) return () => {};
  const events = lifetime ? { signal: lifetime } : undefined;
  const canvas = display;
  const input = (role: string) => root.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-role="scope-${role}"]`);
  const num = (role: string, fallback: number) => Number(input(role)?.value || fallback);
  const text = (role: string, value: string) => {
    const el = root.querySelector(`[data-role="scope-${role}"]`);
    if (el && el.textContent !== value) el.textContent = value;
  };
  const run = root.querySelector<HTMLButtonElement>('[data-action="scope-run"]');
  let held = false;
  let frame: ScopeFrame | undefined;
  let single: 'ready' | 'armed' | 'captured' = 'ready';
  let scheduled: number | undefined;
  let warm = 0;
  const faceDials = [
    { face: 'gain', setting: 'vdiv', label: 'CRO volts per division' },
    { face: 'time', setting: 'tdiv', label: 'CRO time per division' },
  ].flatMap(({ face, setting, label }) => {
    const host = root.querySelector<HTMLElement>(`[data-role="scope-dial-${face}"]`);
    const select = input(setting);
    if (!host || !(select instanceof HTMLSelectElement)) return [];
    const dial = mountKnob(host, {
      id: face, label, unit: '', min: 0, max: select.options.length - 1, step: 1, pageStep: 2, value: select.selectedIndex,
    }, (index) => {
      select.selectedIndex = index;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      dirty();
    }, lifetime);
    return [{ host, select, dial }];
  });

  function selectGain(signal: ScopeSignal, coupling: ScopeSettings['coupling']): void {
    const [lo, hi] = signalLevels(signal, coupling);
    const peak = Math.max(Math.abs(lo), Math.abs(hi));
    const gain = input('vdiv');
    if (gain instanceof HTMLSelectElement && peak > 0) {
      gain.value = [...gain.options].find((o) => Number(o.value) >= peak / 3)?.value ?? '0.2';
    }
  }

  function settings(): ScopeSettings {
    const coupling = input('coupling')?.value;
    const trigger = input('trigger')?.value;
    return {
      voltsPerDiv: num('vdiv', 0.05), timePerDiv_s: num('tdiv', 0.0005),
      coupling: coupling === 'AC' || coupling === 'GND' ? coupling : 'DC',
      trigger: trigger === 'normal' || trigger === 'single' ? trigger : 'auto',
      edge: input('edge')?.value === 'falling' ? 'falling' : 'rising',
      trigger_V: input('level')?.value ? num('level', 0) / 1000 : null,
      horizontalDiv: num('x', 0), verticalDiv: num('y', 0), intensity: num('intensity', 0.9), focus: num('focus', 0.9),
      spectrum: input('display')?.value === 'spectrum',
    };
  }

  function refresh(): void {
    const start = performance.now();
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width && height && (canvas.width !== width || canvas.height !== height)) {
      canvas.width = width;
      canvas.height = height;
    }
    const s = settings();
    const signal = sample();
    const phase = triggerPhase(signal, s);
    const mayCapture = !held && (s.trigger !== 'single' || single === 'armed');
    const next = acquireFrame(frame, signal, s, mayCapture);
    if (s.trigger === 'single' && next !== frame) single = 'captured';
    frame = next;
    const displayed = frame?.signal ?? { ac_V: 0, dc_V: 0, amOn: false };
    s.coupling = frame?.coupling ?? s.coupling;
    if ((input('auto-range') as HTMLInputElement | null)?.checked) {
      selectGain(displayed, s.coupling);
      s.voltsPerDiv = num('vdiv', 0.05);
    }
    for (const { host, select, dial } of faceDials) {
      if (dial.value !== select.selectedIndex) dial.set(select.selectedIndex);
      host.setAttribute('aria-valuetext', `${select.selectedOptions[0]?.text ?? ''} per division`);
    }
    drawScope(canvas, displayed, s, frame?.phase_s ?? 0);
    const [lo, hi] = signalLevels(displayed, s.coupling);
    const rate_kHz = 1 / (periodOf(displayed) * 1000);
    const swing_mV = (hi - lo) * 1000;
    const swing = swing_mV > 0 && swing_mV < 0.05 ? '<0.1' : swing_mV.toFixed(1);
    text('measure', s.spectrum ? `0–${+(16 * rate_kHz).toFixed(2)} kHz · amplitude per bin`
      : `${swing} mVpp · ${hi > lo ? `${rate_kHz.toFixed(2)} kHz` : 'steady level'}`);
    const gain = `${s.voltsPerDiv * 1000} mV/div`;
    text('scale', s.spectrum ? gain : `${gain} · ${s.timePerDiv_s * 1000} ms/div`);
    text('status', held ? 'Held' : s.trigger === 'single' ? ({ ready: 'Ready', armed: 'Armed', captured: 'Captured' }[single])
      : s.trigger === 'normal' && phase === null ? 'Waiting for trigger' : phase === null ? 'Auto sweep' : 'Triggered');
    if (run) run.textContent = s.trigger === 'single' ? 'Arm single' : held ? 'Run' : 'Hold';
    const showCursors = (input('cursors') as HTMLInputElement | null)?.checked === true && !s.spectrum;
    const a = num('cursor-a', 20);
    const b = num('cursor-b', 40);
    for (const [which, position] of [['a', a], ['b', b]] as const) {
      const line = root.querySelector<HTMLElement>(`[data-role="scope-marker-${which}"]`);
      if (line) { line.hidden = !showCursors; line.style.left = `${position}%`; }
      const row = root.querySelector<HTMLElement>(`[data-role="scope-cursor-${which}-row"]`);
      if (row) row.hidden = !showCursors;
      input(`cursor-${which}`)?.setAttribute('aria-valuetext', `${(position * s.timePerDiv_s * 100).toFixed(2)} milliseconds from screen left`);
    }
    text('delta', showCursors ? `Δt ${(Math.abs(a - b) * s.timePerDiv_s * 100).toFixed(2)} ms` : '');
    frameTime(performance.now() - start);
  }

  function dirty(): void {
    if (scheduled !== undefined || lifetime?.aborted) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = undefined;
      refresh();
      if (++warm < 5) dirty();
    });
  }

  root.querySelector('.scope-controls')?.addEventListener('input', dirty, events);
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(dirty);
  observer?.observe(canvas);
  lifetime?.addEventListener('abort', () => {
    observer?.disconnect();
    if (scheduled !== undefined) cancelAnimationFrame(scheduled);
  }, { once: true });
  input('vdiv')?.addEventListener('change', () => {
    const autorange = input('auto-range');
    if (autorange instanceof HTMLInputElement) autorange.checked = false;
    dirty();
  }, events);
  input('trigger')?.addEventListener('change', () => { held = false; single = 'ready'; dirty(); }, events);
  run?.addEventListener('click', () => {
    if (settings().trigger === 'single') single = 'armed';
    else held = !held;
    dirty();
  }, events);
  root.querySelector('[data-action="scope-autoset"]')?.addEventListener('click', () => {
    const s = settings();
    selectGain(sample(), s.coupling);
    const time = input('tdiv');
    const level = input('level');
    const x = input('x');
    const y = input('y');
    if (time instanceof HTMLSelectElement) {
      const ideal = periodOf(sample()) / 5;
      const nearest = [...time.options].reduce((best, next) => Math.abs(Number(next.value) - ideal) < Math.abs(Number(best.value) - ideal) ? next : best);
      time.value = nearest.value;
    }
    if (level) level.value = '';
    if (x) x.value = '0';
    if (y) y.value = '0';
    dirty();
  }, events);
  root.querySelector('[data-action="scope-save"]')?.addEventListener('click', () => {
    refresh();
    const heading = 30;
    const footer = 26;
    const shot = document.createElement('canvas');
    shot.width = Math.max(480, canvas.width);
    shot.height = heading + canvas.height + footer;
    const ctx = shot.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#edf6ee';
    ctx.fillRect(0, 0, shot.width, shot.height);
    ctx.fillStyle = '#133622';
    ctx.font = '14px monospace';
    const measurement = root.querySelector('[data-role="scope-measure"]')?.textContent ?? '';
    const delta = root.querySelector('[data-role="scope-delta"]')?.textContent ?? '';
    const s = settings();
    const scale = s.spectrum ? `0–${+(16 / (periodOf(frame?.signal ?? sample()) * 1000)).toFixed(2)} kHz` : `${s.timePerDiv_s * 1000} ms/div`;
    ctx.fillText(`CRO  |  ${scale}  |  ${s.voltsPerDiv * 1000} mV/div`, 10, 20);
    ctx.fillText(delta ? `${measurement}  |  ${delta}` : measurement, 10, heading + canvas.height + 18);
    ctx.strokeStyle = '#9ab2a2';
    for (let x = 0; x < shot.width; x += shot.width / 10) ctx.strokeRect(x, heading, shot.width / 10, canvas.height);
    for (let y = 0; y < canvas.height; y += canvas.height / 8) ctx.strokeRect(0, heading + y, shot.width, canvas.height / 8);
    ctx.drawImage(canvas, 0, heading, shot.width, canvas.height);
    if (delta) {
      ctx.strokeStyle = '#683c00';
      ctx.setLineDash([4, 3]);
      for (const position of [num('cursor-a', 20), num('cursor-b', 40)]) {
        const x = Math.min(shot.width - 0.5, Math.max(0.5, (position / 100) * shot.width));
        ctx.beginPath();
        ctx.moveTo(x, heading);
        ctx.lineTo(x, heading + canvas.height);
        ctx.stroke();
      }
    }
    const link = document.createElement('a');
    link.download = 'bench-cro.png';
    link.href = shot.toDataURL('image/png');
    link.click();
  }, events);
  dirty();
  return dirty;
}
