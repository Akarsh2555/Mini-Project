import { readFileSync, writeFileSync } from 'node:fs';
import { parseConfig, sessionFrequency_Hz } from '../../packages/engine/src/factory';
import { Session } from '../../packages/engine/src/session';
import { C0, WaveguideDispersion } from '../../packages/core/src/index';
const CFG = parseConfig(JSON.parse(readFileSync('experiments/cutoff-frequency/config.json', 'utf8')));
const wg = new WaveguideDispersion();
const chain = ['klystron', 'isolator', 'wavemeter', 'attenuator', 'slotted', 'short'];
const kinds = Object.fromEntries(CFG.components.map((c) => [c.id, c.kind]));
const N = 2000;
const s: any = { seeds: N, fMin: 1e99, fMax: 0, notStep: 0, notOsc: 0, drumOut: 0, dipBad: 0, fcBad: 0, lgBad: 0, spacingBad: 0,
  overFS: 0, peakVs: [] as number[], freqs: new Set<number>(), drums: [] as number[], calMax: 0, plungerMin: 99, plungerMax: 0, zero: 0 };
for (let seed = 1; seed <= N; seed++) {
  const S = new Session(CFG, seed, 'realistic');
  let t = 1;
  S.do({ type: 'place', components: chain.map((id) => ({ id, kind: kinds[id] as any })) }, t++);
  S.do({ type: 'link', links: chain.slice(0, -1).map((from, i) => ({ from, to: chain[i + 1]!, bolted: true })) }, t++);
  const set = (id: string, v: number | boolean) => S.do({ type: 'control', id, value: v }, t++);
  set('beamV', 300); set('repellerV', -205); set('probeDepth', 0.7);
  const env = S.channel.environment(0);
  set('detectorPlunger_mm', Math.round(env.detectorOptimum_mm * 100) / 100);
  const f0 = sessionFrequency_Hz(CFG, seed);
  s.fMin = Math.min(s.fMin, f0); s.fMax = Math.max(s.fMax, f0); s.freqs.add(f0);
  if (Math.abs(((f0 - 8.8e9) / 1e7) - Math.round((f0 - 8.8e9) / 1e7)) > 1e-6) s.notStep++;
  const o = S.outputs(0);
  if (!o.oscillating) { s.notOsc++; continue; }
  // wavemeter: the drum that resonates with this student's klystron must exist on the dial
  const drum = S.models.wavemeter.drumForFreq_mm(o.freq_Hz / (1 + env.freqWander), env.wavemeterCalErr);
  s.drums.push(drum);
  if (drum <= 0.05 || drum >= 39.95) s.drumOut++;
  const dip = S.models.wavemeter.dipDepth_dB(o.freq_Hz, drum, env.wavemeterCalErr);
  if (Math.abs(dip - 2.2185) > 0.01) s.dipBad++;
  s.calMax = Math.max(s.calMax, Math.abs(env.wavemeterCalErr));
  s.plungerMin = Math.min(s.plungerMin, env.detectorOptimum_mm); s.plungerMax = Math.max(s.plungerMax, env.detectorOptimum_mm);
  // ground truth versus the textbook relations
  const tr = S.truth(0);
  if (Math.abs(tr.fc_Hz / (C0 / (2 * 22.86e-3)) - 1) > 1e-12) s.fcBad++;
  const lgRef = C0 / Math.sqrt(o.freq_Hz ** 2 - tr.fc_Hz ** 2);
  if (Math.abs(tr.lambdaG_m / lgRef - 1) > 1e-9) s.lgBad++;
  const m = tr.minimaRuler_mm;
  if (Math.abs((m[0]! - m[1]!) * 1e-3 - tr.lambdaG_m / 2) > 1e-9) s.spacingBad++;
  // meter at the strongest antinode with 0 dB attenuation
  let peak = 0;
  for (let x = 40; x <= 110; x += 0.25) { set('carriage_mm', x); peak = Math.max(peak, S.outputs(t).detectorV_V); }
  s.peakVs.push(peak);
  if (peak > 0.1) s.overFS++;
  if (peak === 0) s.zero++;
}
s.peakVs.sort((a: number, b: number) => a - b); s.drums.sort((a: number, b: number) => a - b);
const q = (a: number[], p: number) => a[Math.floor(p * (a.length - 1))]!;
const out = { seeds: N, f0_min_GHz: s.fMin / 1e9, f0_max_GHz: s.fMax / 1e9, distinct_f0: s.freqs.size, off_10MHz_grid: s.notStep,
  not_oscillating: s.notOsc, drum_off_dial: s.drumOut, dip_not_2p22dB: s.dipBad, truth_fc_wrong: s.fcBad, truth_lg_wrong: s.lgBad,
  minima_spacing_wrong: s.spacingBad, wavemeter_cal_max_pct: s.calMax * 100, plunger_opt_range_mm: [s.plungerMin, s.plungerMax],
  drum_mm_p0_p50_p100: [q(s.drums, 0), q(s.drums, .5), q(s.drums, 1)],
  peak_mV_p0_p50_p100: [q(s.peakVs, 0) * 1e3, q(s.peakVs, .5) * 1e3, q(s.peakVs, 1) * 1e3],
  seeds_over_full_scale_100mV: s.overFS, seeds_zero_signal: s.zero };
writeFileSync('docs/audit-output/sweep.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
