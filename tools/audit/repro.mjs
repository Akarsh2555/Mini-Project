import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { openExperiment } from '../browser-experiment.mjs';
const url = pathToFileURL(resolve('dist/simulation/index.html')).href;
const b = await chromium.launch();
async function once(seed, profile) {
  const ctx = await b.newContext({ acceptDownloads: true, viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(`${url}?seed=${seed}`);
  await openExperiment(p, 'cutoff-frequency');
  await p.click('[data-action="bolt-all"]'); await p.click(`[data-action="profile-${profile}"]`);
  await p.evaluate(() => { const f = (id, k, n = 1) => { const e = document.querySelector(`[data-control="${id}"]`); for (let i = 0; i < n; i++) e.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); };
    f('beamV', 'End'); f('repellerV', 'PageDown', 41); document.querySelector('[data-control="amOn"]').click();
    f('detectorPlunger_mm', 'PageUp', 9); f('attenuatorDial_dB', 'PageUp', 2);
    f('wavemeterDrum_mm', 'PageUp', 20); f('wavemeterDrum_mm', 'ArrowRight', 47);
    document.querySelector('[data-action="record-frequency"]').click(); f('wavemeterDrum_mm', 'Home');
    f('carriage_mm', 'PageUp', 44); document.querySelector('[data-action="record-minimum"]').click();
    f('carriage_mm', 'PageUp', 22); f('carriage_mm', 'ArrowRight', 26); document.querySelector('[data-action="record-minimum"]').click(); });
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-action="export-csv"]')]);
  const path = await dl.path(); const text = readFileSync(path, 'utf8');
  await ctx.close(); return text;
}
const a1 = await once(39, 'realistic'), a2 = await once(39, 'realistic'), other = await once(40, 'realistic');
console.log('same seed, same actions, two separate browsers: identical =', a1 === a2);
console.log('different seed:                                    identical =', a1 === other);
console.log('\n--- the downloaded CSV (seed 39) ---\n' + a1);
await b.close();
