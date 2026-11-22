/**
 * Oscilloscope trace. A pure draw function: the amplitude handed in already includes the
 * klystron mode power, the wavemeter dip and the probe position, so the CRO cannot
 * disagree with the physics (AGENT.md rule 1).
 */
export interface ScopeSettings {
  voltsPerDiv: number;
  timePerDiv_s: number;
  coupling: 'AC' | 'DC';
}

export interface ScopeSignal {
  ac_V: number;
  dc_V: number;
  amOn: boolean;
}

export function drawScope(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  sig: ScopeSignal,
  s: ScopeSettings,
  t_s: number,
  frame: number,
  noise: (i: number) => number,
  ink = '#1b5e20',
  grid = 'rgba(128,128,128,.35)',
): void {
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= 10; i++) {
    const x = (i * w) / 10;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let j = 0; j <= 8; j++) {
    const y = (j * h) / 8;
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();

  const mid = h / 2;
  const pxPerV = h / 8 / s.voltsPerDiv;
  const span = 10 * s.timePerDiv_s;

  const level = (t: number): number => {
    if (!sig.amOn) return s.coupling === 'DC' ? sig.dc_V : 0; // AC coupling blocks a DC level
    const v = (((t * 1000) % 1) + 1) % 1 < 0.5 ? sig.ac_V : 0; // 1 kHz square wave
    return s.coupling === 'AC' ? v - sig.ac_V / 2 : v;
  };

  ctx.strokeStyle = ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 0; x <= w; x += 2) {
    const y = mid - (level(t_s + (x / w) * span) + noise(frame * w + x) * 0.002 * s.voltsPerDiv) * pxPerV;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}
