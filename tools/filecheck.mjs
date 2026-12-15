// PKG-04: the bundle opens from file:// with every network request blocked.
// Playwright/Chromium must be installed (npx playwright install chromium).
import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openExperiment } from './browser-experiment.mjs';

const file = resolve('dist/simulation/index.html');
if (!existsSync(file)) { console.error('BLOCKED: run `npm run build:offline` first'); process.exit(2); }

const browser = await chromium.launch();
const ctx = await browser.newContext();
const external = [];
const errors = [];
// Block every request that is not the file:// document itself.
await ctx.route('**/*', (route) => {
  const url = route.request().url();
  if (url.startsWith('file://')) return route.continue();
  external.push(url);
  return route.abort();
});
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

await page.goto(pathToFileURL(file).href);
await openExperiment(page, 'cutoff-frequency');
// The bench starts empty; controls exist only for equipment that has been placed.
await page.click('[data-action="bolt-all"]');
await page.waitForTimeout(1200);

// The CRO canvas must have painted something.
const painted = await page.evaluate(() => {
  const c = document.querySelector('canvas');
  if (!c) return false;
  const g = c.getContext('2d');
  if (!g) return false;
  const d = g.getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return true;
  return false;
});
const controls = await page.evaluate(() => document.querySelectorAll('[role="slider"], [role="switch"]').length);

await browser.close();

const rows = [
  ['PKG-04a', 'Zero external network attempts from file://', external.length === 0, external.slice(0, 5).join(', ')],
  ['PKG-04b', 'No page or console errors', errors.length === 0, errors.slice(0, 3).join(' | ')],
  ['PKG-04c', 'CRO canvas painted', painted, painted ? 'pixels present' : 'canvas blank'],
  ['PKG-04d', 'Controls present', controls >= 10, `${controls} control(s)`],
];
let bad = 0;
for (const [id, name, ok, detail] of rows) { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${name}  [${detail}]`); }
console.log(bad ? `\n${bad} offline check(s) failed` : '\nPKG-04 passed: the bundle runs offline from file://.');
process.exit(bad ? 1 : 0);
