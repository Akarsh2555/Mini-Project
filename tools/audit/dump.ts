import { readFileSync, writeFileSync } from 'node:fs';
import { WaveguideDispersion, ReflexKlystron, Wavemeter, SlottedLine, Detector, SHORT, gammaFromSwr, returnLoss_dB, mismatchLoss_dB } from '../../packages/core/src/index';
const cfg = JSON.parse(readFileSync('experiments/cutoff-frequency/config.json', 'utf8'));
const wg = new WaveguideDispersion();
const k = cfg.models.klystron, w = cfg.models.wavemeter, d = cfg.models.detector, l = cfg.models.line;
const out: any = { cfg: { k, w, d, l } };

out.wg = [8.2e9, 8.8e9, 9.4e9, 10e9, 11.9e9].map((f) => ({ f, fc: wg.fc_Hz, l0: wg.lambda0_m(f), lg: wg.lambdaG_m(f), ...wg.sensitivity(f) }));

const ky = new ReflexKlystron({ anchor: k.anchor, f0_Hz: 9.4e9, kf_Hz_per_V: k.kf_Hz_per_V, kPush_Hz_per_V: k.kPush_Hz_per_V,
  pAnchor_W: k.pAnchor_W, sigmaAnchor_V: k.sigmaAnchor_V, v0Threshold_V: k.v0Threshold_V, powerExponent: k.powerExponent, modeRolloff: k.modeRolloff, nMax: k.nMax });
out.kly = [300, 250, 200, 170, 160, 140].map((v0) => ({ v0,
  modes: [0, 1, 2, 3, 4].map((n) => ({ n, centre: ky.modeCentre_V(n, v0), sigma: ky.sigma_V(n, v0), peak: ky.peakPower_W(n, v0) })) }));
out.klyState = ([[300, -205], [300, -214], [300, -197], [300, -215], [250, -205], [250, -211], [300, -21.36], [140, -205]] as const)
  .map(([v0, vr]) => ({ v0, vr, ...ky.state(v0, vr) }));

const wm = new Wavemeter({ fLo_Hz: w.fLo_Hz, fHi_Hz: w.fHi_Hz, drumMax_mm: w.drumMax_mm, curvature: w.curvature, Q_L: w.Q_L, A_dip: w.A_dip });
const drum94 = wm.drumForFreq_mm(9.4e9, 0);
out.wm = { drum94, dip: wm.dipDepth_dB(9.4e9, drum94, 0), nominal: [0, 10, 20, 30, 40].map((x) => [x, wm.nominalFreq_Hz(x)]),
  scan: Array.from({ length: 201 }, (_, i) => { const x = drum94 - 0.5 + i * 0.005; return [x, wm.transmission(9.4e9, x, 0)]; }) };

const line0 = new SlottedLine(wg, { alpha_NpPerM: 0, coupling: 1, travel_mm: 150 });
const lineL = new SlottedLine(wg, { alpha_NpPerM: l.alpha_NpPerM, coupling: 1, travel_mm: 150 });
const f = 9.4e9;
out.line = { short0: Array.from({ length: 41 }, (_, i) => { const dd = i * 0.0025; return [dd, line0.fieldMagnitude(dd, f, SHORT)]; }),
  shortLoss: Array.from({ length: 5 }, (_, i) => { const dd = i * wg.lambdaG_m(f) / 2; return [dd, lineL.fieldMagnitude(dd, f, SHORT)]; }),
  swr2: { g: gammaFromSwr(2), rl: returnLoss_dB(gammaFromSwr(2)), ml: mismatchLoss_dB(gammaFromSwr(2)) },
  minima: line0.minimaRuler_mm(f, SHORT, 200, 4) };

const det = new Detector({ K_V_per_W: d.K_V_per_W, Pc_W: d.Pc_W, mMin: d.mMin });
out.det = [1e-9, 1e-8, 1e-6, 1e-4, 1e-3, 1e-2, 0.1, 1].map((P) => ({ P, V: det.voltage_V(P), n: det.localExponent(P) }));
writeFileSync('docs/audit-output/engine.json', JSON.stringify(out));
console.log('dumped');
