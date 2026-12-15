export interface PracticalPlot {
  x: string;
  y: string;
  xLabel: string;
  yLabel: string;
}

/** The labels and samples come from the exercise; the renderer only maps coordinates. */
export function drawPracticalPlot(canvas: HTMLCanvasElement, xs: readonly number[], ys: readonly number[]): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx || xs.length < 2 || xs.length !== ys.length) return;

  const xmin = Math.min(...xs);
  const xmax = Math.max(...xs);
  const ymin = Math.min(...ys, 0);
  const ymax = Math.max(...ys, ymin + Number.EPSILON);
  const left = 55;
  const top = 12;
  const w = width - left - 22;
  const h = height - top - 27;
  const tick = (v: number) => new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 }).format(v);

  ctx.font = '11px system-ui';
  ctx.fillStyle = '#345346';
  ctx.strokeStyle = '#c4d9cc';
  ctx.beginPath();
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const x = left + w * t;
    const y = top + h * (1 - t);
    ctx.moveTo(x, top); ctx.lineTo(x, top + h);
    ctx.moveTo(left, y); ctx.lineTo(left + w, y);
    ctx.textAlign = 'right';
    ctx.fillText(tick(ymin + (ymax - ymin) * t), left - 5, y + 4);
    ctx.textAlign = 'center';
    ctx.fillText(tick(xmin + (xmax - xmin) * t), x, top + h + 16);
  }
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    const y = ys[i];
    if (x === undefined || y === undefined) continue;
    const px = left + w * ((x - xmin) / (xmax - xmin || 1));
    const py = top + h * (1 - (y - ymin) / (ymax - ymin));
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#155944';
  ctx.stroke();
}
