/** Single-channel CRO controller for the detected envelope. */
export interface ScopeSettings {
  voltsPerDiv: number;
  timePerDiv_s: number;
  coupling: 'AC' | 'DC' | 'GND';
  trigger: 'auto' | 'normal' | 'single';
  edge: 'rising' | 'falling';
  trigger_V: number | null;
  verticalDiv: number;
  horizontalDiv: number;
  intensity: number;
  focus: number;
  spectrum: boolean;
}

export interface ScopeSignal {
  ac_V: number;
  dc_V: number;
  amOn: boolean;
  modulation_Hz?: number;
  low_V?: number;
  trace_mV?: readonly number[];
}

export interface ScopeFrame {
  signal: ScopeSignal;
  coupling: ScopeSettings['coupling'];
  phase_s: number;
}

export const PERIOD_S = 0.001;
export const periodOf = (signal: ScopeSignal): number => signal.modulation_Hz && signal.modulation_Hz > 0 ? 1 / signal.modulation_Hz : PERIOD_S;

export function signalLevels(signal: ScopeSignal, coupling: ScopeSettings['coupling']): [number, number] {
  if (coupling === 'GND') return [0, 0];
  if (!signal.amOn) return coupling === 'AC' ? [0, 0] : [signal.dc_V, signal.dc_V];
  const low = signal.trace_mV?.length ? Math.min(...signal.trace_mV) / 1000 : signal.low_V ?? 0;
  const offset = coupling === 'AC' ? (signal.trace_mV?.length ? signal.dc_V : low + signal.ac_V / 2) : 0;
  return [low - offset, low + signal.ac_V - offset];
}

export function triggerPhase(signal: ScopeSignal, s: ScopeSettings): number | null {
  const [low, high] = signalLevels(signal, s.coupling);
  const trigger = s.trigger_V ?? (low + high) / 2;
  if (high <= low || trigger < low || trigger >= high) return null;
  const trace = signal.trace_mV;
  if (trace && trace.length > 1) {
    const threshold = (trigger + (s.coupling === 'AC' ? signal.dc_V : 0)) * 1000;
    for (let i = 1; i < trace.length; i += 1) {
      const a = trace[i - 1] ?? 0;
      const b = trace[i] ?? 0;
      const crosses = s.edge === 'rising' ? a <= threshold && b > threshold : a >= threshold && b < threshold;
      if (crosses) return (i - 1 + (threshold - a) / (b - a)) / (trace.length - 1) * periodOf(signal);
    }
    return null;
  }
  return s.edge === 'rising' ? 0 : periodOf(signal) / 2;
}

function traceVoltage(signal: ScopeSignal, coupling: ScopeSettings['coupling'], phase: number, low: number, high: number): number {
  const trace = signal.trace_mV;
  if (!signal.amOn || coupling === 'GND' || !trace || trace.length < 2) return phase < 0.5 ? high : low;
  const position = phase * (trace.length - 1);
  const before = Math.floor(position);
  const a = trace[before] ?? 0;
  const b = trace[before + 1] ?? a;
  return (a + (b - a) * (position - before)) / 1000 - (coupling === 'AC' ? signal.dc_V : 0);
}

export function acquireFrame(
  previous: ScopeFrame | undefined,
  signal: ScopeSignal,
  settings: ScopeSettings,
  enabled: boolean,
): ScopeFrame | undefined {
  if (!enabled) return previous;
  const phase = triggerPhase(signal, settings);
  if (phase === null && settings.trigger !== 'auto') return previous;
  return { signal, phase_s: phase ?? 0, coupling: settings.coupling };
}

/** Eight full periods remove leakage for the detected envelope. Returns peak volts. */
export function scopeSpectrum(signal: ScopeSignal, coupling: ScopeSettings['coupling']): number[] {
  const [low, high] = signalLevels(signal, coupling);
  const n = 256;
  const samples = Array.from({ length: n }, (_, i) => traceVoltage(signal, coupling, (i % 32) / 32, low, high));
  return Array.from({ length: n / 2 + 1 }, (_, k) => {
    let real = 0;
    let imag = 0;
    for (const [j, voltage] of samples.entries()) {
      const angle = (2 * Math.PI * j * k) / n;
      real += voltage * Math.cos(angle);
      imag -= voltage * Math.sin(angle);
    }
    return Math.hypot(real, imag) * (k === 0 || k === n / 2 ? 1 : 2) / n;
  });
}

export function drawScope(canvas: HTMLCanvasElement, sig: ScopeSignal, s: ScopeSettings, phase_s: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  if (s.spectrum) {
    const bins = scopeSpectrum(sig, s.coupling);
    const bottom = h - 2;
    for (const [i, amplitude] of bins.entries()) {
      const x = (i / (bins.length - 1)) * (w - 2) + 1;
      const y = Math.max(0, bottom - (amplitude / s.voltsPerDiv) * (h / 8));
      ctx.moveTo(x, bottom);
      ctx.lineTo(x, y);
    }
  } else {
    const [low, high] = signalLevels(sig, s.coupling);
    const mid = (4 - s.verticalDiv) * (h / 8);
    const pxPerV = h / (8 * s.voltsPerDiv);
    const span = 10 * s.timePerDiv_s;
    const period = periodOf(sig);
    const start = phase_s - s.horizontalDiv * s.timePerDiv_s;
    let previous = 0;
    for (let x = 0; x <= w; x += 1) {
      const t = start + (x / w) * span;
      const y = mid - traceVoltage(sig, s.coupling, (((t % period) + period) % period) / period, low, high) * pxPerV;
      if (x === 0) ctx.moveTo(x, y);
      else if (sig.trace_mV) ctx.lineTo(x, y);
      else {
        ctx.lineTo(x, previous);
        if (previous !== y) ctx.lineTo(x, y);
      }
      previous = y;
    }
  }
  ctx.strokeStyle = `rgba(14, 57, 41, ${0.6 + s.intensity * 0.4})`;
  ctx.lineWidth = 2 + (1 - s.focus) * 2;
  ctx.stroke();
}
