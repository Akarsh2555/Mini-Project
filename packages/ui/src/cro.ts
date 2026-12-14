/** Single-channel, time-domain CRO controller for the bench's detected 1 kHz envelope. */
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
}

export interface ScopeFrame {
  signal: ScopeSignal;
  coupling: ScopeSettings['coupling'];
  phase_s: number;
}

export const PERIOD_S = 0.001;

export function signalLevels(signal: ScopeSignal, coupling: ScopeSettings['coupling']): [number, number] {
  if (coupling === 'GND') return [0, 0];
  if (!signal.amOn) return coupling === 'AC' ? [0, 0] : [signal.dc_V, signal.dc_V];
  return coupling === 'AC' ? [-signal.ac_V / 2, signal.ac_V / 2] : [0, signal.ac_V];
}

export function triggerPhase(signal: ScopeSignal, s: ScopeSettings): number | null {
  const [low, high] = signalLevels(signal, s.coupling);
  const trigger = s.trigger_V ?? (low + high) / 2;
  if (high <= low || trigger < low || trigger >= high) return null;
  return s.edge === 'rising' ? 0 : PERIOD_S / 2;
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

/** Eight full periods remove leakage for the calibrated 1 kHz envelope. Returns peak volts. */
export function scopeSpectrum(signal: ScopeSignal, coupling: ScopeSettings['coupling']): number[] {
  const [low, high] = signalLevels(signal, coupling);
  const n = 256;
  const samples = Array.from({ length: n }, (_, i) => i % 32 < 16 ? high : low);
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
    const start = phase_s - s.horizontalDiv * s.timePerDiv_s;
    let previous = 0;
    for (let x = 0; x <= w; x += 1) {
      const t = start + (x / w) * span;
      const y = mid - ((((t % PERIOD_S) + PERIOD_S) % PERIOD_S < PERIOD_S / 2 ? high : low) * pxPerV);
      if (x === 0) ctx.moveTo(x, y);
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
