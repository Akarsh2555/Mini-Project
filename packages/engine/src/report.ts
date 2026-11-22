import { C0 } from '@lab/core';
import type { Check, Hint } from './verify';
import type { FreqRecord, MinRecord, ReadingRecord, Session, SessionEvent } from './session';

/**
 * The report is a pure function of the session, so two students never get the same file and an
 * instructor can rebuild any report from a seed and a log (AGENT.md rule 6). The 53-bit hash is an
 * integrity tag: it detects edits, it is not a security feature.
 */
export function cyrb53(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

export const logHash = (log: readonly SessionEvent[]): string => cyrb53(JSON.stringify(log));

export interface ReportModel {
  header: {
    experiment: string;
    seed: number;
    profile: string;
    studentId: string;
    logHash: string;
    events: number;
  };
  bench: { chain: string[] | null; terminal: string | null };
  observations: {
    readings: readonly ReadingRecord[];
    frequency: readonly FreqRecord[];
    minima: readonly MinRecord[];
  };
  calculations: { f_Hz: number; lambdaG_m: number; fc_Hz: number; lambda0_m: number; lambdaC_m: number } | null;
  verification: { grade: string; checks: Check[]; hints: Hint[] } | null;
}

/** Pure: every field is derived from the session, never typed in. */
export function buildReport(s: Session, studentId: string): ReportModel {
  const sub = s.submissions.at(-1);
  const top = s.topology;
  return {
    header: {
      experiment: s.cfg.id,
      seed: s.seed,
      profile: s.profile,
      studentId,
      logHash: logHash(s.log),
      events: s.log.length,
    },
    bench: { chain: top.chain, terminal: top.terminal },
    observations: { readings: s.readings, frequency: s.freq, minima: s.minima },
    calculations: sub
      ? {
          f_Hz: sub.sub.f_Hz,
          lambdaG_m: sub.sub.lambdaG_m,
          fc_Hz: sub.sub.fc_Hz,
          lambda0_m: C0 / sub.sub.f_Hz,
          lambdaC_m: C0 / sub.sub.fc_Hz,
        }
      : null,
    verification: sub ? { grade: sub.result.grade, checks: sub.result.checks, hints: sub.result.hints } : null,
  };
}

export function toCsv(m: ReportModel): string {
  const q = (v: string | number) => {
    const x = String(v);
    return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
  };
  const rows: (string | number)[][] = [
    ['# experiment', m.header.experiment],
    ['# seed', m.header.seed],
    ['# profile', m.header.profile],
    ['# student', m.header.studentId],
    ['# log_hash', m.header.logHash],
    [],
    ['table', 'x_mm', 'reading_mV', 'dip_dB', 'time_s'],
    ...m.observations.readings.map((r) => ['reading', r.x_mm, +(r.reading_V * 1e3).toFixed(3), '', +r.t.toFixed(2)]),
    ...m.observations.frequency.map((f) => [
      'frequency',
      f.drum_mm,
      +(f.f_user_Hz / 1e9).toFixed(5),
      +f.dip_dB.toFixed(2),
      +f.t.toFixed(2),
    ]),
    ...m.observations.minima.map((n) => [
      'minimum',
      n.x_mm,
      +(n.reading_V * 1e3).toFixed(3),
      +n.dip_dB.toFixed(2),
      +n.t.toFixed(2),
    ]),
  ];
  return rows.map((r) => r.map(q).join(',')).join('\n') + '\n';
}
