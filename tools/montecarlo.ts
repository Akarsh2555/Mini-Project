/**
 * Statistical validation (MC-01 .. MC-06): 300 virtual students per scenario, driving the real
 * Session. The point is to validate the GRADER - does a correct procedure pass, and do the hints
 * fire for the right fault - not to validate human performance.
 *
 * CI gate: exit 1 if any EQUAL-LEVEL procedure (MC-01, MC-03, MC-04, MC-05) passes below 99 %.
 * MC-02 is deliberately sloppy (argmin) and is not gated.
 *
 * Run: npx tsx tools/montecarlo.ts   (or npm run mc)
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseConfig, buildWaveguide, tolerancesOf, type ExperimentConfig } from '../packages/engine/src/factory';
import { uncertaintyBudget } from '../packages/engine/src/verify';
import { runStudent, type StudentOptions } from './student';

const RAW = JSON.parse(readFileSync(resolve('experiments/cutoff-frequency/config.json'), 'utf8'));
const RUNS = 300;

interface Scenario extends StudentOptions {
  id: string;
  label: string;
  backlashZero?: boolean;
}

const SCENARIOS: Scenario[] = [
  { id: 'MC-01', label: 'Ideal, equal-level, same side', profile: 'ideal', nullMethod: 'equal-level', approach: 'same-side', nullCount: 2 },
  { id: 'MC-02', label: 'Lowest reading (argmin), same side, 2 nulls', profile: 'realistic', nullMethod: 'argmin', approach: 'same-side', nullCount: 2 },
  { id: 'MC-03', label: 'Equal-level, same side, 2 nulls (recommended)', profile: 'realistic', nullMethod: 'equal-level', approach: 'same-side', nullCount: 2 },
  { id: 'MC-04', label: 'Equal-level, alternating sides, 2 nulls', profile: 'realistic', nullMethod: 'equal-level', approach: 'alternating', nullCount: 2 },
  { id: 'MC-05', label: 'Equal-level, same side, 3 nulls', profile: 'realistic', nullMethod: 'equal-level', approach: 'same-side', nullCount: 3 },
  { id: 'MC-06', label: 'Alternating sides, backlash 0', profile: 'realistic', nullMethod: 'equal-level', approach: 'alternating', nullCount: 2, backlashZero: true },
];

/** The equal-level procedures that must stay above 99 % for CI to pass. */
const GATED = new Set(['MC-01', 'MC-03', 'MC-04', 'MC-05']);

function configFor(sc: Scenario): ExperimentConfig {
  if (!sc.backlashZero) return parseConfig(RAW);
  const clone = JSON.parse(JSON.stringify(RAW));
  clone.noise.realistic.backlash_mm = 0;
  return parseConfig(clone);
}

function stats(xs: number[]): { mean: number; sd: number } {
  if (xs.length === 0) return { mean: NaN, sd: NaN };
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
  return { mean, sd };
}

interface Result {
  id: string;
  label: string;
  used: number;
  skipped: number;
  lambdaG: { mean: number; sd: number };
  fc: { mean: number; sd: number };
  freq: { mean: number; sd: number };
  passRate: number;
  goldRate: number;
  hints: Record<string, number>;
}

function runScenario(sc: Scenario): Result {
  const cfg = configFor(sc);
  const lgErr: number[] = [];
  const fcErr: number[] = [];
  const fErr: number[] = [];
  const hints: Record<string, number> = {};
  let pass = 0;
  let gold = 0;
  let used = 0;
  let skipped = 0;

  for (let seed = 1; seed <= RUNS; seed++) {
    const run = runStudent(cfg, seed, sc);
    if (run === null) {
      skipped++;
      continue;
    }
    used++;
    lgErr.push(100 * (run.submission.lambdaG_m / run.truth.lambdaG_m - 1));
    fcErr.push(100 * (run.submission.fc_Hz / run.truth.fc_Hz - 1));
    fErr.push(100 * run.freqErrRel);
    if (run.result.passed) pass++;
    if (run.result.grade === 'gold') gold++;
    for (const h of run.result.hints) hints[h.code] = (hints[h.code] ?? 0) + 1;
  }

  return {
    id: sc.id,
    label: sc.label,
    used,
    skipped,
    lambdaG: stats(lgErr),
    fc: stats(fcErr),
    freq: stats(fErr),
    passRate: used ? (100 * pass) / used : 0,
    goldRate: used ? (100 * gold) / used : 0,
    hints,
  };
}

function fmtPM(s: { mean: number; sd: number }): string {
  return `${s.mean >= 0 ? ' ' : ''}${s.mean.toFixed(2)} +/- ${s.sd.toFixed(2)}`;
}

// ---------------------------------------------------------------------------- run

console.log(`\nMonte Carlo: ${RUNS} virtual students per scenario\n`);
const results = SCENARIOS.map(runScenario);

const header = ['ID', 'used', 'lambda_g err %', 'fc err %', 'f err %', 'pass', 'gold', 'hints'];
const widths = [6, 5, 16, 16, 14, 7, 7, 28];
const pad = (s: string, w: number): string => (s.length >= w ? s : s + ' '.repeat(w - s.length));
console.log(header.map((h, i) => pad(h, widths[i]!)).join(''));
console.log('-'.repeat(widths.reduce((a, b) => a + b, 0)));
for (const r of results) {
  const hintStr = Object.entries(r.hints).map(([k, v]) => `${k}:${v}`).join(' ') || 'none';
  console.log(
    [
      pad(r.id, widths[0]!),
      pad(String(r.used), widths[1]!),
      pad(fmtPM(r.lambdaG), widths[2]!),
      pad(fmtPM(r.fc), widths[3]!),
      pad(fmtPM(r.freq), widths[4]!),
      pad(`${r.passRate.toFixed(1)}%`, widths[5]!),
      pad(`${r.goldRate.toFixed(1)}%`, widths[6]!),
      pad(hintStr, widths[7]!),
    ].join(''),
  );
}

// Observed scatter vs the analytic uncertainty budget (reported, not gated).
const wg = buildWaveguide(parseConfig(RAW));
const tol = tolerancesOf(parseConfig(RAW));
const fFix = 9.4e9;
const budget = uncertaintyBudget(wg, fFix, tol, RAW.noise.realistic.backlash_mm, wg.lambdaG_m(fFix));
const mc03 = results.find((r) => r.id === 'MC-03')!;
console.log(
  `\nBudget check (MC-03 vs analytic at 9.4 GHz):` +
    `\n  lambda_g: observed sd ${mc03.lambdaG.sd.toFixed(2)} % vs predicted ${(100 * budget.uLambdaG_rel).toFixed(2)} %` +
    `\n  fc:       observed sd ${mc03.fc.sd.toFixed(2)} % vs predicted ${(100 * budget.uFc_rel).toFixed(2)} %`,
);

mkdirSync(resolve('docs'), { recursive: true });
writeFileSync(resolve('docs/montecarlo-results.json'), JSON.stringify({ runs: RUNS, generatedBy: 'tools/montecarlo.ts', results }, null, 2) + '\n');
console.log('\nWrote docs/montecarlo-results.json');

// CI gate.
const failures = results.filter((r) => GATED.has(r.id) && r.passRate < 99);
if (failures.length) {
  console.error(`\nCI GATE FAILED: ${failures.map((f) => `${f.id} pass ${f.passRate.toFixed(1)}% (< 99%)`).join('; ')}`);
  process.exit(1);
}
console.log(`\nCI gate passed: every equal-level procedure (${[...GATED].join(', ')}) passes >= 99 %.`);
