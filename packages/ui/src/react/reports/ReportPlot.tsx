import { useId } from 'react';
import type { ReportPlotSeries } from './report-model';

const bounds = { x: 62, right: 361, y: 11, bottom: 166 };
const formatAxis = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
const formatSample = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 8 });

function extent(values: readonly number[]): [number, number] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min !== max) return [min, max];
  const pad = Math.abs(min) * 0.1 || 1;
  return [min - pad, max + pad];
}

export function ReportPlot({ series: { title, xLabel, yLabel, markers = false, points } }: { series: ReportPlotSeries }) {
  const heading = useId();
  const labels = useId();
  const [left, right] = extent(points.map(({ x }) => x));
  const [bottom, top] = extent(points.map(({ y }) => y));
  const px = (x: number) => bounds.x + (x - left) * (bounds.right - bounds.x) / (right - left);
  const py = (y: number) => bounds.bottom - (y - bottom) * (bounds.bottom - bounds.y) / (top - bottom);
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return <figure className="report-plot">
    <figcaption id={heading}>{title}</figcaption>
    <svg viewBox="0 0 380 210" role="img" aria-labelledby={heading} aria-describedby={labels}>
      <desc id={labels}>{yLabel} versus {xLabel}. Sample values are available in the table below.</desc>
      {ticks.map((tick) => {
        const x = left + tick * (right - left);
        const y = bottom + tick * (top - bottom);
        return <g key={tick}>
          <path d={`M${bounds.x},${py(y)}H${bounds.right} M${px(x)},${bounds.y}V${bounds.bottom}`} className="report-plot-grid" />
          <text x={px(x)} y={185} textAnchor="middle">{formatAxis.format(x)}</text>
          <text x={bounds.x - 5} y={py(y) + 3} textAnchor="end">{formatAxis.format(y)}</text>
        </g>;
      })}
      <path d={`M${bounds.x},${bounds.y}V${bounds.bottom}H${bounds.right}`} className="report-plot-axis" />
      <text x={(bounds.x + bounds.right) / 2} y="204" textAnchor="middle">{xLabel}</text>
      <text x="12" y="89" textAnchor="middle" transform="rotate(-90 12 89)">{yLabel}</text>
      {markers ? points.map(({ x, y }, index) => <circle key={index} cx={px(x)} cy={py(y)} r="3" className="report-plot-marker" />)
        : <polyline points={points.map(({ x, y }) => `${px(x).toFixed(2)},${py(y).toFixed(2)}`).join(' ')} className="report-plot-trace" />}
    </svg>
    <details>
      <summary>Plot data</summary>
      <table className="report-table">
        <caption>{title} data</caption>
        <thead><tr><th scope="col">{xLabel}</th><th scope="col">{yLabel}</th></tr></thead>
        <tbody>{points.map(({ x, y }, index) => <tr key={index}><td>{formatSample.format(x)}</td><td>{formatSample.format(y)}</td></tr>)}</tbody>
      </table>
    </details>
  </figure>;
}
