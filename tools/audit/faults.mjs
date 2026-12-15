// Drives the REAL page like a student (keys + buttons only) and compares what it shows with the hidden truth.
import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openExperiment } from '../browser-experiment.mjs';
const base = pathToFileURL(resolve('dist/simulation/index.html')).href;
const b = await chromium.launch();

async function student(seed, profile) {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(`${base}?seed=${seed}`);
  await openExperiment(p, 'cutoff-frequency');
  await p.click('[data-action="bolt-all"]');                       // place + wire + bolt the reference bench
  await p.click(`[data-action="profile-${profile}"]`);
  const res = await p.evaluate(async () => {
    const q = (s) => document.querySelector(s);
    const KN = { beamV:[10,1,0], repellerV:[5,0.5,-250], wavemeterDrum_mm:[0.5,0.01,0], attenuatorDial_dB:[5,0.5,0],
                 carriage_mm:[1,0.01,0], probeDepth:[0.1,0.01,0], detectorPlunger_mm:[1,0.01,0], shortPos_mm:[1,0.01,0] };
    const fire = (id, key, n = 1) => { const el = q(`[data-control="${id}"]`); for (let i = 0; i < n; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); };
    const meter = () => parseFloat(q('[data-role="meter-value"]').textContent);          // mV, as displayed
    const dipdB = () => parseFloat(q('[data-role="dip"]').textContent);
    const setKnob = (id, v) => { const [pg, st, mn] = KN[id]; fire(id, 'Home'); const pages = Math.floor((v - mn) / pg + 1e-9);
      fire(id, 'PageUp', pages); fire(id, 'ArrowRight', Math.round((v - mn - pages * pg) / st)); };
    const log = {};

    // 1. switch the source on and find the mode: sweep the repeller and keep the strongest reading
    fire('beamV', 'End'); q('[data-control="amOn"]').click();
    setKnob('carriage_mm', 25);
    fire('repellerV', 'Home'); let best = -1, bestSteps = 0;
    for (let i = 0; i <= 480; i++) { const m = meter(); if (m > best) { best = m; bestSteps = i; } fire('repellerV', 'ArrowRight'); }
    setKnob('repellerV', -250 + bestSteps * 0.5); log.repeller = -250 + bestSteps * 0.5;

    // 2. park the probe at the strongest antinode, tune the detector plunger, set the level
    let bx = 0, bm = -1; for (let x = 20; x <= 70; x += 0.25) { setKnob('carriage_mm', x); const m = meter(); if (m > bm) { bm = m; bx = x; } }
    setKnob('carriage_mm', bx);
    let bp = 0, bpm = -1; for (let x = 0; x <= 30; x += 0.25) { setKnob('detectorPlunger_mm', x); const m = meter(); if (m > bpm) { bpm = m; bp = x; } }
    setKnob('detectorPlunger_mm', bp);
    let bd = 0, bg = 1e9; for (let d = 0; d <= 50; d += 0.5) { setKnob('attenuatorDial_dB', d); const g = Math.abs(meter() - 70); if (g < bg) { bg = g; bd = d; } }
    setKnob('attenuatorDial_dB', bd);
    log.antinode_mm = bx; log.plunger_mm = bp; log.atten_dB = bd; log.level_mV = meter();

    // 3. frequency: turn the drum slowly through the X-band part of the dial, stop at the deepest dip
    let bdr = 0, bdip = -1;
    for (let x = 4; x <= 16; x += 0.01) { setKnob('wavemeterDrum_mm', x); const d = dipdB(); if (d > bdip) { bdip = d; bdr = x; } }
    setKnob('wavemeterDrum_mm', bdr); log.drum_mm = bdr; log.dip_dB = dipdB();
    q('[data-action="record-frequency"]').click();
    setKnob('wavemeterDrum_mm', 0);                                                       // detune

    // 4. locate two nulls: coarse scan, then equal-level midpoint on the steep flanks, approached upward
    setKnob('carriage_mm', 40);
    const coarse = []; for (let x = 40; x <= 110; x += 0.5) { setKnob('carriage_mm', x); coarse.push([x, meter()]); }
    const mx = Math.max(...coarse.map((c) => c[1])); const nulls = [];
    for (let i = 2; i < coarse.length - 2; i++) { const v = coarse[i][1];
      if (v <= coarse[i-1][1] && v <= coarse[i+1][1] && v < 0.35 * mx && nulls.every((n) => Math.abs(n - coarse[i][0]) >= 5)) nulls.push(coarse[i][0]); }
    const recorded = [];
    for (const n of nulls.slice(0, 2)) {
      setKnob('carriage_mm', n - 6);
      const s = []; for (let x = n - 5; x <= n + 5; x += 0.05) { setKnob('carriage_mm', Math.round(x * 100) / 100); s.push([x, meter()]); }
      const mins = s.reduce((a, c) => c[1] < a[1] ? c : a); const lvl = mins[1] + 0.3 * (Math.min(s[0][1], s.at(-1)[1]) - mins[1]);
      const cross = (dir) => { let i = s.indexOf(mins); while (i + dir >= 0 && i + dir < s.length) { const a = s[i], c = s[i + dir];
        if ((a[1] <= lvl && c[1] >= lvl)) return a[0] + (lvl - a[1]) / (c[1] - a[1]) * (c[0] - a[0]); i += dir; } return mins[0]; };
      const xm = Math.round(((cross(-1) + cross(1)) / 2) * 100) / 100;
      setKnob('carriage_mm', xm - 0.5); setKnob('carriage_mm', xm);                      // approach from below
      q('[data-action="record-minimum"]').click(); recorded.push(xm);
    }
    log.nulls_mm = recorded;

    // 5. read the observation table the way a student would, calculate, submit
    const rows = [...document.querySelectorAll('[data-role="observations"] tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
    const fRow = rows.find((r) => r[0] === 'frequency'); const fGHz = parseFloat(fRow[2]);
    const xs = rows.filter((r) => r[0] === 'minimum').map((r) => parseFloat(r[1])).sort((a, b) => a - b);
    const lg = 2 * Math.abs(xs[1] - xs[0]); const c = 299792458;
    const fc = Math.sqrt((fGHz * 1e9) ** 2 - (c / (lg * 1e-3)) ** 2) / 1e9;
    q('[data-input="f_Hz"]').value = fGHz; q('[data-input="lambdaG_m"]').value = lg; q('[data-input="fc_Hz"]').value = fc;
    q('[data-action="submit"]').click();
    const vt = [...document.querySelectorAll('.checks tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
    // 6. FAULT INJECTION through the same UI: submit deliberate mistakes, read which hints appear
    const put = (f, l, k) => { q('[data-input="f_Hz"]').value = f; q('[data-input="lambdaG_m"]').value = l; q('[data-input="fc_Hz"]').value = k; q('[data-action="submit"]').click();
      return { grade: q('[data-role="verdict"]').textContent.split(' ')[0], hints: [...document.querySelectorAll('[data-role="hints"] [data-code]')].map((e) => e.dataset.code) }; };
    const fcOf = (f, l) => Math.sqrt((f * 1e9) ** 2 - (c / (l * 1e-3)) ** 2) / 1e9;
    const cases = [
      ['lambda_g entered as the spacing (no x2)', put(fGHz, lg / 2, fcOf(fGHz, lg / 2)), 'lambda-g-half'],
      ['lambda_g doubled twice', put(fGHz, lg * 2, fcOf(fGHz, lg * 2)), 'lambda-g-double'],
      ['fc entered as c / lambda_g', put(fGHz, lg, c / (lg * 1e-3) / 1e9), 'fc-is-guide-frequency'],
      ['fc entered as the operating frequency', put(fGHz, lg, fGHz), 'fc-is-f'],
      ['lambda_g typed in m, not mm', put(fGHz, lg / 1000, fc), 'units'],
      ['f typed in MHz, not GHz', put(fGHz * 1000, lg, fc), 'units'],
      ['fc does not follow from own f and lambda_g', put(fGHz, lg, fc * 1.012), 'arithmetic'],
      ['lambda_g shorter than free space', put(fGHz, 25, 6.5), 'lambda-g-shorter-than-lambda0'],
      ['frequency read 3 % wrong', put(fGHz * 1.03, lg, fcOf(fGHz * 1.03, lg)), 'frequency'],
      ['CORRECT answer', put(fGHz, lg, fc), null],
    ].map(([what, r, want]) => ({ what, want, got: r.hints, grade: r.grade, ok: want === null ? r.hints.length === 0 : r.hints.includes(want) }));
    return { cases, log, fGHz, spacing: Math.abs(xs[1] - xs[0]), lg, fc, grade: q('[data-role="verdict"]')?.textContent ?? null,
             checks: vt, hints: [...document.querySelectorAll('[data-role="hints"] [data-code]')].map((e) => e.dataset.code),
             stage: q('[data-role="stage"]').textContent, nObs: rows.length };
  });
  res.errors = errs;
  await ctx.close();
  return res;
}

const runs = [[39, 'ideal']];
const out = [];
for (const [seed, profile] of runs) { const r = await student(seed, profile); out.push({ seed, profile, ...r }); console.log(`done seed ${seed} ${profile}: ${r.grade} | ${r.stage}`); }
await b.close();
import('node:fs').then((fs) => fs.writeFileSync('docs/audit-output/faults.json', JSON.stringify(out, null, 1)));
