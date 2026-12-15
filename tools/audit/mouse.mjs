import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openExperiment } from '../browser-experiment.mjs';
const url = pathToFileURL(resolve('dist/simulation/index.html')).href + '?seed=39';
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
await p.goto(url);
await openExperiment(p, 'cutoff-frequency');
await p.click('[data-action="bolt-all"]');
await p.click('[data-action="profile-ideal"]');
await p.evaluate(() => { const f = (id, k, n = 1) => { const e = document.querySelector(`[data-control="${id}"]`); for (let i = 0; i < n; i++) e.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); };
  f('beamV', 'End'); f('repellerV', 'PageDown', 41); document.querySelector('[data-control="amOn"]').click(); f('carriage_mm', 'PageUp', 33); });
const knob = p.locator('[data-control="wavemeterDrum_mm"] .knob');
await knob.scrollIntoViewIfNeeded();
const box = await knob.boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
const dip = async () => parseFloat(await p.textContent('[data-role="dip"]'));

// Slowly rotate the knob with the mouse, one pixel of pointer movement at a time, at a given radius.
async function sweep(R, label) {
  await p.keyboard.press('Escape');
  await p.evaluate(() => document.querySelector('[data-control="wavemeterDrum_mm"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })));
  // start at angle -90 deg (12 o'clock, where the dial value is at its minimum), turn clockwise one full turn
  await p.mouse.move(cx, cy - 26); await p.mouse.down();      // grab the knob itself, then pull the pointer out to radius R
  await p.mouse.move(cx, cy - R);
  let best = 0, bestDrum = 0, steps = 0, distinct = new Set();
  const total = Math.round(2 * Math.PI * R);                 // one pixel of arc per step
  for (let i = 1; i <= total; i++) {
    const ang = -Math.PI / 2 + (i / total) * 2 * Math.PI;
    await p.mouse.move(cx + R * Math.cos(ang), cy + R * Math.sin(ang));
    const d = await dip(); steps++;
    const drum = parseFloat(await p.getAttribute('[data-control="wavemeterDrum_mm"]', 'aria-valuenow'));
    distinct.add(drum);
    if (d > best) { best = d; bestDrum = drum; }
  }
  await p.mouse.up();
  return { label, radius_px: R, pointer_steps: steps, distinct_drum_values: distinct.size, drum_mm_per_pixel: +(40 / total).toFixed(3), deepest_dip_dB_found: +best.toFixed(2), at_drum_mm: bestDrum };
}
const out = [];
for (const R of [29, 60, 150, 400]) out.push(await sweep(R, `mouse circling the knob at ${R}px`));
// keyboard for comparison
const kb = await p.evaluate(async () => { const e = document.querySelector('[data-control="wavemeterDrum_mm"]'), dp = document.querySelector('[data-role="dip"]');
  const f = (k) => e.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  f('Home'); for (let i = 0; i < 400; i++) f('ArrowRight'); let best = 0; for (let i = 0; i < 1000; i++) { f('ArrowRight'); best = Math.max(best, parseFloat(dp.textContent)); } return best; });
out.push({ label: 'keyboard, 0.01 mm arrow steps', deepest_dip_dB_found: +kb.toFixed(2) });
console.log(JSON.stringify(out, null, 1));
await b.close();
