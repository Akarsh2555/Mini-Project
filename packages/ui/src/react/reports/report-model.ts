import type { ExperimentId, Grade } from '@lab/contracts';
import type { Budget, Check, Hint, PracticalCheck, PracticalReadings, PracticalRecord, ReportModel } from '@lab/engine';
import type { PracticalPlot } from '../../practical-plot';
import { practicalPresentations } from '../lab/practical-view';

export interface ReportHeader {
  experimentId: ExperimentId;
  runId?: string;
  seed: string;
  profile: string;
  engineVersion: string;
  logHash: string;
  events: number;
}

type CutoffCheck = Omit<Check, 'truth' | 'relErr'> & { truth: number | null; relErr: number | null };
type Verification<T> = { grade: Grade; checks: readonly T[]; hints: readonly Hint[] };
type Point = { x: number; y: number };

export interface ReportPlotSeries {
  title: string;
  xLabel: string;
  yLabel: string;
  points: readonly Point[];
  markers?: boolean;
}

export interface CutoffReport {
  header: ReportHeader;
  observations: ReportModel['observations'];
  calculations: ReportModel['calculations'];
  verification: Verification<CutoffCheck> | null;
  curve: readonly { x: number; v: number }[];
  uncertainty: Budget | null;
}

export interface PracticalReport {
  header: ReportHeader;
  observations: readonly PracticalRecord[];
  calculations: PracticalReadings;
  verification: Verification<PracticalCheck> | null;
  readings: PracticalReadings;
  captureTraces?: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>>;
}

export type SavedReport = CutoffReport | PracticalReport;

export function isCutoffReport(report: SavedReport): report is CutoffReport {
  return report.header.experimentId === 'cutoff-frequency';
}

export const cutoffTitle = 'WR-90 cutoff frequency';

export function cutoffPlots({ curve, observations: { readings } }: CutoffReport): ReportPlotSeries[] {
  return [
    { title: 'Modeled standing wave', xLabel: 'Probe position (mm)', yLabel: 'Relative field magnitude',
      points: curve.map(({ x, v }) => ({ x, y: v })) },
    { title: 'Recorded detector readings', xLabel: 'Probe position (mm)', yLabel: 'Detector voltage (mV)',
      points: readings.map(({ x_mm, reading_V }) => ({ x: x_mm, y: reading_V * 1000 })), markers: true },
  ].filter(({ points }) => points.length > 0);
}

function samplePoints(readings: PracticalReadings, { x, y }: PracticalPlot): Point[] {
  const xs = readings[x];
  const ys = readings[y];
  if (!Array.isArray(xs) || !Array.isArray(ys) || xs.length !== ys.length) return [];
  return xs.flatMap((value: unknown, index) => {
    const sample: unknown = ys[index];
    return typeof value === 'number' && typeof sample === 'number' && Number.isFinite(value) && Number.isFinite(sample)
      ? [{ x: value, y: sample }] : [];
  });
}

export function practicalPlots(report: PracticalReport): ReportPlotSeries[] {
  if (report.header.experimentId === 'cutoff-frequency') return [];
  const { stages } = practicalPresentations[report.header.experimentId];
  const captured: ReportPlotSeries[] = [];
  const capturedKeys = new Set<string>();
  const final = new Map<string, ReportPlotSeries>();
  for (const { title, records, plot } of stages) {
    if (!plot) continue;
    const key = `${plot.x}/${plot.y}`;
    const capture = records?.map(({ key }) => samplePoints(report.captureTraces?.[key] ?? {}, plot))
      .find((points) => points.length);
    if (capture) {
      captured.push({ title, xLabel: plot.xLabel, yLabel: plot.yLabel, points: capture });
      capturedKeys.add(key);
    } else if (!final.has(key)) {
      const points = samplePoints(report.readings, plot);
      if (points.length) final.set(key, { title: `Final bench · ${plot.yLabel} vs. ${plot.xLabel}`, xLabel: plot.xLabel, yLabel: plot.yLabel, points });
    }
  }
  return [...captured, ...[...final].filter(([key]) => !capturedKeys.has(key)).map(([, plot]) => plot)];
}
