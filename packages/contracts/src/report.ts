import { benchView, practicalModels, toCsv } from '@lab/engine';
import { canonicalJson } from './canonical';
import type { RunConfigSnapshot } from './experiment';
import { computeLogHash, engineSeedV1, getRunGrade, replayState, type RunEvent } from './run';

type CsvCell = string | number | boolean | null;

function csvRow(values: readonly CsvCell[]): string {
  return values.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',');
}

export interface RunReport {
  json: string;
  csv: string;
}

/** Reporting only projects engine results, with no clock, I/O or calculation of its own. */
export async function buildRunReport(
  config: RunConfigSnapshot, seed: string, events: readonly RunEvent[], studentId = 'student', runId?: string,
): Promise<RunReport> {
  const { experimentId, profile, engineVersion } = config;
  const run = replayState(config, seed, events);
  const logHash = await computeLogHash({ experimentId, seed, profile, engineVersion, events });
  const metadata = { experimentId, seed, profile, engineVersion, studentId, logHash, events: events.length,
    ...(runId ? { runId } : {}) };
  if (run.kind === 'cutoff') {
    const { report: engine, curve } = benchView(run.session, studentId);
    const { header: _legacyHeader, ...report } = engine;
    // Use the engine's formatted observation rows while exposing the full reproducibility key.
    const rows = toCsv(engine).split('\n');
    const observations = rows.slice(rows.findIndex((row) => row.startsWith('table,'))).join('\n');
    const csv = [
      csvRow(['# experiment', experimentId]),
      csvRow(['# seed', seed]),
      csvRow(['# profile', profile]),
      csvRow(['# engine_version', engineVersion]),
      csvRow(['# student', studentId]),
      csvRow(['# log_hash', logHash]),
      csvRow(['# grade', report.verification?.grade ?? '']),
      '',
      observations,
    ].join('\n');
    return {
      json: canonicalJson({ header: metadata, ...report, curve, uncertainty: run.session.submissions.at(-1)?.result.budget ?? null }),
      csv,
    };
  }
  const snapshot = run.session.snapshot(0);
  const verification = getRunGrade(config, snapshot);
  const model = practicalModels.get(experimentId);
  const modelSeed = engineSeedV1(seed);
  // The event log preserves the controls at capture time. Regenerate only the traces from those settings.
  const captureTraces = model && Object.fromEntries(snapshot.records.map(({ key, values }) => [
    key, Object.fromEntries(Object.entries(model.read(values, modelSeed, true)).filter(([, value]) => Array.isArray(value))),
  ]));
  const rows: CsvCell[][] = [
    ['# experiment', experimentId],
    ['# seed', seed],
    ['# profile', profile],
    ['# engine_version', engineVersion],
    ['# student', studentId],
    ['# log_hash', logHash],
    ['# grade', verification?.grade ?? ''],
    ['observation', 'quantity', 'value'],
  ];
  for (const observation of snapshot.records) {
    for (const [key, value] of Object.entries(observation.readings).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
      rows.push([observation.key, key, typeof value === 'object' && value !== null ? canonicalJson(value) : value]);
    }
  }
  for (const [key, value] of Object.entries(snapshot.results).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    rows.push(['calculated', key, typeof value === 'object' && value !== null ? canonicalJson(value) : value]);
  }
  for (const check of snapshot.checks ?? []) {
    rows.push(['submitted', check.key, check.submitted], ['within tolerance', check.key, check.passed]);
  }
  return {
    json: canonicalJson({
      header: metadata, bench: snapshot.bench, observations: snapshot.records,
      calculations: snapshot.results, verification, readings: snapshot.readings, captureTraces,
    }),
    csv: rows.map(csvRow).join('\n') + '\n',
  };
}
